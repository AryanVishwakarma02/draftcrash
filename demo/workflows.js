import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'
import { mkdir, writeFile } from 'node:fs/promises'

const browser = process.env.DRAFTCRASH_BROWSER ?? 'chromium'
const safari = browser === 'safari'
await mkdir('reports', { recursive: true })
for (const app of [
  { name: 'cyberchef', repo: 'gchq/CyberChef', version: '11.7.0',
    url: 'http://127.0.0.1:38123/CyberChef_v11.7.0.html', selectors: ['#input-text .cm-content'] },
  { name: 'node-red', repo: 'node-red/node-red', version: '4.1.3',
    url: 'http://127.0.0.1:38124/', selectors: ['#node-input-name', safari ? '.monaco-editor[data-uri]' : '.monaco-editor:visible'],
    async showEditor(page) {
      if (safari) {
        await page.wait(() => page.executeScript("return !!document.querySelector('#abc101')"), 15000)
        await page.executeScript(function () {
          const decline = [...document.querySelectorAll('button')].find(button =>
            button.textContent.trim() === 'No, do not enable notifications')
          decline?.click()
          RED.editor.edit(RED.nodes.node('abc101'))
        })
        await page.wait(() => page.executeScript(function () {
          const name = document.querySelector('#node-input-name')
          const editor = document.querySelector('.monaco-editor[data-uri]')
          return !!(name && editor && window.monaco?.editor.getModels().length &&
            !window.jQuery(':animated').length && name.getClientRects().length)
        }), 15000)
        return
      }
      const node = page.locator('#abc101')
      await node.waitFor()
      const decline = page.getByText('No, do not enable notifications', { exact: true })
      await page.addLocatorHandler(decline, () => decline.click(), { times: 1 })
      await node.dblclick({ timeout: 5000 })
      await page.locator('.monaco-editor .view-lines').click()
    },
  },
]) {
  const results = await audit({
    ...app, browser, checks: safari ? ['reload', 'reopen'] : ['reload', 'reopen', 'offlineEdit'],
    settleMs: [0, 1500], restoreMs: safari ? 10000 : 3500,
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    openDraft: safari ? undefined : async (page, url) => {
      const origin = new URL(url).origin
      await page.context().route('**/*', route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      return page.goto(url)
    },
  })
  console.log(browser, app.name, results.map(row => row.name + '@' + row.settleMs + '=' + row.status).join(' '))
  if (results.some(row => ['setup-error', 'unverified'].includes(row.status))) process.exitCode = 1
  const report = { ...buildReport(results, browser), repo: app.repo, version: app.version }
  const prefix = 'reports/' + browser + '-' + app.name
  await writeFile(prefix + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(prefix + '.html', renderReport(report))
}
