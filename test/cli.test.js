import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { buildReport } from '../report.js'
import { startDemo } from '../demo/server.js'

const run = promisify(execFile)
const cli = fileURLToPath(new URL('../cli.js', import.meta.url))

test('CLI writes real browser reports and returns appropriate exit codes', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'draftcrash-cli-'))
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    for (const [path, status, expectedExit] of [['healthy', 'pass', 0], ['broken', 'lost', 1]]) {
      const config = { url: url + '/' + path, selector: '#draft', checks: ['reload'],
        settleMs: 0, restoreMs: 100 }
      await writeFile(join(folder, 'draftcrash.json'), JSON.stringify(config))
      const exit = await run(process.execPath, [cli], { cwd: folder }).then(() => 0, error => error.code)
      assert.equal(exit, expectedExit)
      const report = JSON.parse(await readFile(join(folder, 'reports/draftcrash.json'), 'utf8'))
      await writeFile(join(folder, path + '.json'), JSON.stringify(report))
      assert.equal(report.browser, process.env.DRAFTCRASH_BROWSER ?? 'chromium')
      assert.equal(report.scenarios[0].status, status)
      const html = await readFile(join(folder, 'reports/draftcrash.html'), 'utf8')
      assert.match(html, /Scenario evidence/)
      assert.match(html, /0 ms before interruption · 100 ms recovery window/)
      assert.doesNotMatch(html, /DraftCrash test/)
    }
    await assert.rejects(run(process.execPath, [cli], { cwd: folder,
      env: { ...process.env, DRAFTCRASH_BROWSER: 'firefox', BROWSER_CHANNEL: 'msedge' } }),
      error => error.code === 2 && /channels require Chromium/.test(error.stderr))
    const compare = fileURLToPath(new URL('../compare.js', import.meta.url))
    const check = (...paths) => run(process.execPath, [compare, ...paths], { cwd: folder })
    await assert.rejects(check('healthy.json', 'broken.json'), error =>
      error.code === 1 && error.stdout.includes('reload at 0 ms, field 1'))
    await check('broken.json', 'healthy.json')
    const baseline = JSON.parse(await readFile(join(folder, 'healthy.json'), 'utf8'))
    for (const changes of [{ fullyRecovered: 0 }, { totals: { ...baseline.totals, lost: 1 } }]) {
      await writeFile(join(folder, 'inconsistent.json'), JSON.stringify({ ...baseline, ...changes }))
      await assert.rejects(check('healthy.json', 'inconsistent.json'), error =>
        error.code === 2 && /totals conflict/.test(error.stderr))
    }
    const sweep = { url: url + '/healthy', selector: '#draft', checks: ['reload'],
      settleMs: [100, 0], launchOptions }
    await writeFile(join(folder, 'draftcrash.json'), JSON.stringify(sweep))
    await run(process.execPath, [cli], { cwd: folder,
      env: { ...process.env, BROWSER_CHANNEL: 'ignored-when-configured' } })
    const comparison = JSON.parse(await readFile(join(folder, 'reports/draftcrash.json'), 'utf8'))
    assert.deepEqual(comparison.scenarios.map(row => row.settleMs), [100, 0])
    await check('reports/draftcrash.json')
    await assert.rejects(check('healthy.json'), { code: 2 })
    const comparisonHtml = await readFile(join(folder, 'reports/draftcrash.html'), 'utf8')
    assert.match(comparisonHtml, /2 of 2 trials recovered/)
    assert.match(comparisonHtml, /1500 ms recovery window/)
    assert.doesNotMatch(comparisonHtml, /ms before interruption/)
    assert.match(comparisonHtml, /Recovery by delay[\s\S]*>0 ms<.*>100 ms</)
    const blocked = { ...sweep, checks: ['saveFailure', 'sessionExpired'], savePath: '/api/draft',
      settleMs: [0], selector: '#password' }
    await writeFile(join(folder, 'draftcrash.json'), JSON.stringify(blocked))
    await assert.rejects(run(process.execPath, [cli], { cwd: folder }), error => {
      assert.match(error.stdout, /saveFailure at 0 ms · The starting draft/)
      assert.match(error.stdout, /sessionExpired at 0 ms · The starting draft/)
      assert.doesNotMatch(error.stdout, /Check the endpoint/)
      return error.code === 1
    })
    await writeFile(join(folder, 'draftcrash.json'), '{}')
    const invalid = await run(process.execPath, [cli], { cwd: folder }).then(() => 0, error => error.code)
    assert.equal(invalid, 2)
  } finally {
    server.close()
    await rm(folder, { recursive: true, force: true })
  }
})

test('comparison rejects conflicting field evidence and incomplete sweeps', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'draftcrash-compare-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const compare = fileURLToPath(new URL('../compare.js', import.meta.url))
  const path = join(dir, 'report.json')
  const row = { name: 'reload', status: 'pass', settleMs: 0, fields: [{ field: 1, status: 'pass' }] }
  for (const name of ['sessionExpired', 'saveFailure']) {
    for (const rejected of [undefined, 0, -1, 1.5, '1', 1]) {
      const trial = { ...row, name, evidence: { rejected } }
      await writeFile(path, JSON.stringify({ ...buildReport([trial], 'chromium'), restoreMs: 500 }))
      const result = run(process.execPath, [compare, path, path])
      if (rejected === 1) await result
      else await assert.rejects(result, { code: 2 })
    }
  }
  const untimed = { ...row }
  delete untimed.settleMs
  for (const scenarios of [[{ ...row, status: 'lost' }], [row, { ...row, name: 'reopen', settleMs: 50 }],
    [{ ...row, name: 'unknown' }], [{ ...row, name: 'simultaneousEdits' }],
    [{ ...row, name: null }], [{ ...row, settleMs: 31000 }], [untimed],
    Array.from({ length: 11 }, (_, settleMs) => ({ ...row, settleMs }))]) {
    await writeFile(path, JSON.stringify({ ...buildReport(scenarios, 'chromium'), restoreMs: 500 }))
    await assert.rejects(run(process.execPath, [compare, path, path]), { code: 2 })
  }
  await writeFile(path, JSON.stringify({ ...buildReport([{ ...row, name: 'restart' }], 'safari'), restoreMs: 500 }))
  await assert.rejects(run(process.execPath, [compare, path, path]), { code: 2 })
  for (const scenarios of [[row], [row, untimed]]) {
    await writeFile(path, JSON.stringify({ ...buildReport(scenarios, 'chromium'), restoreMs: 500, settleMs: 100 }))
    await assert.rejects(run(process.execPath, [compare, path, path]), { code: 2 })
  }
})

test('invalid JSON errors exclude sensitive file contents', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'draftcrash-invalid-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'invalid.json')
  await writeFile(path, 'private-token-is-here')
  for (const command of [cli, fileURLToPath(new URL('../compare.js', import.meta.url))]) {
    await assert.rejects(run(process.execPath, [command, path]), error =>
      error.code === 2 && /JSON/.test(error.stderr) && !error.stderr.includes('private-token'))
  }
})

test('CLI rejects extra file arguments before opening a target or comparing the wrong reports', async () => {
  const compare = fileURLToPath(new URL('../compare.js', import.meta.url))
  for (const args of [[cli, 'one.json', 'two.json'], [compare], [compare, 'a', 'b', 'c']]) {
    await assert.rejects(run(process.execPath, args), error => error.code === 2 && /Usage: npm run/.test(error.stderr))
  }
})

test('benchmark rejects unauthorized control saves even when a local copy survives', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'draftcrash-control-'))
  const { server, url } = await startDemo()
  t.after(() => server.close())
  t.after(() => rm(folder, { recursive: true, force: true }))
  const module = new URL('../demo/benchmark.js', import.meta.url)
  const source = `
    import { benchmark } from '${module}'
    await benchmark({ name: 'control', url: '${url}/healthy', selector: '#draft', savePath: '/api/draft',
      async showEditor(page) {
        await page.route('**/api/draft', route => route.fulfill({ status: 401, body: '{}' }))
      },
      async saveDraft(page) {
        await page.evaluate(() => fetch('/api/draft', { method: 'POST' }).then(r => r.status))
      }
    }, { checks: ['reload'], settleMs: 0, restoreMs: 300 })
  `
  await assert.rejects(run(process.execPath, ['--input-type=module', '-e', source], { cwd: folder }),
    error => error.code === 1 && /POST 401/.test(error.stdout))
  const report = JSON.parse(await readFile(join(folder, 'reports',
    (process.env.DRAFTCRASH_BROWSER ?? 'chromium') + '-control.json'), 'utf8'))
  assert.equal(report.scenarios[0].status, 'unverified')
  assert.equal(report.restoreMs, 300)
})
