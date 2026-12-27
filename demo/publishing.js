import { benchmark } from './benchmark.js'

if (process.env.DRAFTCRASH_BROWSER === 'safari') throw new Error('Publishing benchmarks require a Playwright engine')
const tabs = process.argv.includes('--tabs')
const saves = tabs || process.argv.includes('--saves')
const notebook = saves ? 'tabs.ipynb' : 'draft.ipynb'
const token = process.env.JUPYTER_TOKEN
if (!/^[1-9][0-9]*$/.test(process.env.WP_DRAFT_ID ?? '')) throw new Error('Set WP_DRAFT_ID to a disposable draft ID')
if (!token) throw new Error('Provide a token for the disposable notebook server')
for (const app of [
  {
    name: 'notebook', repo: 'jupyter/notebook', version: '7.5.2',
    url: 'http://127.0.0.1:38125/notebooks/' + notebook + '?token=' + encodeURIComponent(token),
    selectors: saves
      ? ['.jp-MarkdownCell >> nth=0 >> .cm-content', '.jp-MarkdownCell >> nth=1 >> .cm-content']
      : ['.jp-MarkdownCell .cm-content'],
    savePath: '/api/contents/' + notebook,
    async saveDraft(page) {
      await page.keyboard.press('ControlOrMeta+s')
    },
    async showEditor(page) {
      const cell = page.locator('.jp-MarkdownCell')
      await cell.first().waitFor()
      const dismiss = page.locator('.jp-Dialog button').filter({ hasText: 'No Kernel' })
      await page.addLocatorHandler(dismiss, () => dismiss.click(), { times: 1 })
      await cell.first().dblclick()
      if (saves) await cell.nth(1).dblclick()
    },
  },
  {
    name: 'wordpress', repo: 'WordPress/WordPress', version: '6.8.3',
    url: 'http://127.0.0.1:38126/wp-admin/post.php?post=' + process.env.WP_DRAFT_ID + '&action=edit',
    savePath: '/wp-json/wp/v2/posts/' + process.env.WP_DRAFT_ID,
    async saveDraft(page) {
      await page.evaluate(() => window.wp.data.dispatch('core/editor').savePost())
    },
    frameSelector: 'iframe[name="editor-canvas"]',
    selectors: saves ? ['.wp-block-post-title', '.wp-block-paragraph'] : ['.wp-block-post-title'],
    async showEditor(page) {
      await page.locator('iframe[name="editor-canvas"]').waitFor()
      await page.keyboard.press('Escape')
      if (saves) {
        await page.waitForFunction(id => {
          const editor = window.wp?.data?.select('core/editor')
          return editor?.getCurrentPostId() === id && editor.getCurrentPost().status === 'draft'
        }, Number(process.env.WP_DRAFT_ID), { timeout: 12000 })
      }
    },
  },
]) {
  if (tabs) {
    await benchmark({ ...app, name: app.name + '-concurrent' }, {
      checks: ['simultaneousEdits'], settleMs: 1500, restoreMs: 4000,
    })
    continue
  }
  await benchmark(saves ? { ...app, name: app.name + '-saves' } : { ...app, saveDraft: undefined }, {
    checks: saves ? ['reload', 'sessionExpired', 'simultaneousEdits'] : ['reload', 'reopen'],
    settleMs: 1500, restoreMs: 4000,
  })
}
