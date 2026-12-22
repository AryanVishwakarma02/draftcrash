import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audit } from '../index.js'
import { startDemo } from '../demo/server.js'

test('draft audit detects loss and verified recovery', async () => {
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    for (const [path, expected] of [['/healthy', 'pass'], ['/broken', 'lost']]) {
      const results = await audit({ url: url + path, selector: '#draft', settleMs: 0, launchOptions })
      assert.equal(results.length, 3)
      assert.deepEqual(results.map(result => result.status), [expected, expected, expected])
    }
  } finally {
    server.close()
  }
})

test('rejects a non-web URL', async () => {
  await assert.rejects(audit({ url: 'file:///example', selector: '#draft' }), /HTTP/)
})
