import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audit } from '../index.js'
import { startDemo } from '../demo/server.js'

test('invalid engines and unsupported Safari scenarios fail before launch', async () => {
  const config = { url: 'http://localhost', selector: '#draft' }
  await assert.rejects(audit({ ...config, browser: 'constructor' }), /Unsupported browser/)
  await assert.rejects(audit({ ...config, browser: 'safari', checks: ['restart'] }), /supports reload/)
  await assert.rejects(audit({ ...config, browser: 'webkit', launchOptions: { channel: 'msedge' } }), /Chromium/)
})

if (process.env.DRAFTCRASH_SAFARI === '1') {
  test('native Safari verifies both interruptions, frames, partial recovery and rejected fields', async t => {
    process.env.SELENIUM_BROWSER = 'unsupported'
    const { server, url } = await startDemo()
    t.after(() => server.close())
    const config = { browser: 'safari', settleMs: 100, restoreMs: 2500 }
    for (const [path, selectors, expected, frameSelector] of [
      ['/healthy', ['#draft', '#notes'], 'pass'],
      ['/partial', ['#draft', '#notes'], 'partial'],
      ['/keyboard', ['article'], 'pass'],
      ['/framed-healthy', ['#draft'], 'pass', 'iframe'],
      ['/broken', ['#draft'], 'lost'],
      ['/healthy', ['#draft', '#password'], 'setup-error'],
      ['/login-prompt', ['#draft', '#password'], 'setup-error'],
      ['/healthy', ['#draft', 'textarea#draft'], 'setup-error'],
      ['/nested', ['article', 'article p'], 'setup-error'],
    ]) {
      t.diagnostic('Running ' + path)
      const results = await audit({ ...config, url: url + path, selectors, frameSelector, checks: ['reload', 'reopen'] })
      assert.deepEqual(results.map(row => row.status), [expected, expected], path)
      if (expected === 'partial') {
        for (const row of results) assert.deepEqual(row.fields.map(f => f.status), ['pass', 'lost'])
      }
      assert.doesNotMatch(JSON.stringify(results), /DraftCrash test/)
    }
  })

  test('Safari detects a misleading save confirmation', async t => {
    const { server, url } = await startDemo()
    t.after(() => server.close())
    const [row] = await audit({ url: url + '/broken', browser: 'safari', selector: '#draft',
      restoreMs: 2500, async showEditor(driver) {
        await driver.executeScript(function () {
          document.querySelector('#draft').value = 'Default text'
          document.querySelector('#draft').oninput = () => { document.querySelector('#state').textContent = 'Saved' }
        })
      } })
    assert.equal(row.status, 'lost')
    assert.equal(row.saveClue, 'newConfirmation')
    assert.equal(row.fields[0].differentText, true)
  })

  test('Safari matches Monaco models by URI and waits for asynchronous writes', async t => {
    const { server, url } = await startDemo()
    t.after(() => server.close())
    const results = await audit({
      url, browser: 'safari', selector: '.monaco-editor', checks: ['reload', 'reopen'],
      settleMs: 0, restoreMs: 3000,
      async showEditor(driver) {
        await driver.executeScript(function () {
          const el = document.createElement('div')
          el.className = 'monaco-editor'
          el.dataset.uri = 'draft'
          document.body.append(el)
          window.monaco = { editor: { getModels: () => [
            { uri: 'other', getValue: () => 'Wrong model' },
            {
              uri: 'draft',
              getValue: () => localStorage.getItem('draft') || '',
              setValue: value => setTimeout(() => localStorage.setItem('draft', value), 250),
            },
          ] } }
        })
      },
    })
    assert.deepEqual(results.map(row => row.status), ['pass', 'pass'])
  })
}
