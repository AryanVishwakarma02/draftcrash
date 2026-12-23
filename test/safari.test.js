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
  test('native Safari reload distinguishes saved, lost and unsupported fields', async t => {
    // A developer's Selenium defaults must never redirect a native Safari audit.
    process.env.SELENIUM_BROWSER = 'unsupported'
    const { server, url } = await startDemo()
    t.after(() => server.close())
    for (const [path, selector, expected] of [
      ['/healthy', '#draft', 'pass'], ['/broken', '#draft', 'lost'], ['/healthy', '#password', 'setup-error'],
    ]) {
      const [result] = await audit({ url: url + path, browser: 'safari', selector })
      assert.equal(result.status, expected)
    }
  })
}
