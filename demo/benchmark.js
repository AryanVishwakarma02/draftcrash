import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'
import { mkdir, writeFile } from 'node:fs/promises'

const browser = process.env.DRAFTCRASH_BROWSER ?? 'chromium'
const safari = browser === 'safari'

export async function benchmark(app, { checks, settleMs, restoreMs }) {
  const rapid = process.argv.includes('--rapid')
  if (rapid && (app.saveDraft || process.argv.includes('--tabs'))) throw new Error('Run --rapid separately')
  if (rapid) checks = ['rapidEdits']
  await mkdir('reports', { recursive: true })
  const results = await audit({
    ...app, browser, checks, settleMs, restoreMs,
    saveDraft: app.saveDraft && (async page => {
      const [response] = await Promise.all([
        page.waitForResponse(response =>
          new URL(response.url()).pathname === app.savePath &&
          ['POST', 'PUT', 'PATCH'].includes(response.request().method()), { timeout: 12000 }),
        app.saveDraft(page),
      ])
      console.log(app.name, response.request().method(), response.status())
      if (!response.ok() && response.status() !== 401) throw new Error('Unexpected save response')
    }),
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    openDraft: safari ? undefined : async (page, url) => {
      if (app.saveDraft) {
        page.context().on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
      }
      const origin = new URL(url).origin
      await page.context().route('**/*', route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      return page.goto(url)
    },
  })
  console.log(browser, app.name, results.map(row => row.name + '@' + (row.settleMs ?? settleMs) + '=' + row.status).join(' '))
  if (results.some(row => ['setup-error', 'unverified'].includes(row.status))) process.exitCode = 1
  const report = { ...buildReport(results, browser), repo: app.repo, version: app.version }
  if (!Array.isArray(settleMs)) report.settleMs = settleMs
  const prefix = 'reports/' + browser + '-' + app.name + (rapid ? '-rapid' : '')
  await writeFile(prefix + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(prefix + '.html', renderReport(report))
}
