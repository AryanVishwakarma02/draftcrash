import { writeFile, mkdir } from 'node:fs/promises'
import { benchmark } from './benchmark.js'
import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'

const browser = process.env.DRAFTCRASH_BROWSER ?? 'chromium'
const rapid = process.argv.includes('--rapid')
if (process.argv.includes('--sign-in') && !process.argv.includes('--saves')) throw new Error('Use --sign-in with --saves')
const token = process.env.JUPYTER_TOKEN
if (!token) throw new Error('Set JUPYTER_TOKEN for the disposable local JupyterLab server')
await mkdir('reports', { recursive: true })
for (const [name, url, selector] of [
  ['vscode', 'http://127.0.0.1:38121', '.monaco-editor:visible'],
  ['jupyterlab', 'http://127.0.0.1:38122/lab/tree/draft.txt?token=' + encodeURIComponent(token), '.jp-FileEditor .cm-content:visible'],
]) {
  if (process.argv.includes('--saves')) {
    if (name !== 'jupyterlab') continue
    await benchmark({
      name: 'jupyterlab-saves', repo: 'jupyterlab/jupyterlab', version: '4.5.2', url, selector,
      savePath: '/api/contents/draft.txt',
      async saveDraft(page) {
        await page.keyboard.press('ControlOrMeta+s')
      },
    }, { checks: ['reload', 'sessionExpired'], settleMs: 2500, restoreMs: 10000 })
    continue
  }
  const results = await audit({
    url, selector, browser, checks: rapid ? ['rapidEdits'] : ['reload', 'reopen'], settleMs: 2500, restoreMs: 10000,
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    async openDraft(page, url) {
      const origin = new URL(url).origin
      await page.context().route('**/*', route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      page.on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
      const response = await page.goto(url)
      if (name === 'vscode') {
        await page.getByText('New File...', { exact: true }).first().waitFor()
        await page.keyboard.press('F1')
        await page.locator('.quick-input-widget input').fill('>File: New Untitled Text File')
        await page.getByText('File: New Untitled Text File', { exact: true }).first().click()
      }
      return response
    },
  })
  console.log(browser, name, results.map(row => row.name + '=' + row.status).join(' '))
  if (results.some(row => row.status !== 'pass' && row.status !== 'lost')) process.exitCode = 1
  const report = { ...buildReport(results, browser), repo: name, settleMs: 2500 }
  const prefix = 'reports/' + browser + '-' + name + (rapid ? '-rapid' : '')
  await writeFile(prefix + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(prefix + '.html', renderReport(report))
}
