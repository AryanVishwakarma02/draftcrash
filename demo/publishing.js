import { benchmark } from './benchmark.js'

if (process.env.DRAFTCRASH_BROWSER === 'safari') throw new Error('Publishing benchmarks require a Playwright engine')
const token = process.env.JUPYTER_TOKEN
if (!/^[1-9][0-9]*$/.test(process.env.WP_DRAFT_ID ?? '')) throw new Error('Set WP_DRAFT_ID to a disposable draft ID')
if (!token) throw new Error('Provide a token for the disposable notebook server')
for (const app of [
  {
    name: 'notebook', repo: 'jupyter/notebook', version: '7.5.2',
    url: 'http://127.0.0.1:38125/notebooks/draft.ipynb?token=' + encodeURIComponent(token),
    selector: '.jp-MarkdownCell .cm-content',
    async showEditor(page) {
      const cell = page.locator('.jp-MarkdownCell')
      await cell.waitFor()
      const dismiss = page.locator('.jp-Dialog button').filter({ hasText: 'No Kernel' })
      await page.addLocatorHandler(dismiss, () => dismiss.click(), { times: 1 })
      await cell.dblclick()
    },
  },
  {
    name: 'wordpress', repo: 'WordPress/WordPress', version: '6.8.3',
    url: 'http://127.0.0.1:38126/wp-admin/post.php?post=' + process.env.WP_DRAFT_ID + '&action=edit',
    frameSelector: 'iframe[name="editor-canvas"]', selector: '.wp-block-post-title',
    async showEditor(page) {
      await page.locator('iframe[name="editor-canvas"]').waitFor()
      await page.keyboard.press('Escape')
    },
  },
]) {
  await benchmark(app, { checks: ['reload', 'reopen'], settleMs: 1500, restoreMs: 4000 })
}
