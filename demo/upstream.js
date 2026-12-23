import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'

const fixed = process.argv.includes('--fixed')
const apps = [
  { repo: 'LevelUpInc/notepad', sha: '4d7c122b7d9a37010d64e4fce7aeba4aaae693eb',
    selectors: ['#pad'], delays: [500, 700, 900, 1200] },
  { repo: 'tholman/zenpen', sha: 'b39f57bbf505890bc6371700a1c532c58d1a59c0',
    selectors: ['header.header', 'article.content'], delays: [100, 500] },
]

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.ttf': 'font/ttf' }

function serveSnapshot(repo, sha) {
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
  return createServer((request, response) => {
    const path = request.url.split('?')[0]
    const asset = assets.get(path === '/' ? '/index.html' : path)
    if (!asset) return response.writeHead(404).end()
    response.writeHead(200, {
      'Content-Type': asset.type,
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'",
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
for (const { repo, sha, selectors, delays } of apps) {
  if (fixed && repo !== 'LevelUpInc/notepad') continue
  const server = serveSnapshot(repo, sha)
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    const trials = await audit({ url, selectors, settleMs: delays, launchOptions })
    const prefix = 'reports/' + repo.split('/')[1] + (fixed ? '-fixed' : '')
    const target = { repo: fixed ? repo + ' (local patch)' : repo, sha }
    const tabs = await audit({ url, selectors, checks: ['staleTab'], settleMs: 1200, launchOptions })
    await writeReport(prefix + '-tabs', { ...buildReport(tabs), ...target, settleMs: 1200 })
    console.log(target.repo, 'staleTab', tabs[0].status)
    if (['unverified', 'setup-error'].includes(tabs[0].status)) process.exitCode = 1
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
