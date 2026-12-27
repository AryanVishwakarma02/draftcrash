import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'

const rapid = process.argv.includes('--rapid')
const concurrent = process.argv.includes('--tabs')
const fixed = process.argv.includes('--fixed')
const large = process.argv.includes('--large')
if (concurrent && (rapid || fixed || large)) throw new Error('Use --tabs alone for the two-field ZenPen benchmark')
if (large && fixed) throw new Error('--fixed only applies to Notepad')
const apps = large ? [
  { repo: 'swagger-api/swagger-editor', version: '4.14.8', assets: swaggerAssets, selectors: ['.ace_editor'], delays: [0, 1200] },
  { repo: 'TiddlyWiki/TiddlyWiki5', version: '5.4.1', assets: wikiAssets, frameSelector: 'iframe.tc-edit-texteditor-body',
    selectors: ['textarea'], delays: [1200] },
  { repo: 'jbt/markdown-editor', sha: '58aa8bfe18c5a30af2c6fb08221b00b841688dd9',
    selectors: ['.CodeMirror'], delays: [1200], tabs: false },
] : [
  { repo: 'LevelUpInc/notepad', sha: '4d7c122b7d9a37010d64e4fce7aeba4aaae693eb',
    selectors: ['#pad'], delays: [500, 700, 900, 1200] },
  { repo: 'tholman/zenpen', sha: 'b39f57bbf505890bc6371700a1c532c58d1a59c0',
    selectors: ['header.header', 'article.content'], delays: [100, 500] },
]

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.ttf': 'font/ttf' }

function wikiAssets(version) {
  const folder = 'reports/apps/node_modules/tiddlywiki/'
  if (JSON.parse(readFileSync(folder + 'package.json')).version !== version) throw new Error('Unexpected TiddlyWiki version')
  execFileSync(process.execPath, [folder + 'tiddlywiki.js', 'demo/wiki', '--output', 'reports/apps/rendered',
    '--render', '$:/core/save/all', 'index.html', 'text/plain'])
  return new Map([['/index.html', { type: types['.html'], body: readFileSync('reports/apps/rendered/index.html') }]])
}

function swaggerAssets(version) {
  const folder = 'reports/apps/node_modules/swagger-editor-dist/'
  if (JSON.parse(readFileSync(folder + 'package.json')).version !== version) throw new Error('Unexpected Swagger Editor version')
  const assets = new Map()
  for (const file of ['index.html', 'swagger-editor.css', 'swagger-editor-bundle.js', 'swagger-editor-standalone-preset.js']) {
    assets.set('/' + file, { type: types[extname(file)], body: readFileSync(folder + file) })
  }
  return assets
}

function snapshotAssets(repo, sha) {
  const folder = 'reports/upstream/' + repo.split('/')[1]
  const git = (...args) => execFileSync('git', ['-C', folder, ...args])
  if (git('remote', 'get-url', 'origin').toString().trim() !== 'https://github.com/' + repo + '.git') {
    throw new Error('Unexpected origin for ' + folder)
  }
  const assets = new Map()
  for (const file of git('ls-tree', '-r', '--name-only', sha).toString().trim().split('\n')) {
    const type = types[extname(file)]
    if (type) assets.set('/' + file, { type, body: git('show', sha + ':' + file) })
  }
  if (fixed) {
    const copy = mkdtempSync(join(tmpdir(), 'draftcrash-notepad-'))
    const script = assets.get('/script.js')
    try {
      const patch = readFileSync('demo/notepad-autosave.patch', 'utf8').replaceAll('\r\n', '\n')
      writeFileSync(join(copy, 'script.js'), script.body)
      // Keep Git from resolving paths relative to a repository above the temp directory.
      execFileSync('git', ['apply', '--no-index', '-'], {
        cwd: copy, input: patch, env: { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() },
      })
      const patched = readFileSync(join(copy, 'script.js'))
      if (patched.equals(script.body)) throw new Error('Git skipped the Notepad patch')
      script.body = patched
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }
  return assets
}

function serveSnapshot(assets, wiki) {
  return createServer((request, response) => {
    const path = request.url.split('?')[0]
    const asset = assets.get(path === '/' ? '/index.html' : path)
    if (!asset) return response.writeHead(404).end()
    response.writeHead(200, {
      'Content-Type': asset.type,
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'" + (wiki ? " 'unsafe-eval'" : "") + "; style-src 'self' 'unsafe-inline'; connect-src 'none'",
    })
    response.end(asset.body)
  })
}

async function writeReport(path, report) {
  await writeFile(path + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(path + '.html', renderReport(report))
}

await mkdir('reports/upstream', { recursive: true })
const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
for (const { repo, sha, version, assets, selectors, frameSelector, delays, tabs = true } of apps) {
  if (fixed && repo !== 'LevelUpInc/notepad') continue
  if (concurrent && selectors.length !== 2) continue
  const server = serveSnapshot(assets ? assets(version) : snapshotAssets(repo, sha), assets === wikiAssets)
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    const config = { url, selectors, frameSelector, launchOptions }

    const prefix = 'reports/' + (process.env.DRAFTCRASH_BROWSER ? process.env.DRAFTCRASH_BROWSER + '-' : '') + repo.split('/')[1] + (fixed ? '-fixed' : '')
    const target = { repo: fixed ? repo + ' (local patch)' : repo, sha, version }
    if (rapid || concurrent) {
      const checks = concurrent ? ['simultaneousEdits'] : ['rapidEdits']
      const results = await audit({ ...config, checks, settleMs: delays })
      await writeReport(prefix + (concurrent ? '-concurrent' : '-rapid'), { ...buildReport(results), ...target })
      console.log(target.repo, results.map(row => row.settleMs + ' ms=' + row.status).join(' '))
      if (results.some(row => ['unverified', 'setup-error'].includes(row.status))) process.exitCode = 1
      continue
    }
    const trials = await audit({ ...config, settleMs: delays })
    if (tabs) {
      const results = await audit({ ...config, checks: ['staleTab'], settleMs: 1200 })
      await writeReport(prefix + '-tabs', { ...buildReport(results), ...target, settleMs: 1200 })
      console.log(target.repo, 'staleTab', results[0].status)
      if (['unverified', 'setup-error'].includes(results[0].status)) process.exitCode = 1
    }
    await writeReport(prefix + '-timing', { ...buildReport(trials), ...target })
    for (const settleMs of delays) {
      const results = trials.filter(row => row.settleMs === settleMs)
      const report = { ...buildReport(results), ...target, settleMs }
      await writeReport(prefix + '-' + settleMs, report)
      console.log(target.repo, settleMs, results.map(row => row.name + '=' + row.status).join(' '))
      if (results.some(row => ['unverified', 'setup-error'].includes(row.status))) process.exitCode = 1
    }
  } finally {
    server.close()
  }
}
