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
      assert.deepEqual(results.map(result => result.name), ['reload', 'reopen', 'restart', 'offlineEdit', 'offlineReload'])
      const single = await audit({ url: url + path, selector: '#draft', checks: ['reload'], settleMs: 0, launchOptions })
      assert.deepEqual(single.map(result => [result.name, result.status]), [['reload', expected]])
      assert.deepEqual(results.map(result => result.status), Array(5).fill(expected))
    }
  } finally {
    server.close()
  }
})

test('a session draft survives reload but disappears after a browser restart', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const results = await audit({ url: url + '/session-only', selector: '#draft',
    checks: ['reload', 'restart'], settleMs: 0, restoreMs: 300, launchOptions })
  assert.deepEqual(results.map(result => result.status), ['pass', 'lost'])
})

test('rejects a non-web URL', async () => {
  await assert.rejects(audit({ url: 'file:///example', selector: '#draft' }), /HTTP/)
})

test('rejects invalid scenario selections', async () => {
  const config = { url: 'http://localhost:3000', selector: '#draft' }
  for (const checks of [[], ['unknown'], ['reload', 'reload'], ['constructor']]) {
    await assert.rejects(audit({ ...config, checks }), /unique supported scenario/)
  }
})


test('detects partial draft recovery across fields', async () => {
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    const results = await audit({ url: url + '/partial', selectors: ['#draft', '#notes'],
      checks: ['reload'], settleMs: 0, launchOptions })
    assert.equal(results[0].status, 'partial')
    assert.deepEqual(results[0].fields, [{ field: 1, status: 'pass' }, { field: 2, status: 'lost' }])
    assert.doesNotMatch(JSON.stringify(results), /DraftCrash test/)
  } finally {
    server.close()
  }
})

test('waits for asynchronous draft restoration', async () => {
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    const results = await audit({ url: url + '/delayed', selector: '#draft',
      checks: ['reload'], settleMs: 0, restoreMs: 1500, launchOptions })
    assert.equal(results[0].status, 'pass')
  } finally {
    server.close()
  }
})

test('refuses to fill password fields', async () => {
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    const results = await audit({ url: url + '/healthy', selectors: ['#draft', '#password'],
      checks: ['reload'], settleMs: 0, launchOptions })
    assert.deepEqual(results, [{ name: 'reload', status: 'setup-error' }])
  } finally {
    server.close()
  }
})


test('finds stale drafts when offline edits are discarded', async () => {
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    const results = await audit({ url: url + '/online-only', selector: '#draft',
      checks: ['reload', 'offlineEdit'], settleMs: 0, restoreMs: 100, launchOptions })
    assert.deepEqual(results.map(result => result.status), ['pass', 'lost'])
  } finally {
    server.close()
  }
})

test('reports unverified recovery when the server returns an error page', async () => {
  const { server, url } = await startDemo()
  try {
    const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
    const results = await audit({ url: url + '/unavailable', selector: '#draft',
      checks: ['reload'], settleMs: 0, launchOptions })
    assert.deepEqual(results, [{ name: 'reload', status: 'unverified' }])
  } finally {
    server.close()
  }
})
