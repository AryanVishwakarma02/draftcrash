import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'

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
  const server = serveSnapshot(repo, sha)
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    const trials = await audit({ url, selectors, settleMs: delays, launchOptions })
    const prefix = 'reports/' + repo.split('/')[1]
    await writeReport(prefix + '-timing', { ...buildReport(trials), repo, sha })
    for (const settleMs of delays) {
      const results = trials.filter(row => row.settleMs === settleMs)
      const report = { ...buildReport(results), repo, sha, settleMs }
      await writeReport(prefix + '-' + settleMs, report)
      console.log(repo, settleMs, results.map(row => row.name + '=' + row.status).join(' '))
      if (results.some(row => ['unverified', 'setup-error'].includes(row.status))) process.exitCode = 1
    }
  } finally {
    server.close()
  }
}
