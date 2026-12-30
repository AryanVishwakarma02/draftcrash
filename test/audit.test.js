import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'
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

test('edits contenteditable drafts saved on keyup and detects an unsaved sibling', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const results = await audit({ url: url + '/keyboard', selectors: ['article', '#draft'],
    checks: ['reload', 'offlineEdit'], settleMs: 0, restoreMs: 300, launchOptions })
  for (const result of results) {
    assert.equal(result.status, 'partial')
    assert.deepEqual(result.fields.map(field => field.status), ['pass', 'lost'])
  }
})

test('rejects a non-web URL', async () => {
  await assert.rejects(audit({ url: 'file:///example', selector: '#draft' }), /HTTP/)
})

test('validates all interruption delays before launching a browser', async () => {
  for (const settleMs of [[], [0, 0], [100, -1], [null], ['500'], [30001], Array.from({ length: 11 }, (_, i) => i)]) {
    await assert.rejects(audit({ url: 'http://localhost', selector: '#draft', settleMs }), /Invalid settleMs/)
  }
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
    assert.equal(results[1].fields[0].previousVersion, true)
    const message = buildReport(results).scenarios[1].explanation
    assert.match(message, /earlier online version/)
    assert.doesNotMatch(message, /older tab|Possible bug/)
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

test('autosave failure distinguishes misleading confirmation, local backup and missing requests', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const config = {
    selector: '#draft', savePath: '/api/draft', savedSelector: '#state:text-is("Saved")',
    checks: ['saveFailure'], restoreMs: 300,
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
  }
  const [control, failed] = await audit({ ...config, url: url + '/false-saved', checks: ['reload', 'saveFailure'] })
  assert.equal(control.status, 'pass')
  assert.equal(failed.status, 'lost')
  assert.deepEqual(failed.evidence, { rejected: 1, savedVisible: true })
  const [fallback] = await audit({ ...config, url: url + '/fallback' })
  assert.equal(fallback.status, 'pass')
  assert.deepEqual(fallback.evidence, { rejected: 1, savedVisible: false })
  const [transparent] = await audit({ ...config, url: url + '/false-saved', async showEditor(page) {
    await page.locator('#state').evaluate(el => { el.style.opacity = '0' })
  } })
  assert.equal(transparent.status, 'lost')
  assert.equal(transparent.evidence.savedVisible, false)
  assert.doesNotMatch(renderReport(buildReport([transparent])), /Possible bug/)
  const [missing] = await audit({ ...config, url: url + '/healthy' })
  assert.deepEqual(missing, { name: 'saveFailure', status: 'unverified', evidence: { rejected: 0 } })
  for (const savePath of [undefined, '//example.org/save', '/draft?key=secret', 'draft']) {
    await assert.rejects(audit({ ...config, url, savePath }), /exact savePath/)
  }
})

test('a stale tab can replace a newer draft when it leaves the editor', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const config = {
    selector: '#draft', checks: ['staleTab'], settleMs: 50, restoreMs: 300,
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
  }
  const [healthy] = await audit({ ...config, url: url + '/healthy' })
  assert.equal(healthy.status, 'pass')
  const [stale] = await audit({ ...config, url: url + '/stale-tab' })
  assert.equal(stale.status, 'lost')
  assert.deepEqual(stale.fields, [{ field: 1, status: 'lost', previousVersion: true }])
  assert.doesNotMatch(JSON.stringify(stale), /DraftCrash/)
  assert.match(renderReport(buildReport([stale])), /older version restored/)
  const [isolated] = await audit({ ...config, url: url + '/session-only' })
  assert.equal(isolated.status, 'unverified')
  assert.equal(isolated.sharedDraft, false)
  assert.match(buildReport([isolated]).scenarios[0].explanation, /before making competing edits/)
})

test('reads the editor document in a frame even when the keyboard buffer is empty', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const config = { url: url + '/framed', frameSelector: 'iframe', selectors: ['.CodeMirror', '.ace_editor'],
    checks: ['reload', 'offlineEdit'], settleMs: 0, restoreMs: 300, launchOptions }
  await assert.rejects(audit({ ...config, frameSelector: ' ' }), /frameSelector/)
  for (const result of await audit(config)) {
    assert.deepEqual(result.fields.map(field => field.status), ['pass', 'lost'])
  }
  const [tabs] = await audit({ ...config, selectors: ['.CodeMirror'], checks: ['staleTab'] })
  assert.equal(tabs.status, 'pass')
})

test('opens an untitled Monaco draft once and checks its rendered text after reload', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  let opened = 0
  const [result] = await audit({
    url, selector: '.monaco-editor', checks: ['reload'], settleMs: 0, launchOptions,
    async openDraft(page, url) {
      opened++
      await page.addInitScript(() => {
        window.addEventListener('DOMContentLoaded', () => {
          const root = document.createElement('div')
          root.className = 'monaco-editor'
          root.innerHTML = '<textarea class="inputarea"></textarea><div class="view-lines"></div>'
          document.body.append(root)
          const lines = root.lastElementChild
          lines.textContent = localStorage.draft || ''
          root.firstElementChild.oninput = event => {
            lines.textContent = localStorage.draft = event.target.value.replaceAll(' ', '\u00a0')
          }
        })
      })
      return page.goto(url)
    },
  })
  assert.equal(opened, 1)
  assert.equal(result.status, 'pass')
})

test('reopens a 20-field editor and checks each saved value independently', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const selectors = Array.from({ length: 20 }, (_, i) => '#field' + i)
  const results = await audit({
    url, selectors, launchOptions, settleMs: 0, restoreMs: 500, checks: ['reload', 'reopen'],
    async showEditor(page) {
      await page.evaluate(selectors => {
        for (const [i, selector] of selectors.entries()) {
          const field = document.createElement('textarea')
          field.id = selector.slice(1)
          field.autocomplete = 'off'
          field.value = localStorage.getItem(selector) ?? ''
          if (i % 2 === 0) field.oninput = () => localStorage.setItem(selector, field.value)
          document.body.append(field)
        }
      }, selectors)
    },
  })
  for (const row of results) {
    assert.equal(row.status, 'partial')
    assert.deepEqual(row.fields.map(field => field.status), selectors.map((_, i) => i % 2 ? 'lost' : 'pass'))
  }
  await assert.rejects(audit({ url, selectors: [...selectors, '#extra'] }), /twenty/)
  await assert.rejects(audit({ url, selectors, showEditor: 'click' }), /showEditor/)
})

test('a link setting needs a verified restore and keeps the original loss', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  for (const path of ['/link', '/broken-link']) {
    let visits = 0
    const rows = await audit({ url: url + path, selector: '#draft', checks: ['reopen'],
      settleMs: 0, restoreMs: 400, launchOptions, showEditor() { visits++ } })
    assert.equal(visits, 3)
    assert.equal(rows[0].status, 'lost')
    assert.equal(rows[0].updatedLinkRestored, path === '/link' ? true : undefined)
    assert.doesNotMatch(JSON.stringify(rows), /DraftCrash|localhost|127\.0\.0\.1/)
    const report = buildReport(rows)
    assert.equal(renderReport(report).includes('Link recovery verified'), path === '/link')
    assert.match(buildReport(rows, 'chromium', { reopen: true }).scenarios[0].explanation, /Possible bug/)
  }
})

test('distinguishes a new save message from an old one and manual controls', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  for (const [before, after, clue] of [
    ['', 'Saved', 'newConfirmation'],
    ['Saved', 'Save draft', 'saveRequested'],
    ['Saved', 'Saved', undefined],
    ['Save and create checkpoint (Ctrl+S)', 'Save and create checkpoint (Ctrl+S)', 'checkpoint'],
  ]) {
    const [row] = await audit({
      url: url + '/broken', checks: ['reload'], selector: '#draft', settleMs: 0, restoreMs: 150, launchOptions,
      async showEditor(page) {
        await page.evaluate(([before, after]) => {
          const status = document.querySelector('#state')
          status.textContent = before
          document.querySelector('#draft').oninput = () => { status.textContent = after }
        }, [before, after])
      },
    })
    assert.equal(row.status, 'lost')
    assert.equal(row.saveClue, clue)
    const [scenario] = buildReport([row]).scenarios
    assert.equal(scenario.explanation.includes('Possible bug'), clue === 'newConfirmation')
  }
})

test('rejects invalid recovery rules before opening an editor', async () => {
  let opened = false
  await assert.rejects(audit({ url: 'http://localhost', selector: '#draft', checks: ['reload'],
    expectedRecovery: { reopen: true }, openDraft() { opened = true } }), /expectedRecovery/)
  assert.equal(opened, false)
})

test('save failure preserves caller routes during recovery', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  let reloads = 0
  const [result] = await audit({ url: url + '/fallback', selector: '#draft', checks: ['saveFailure'],
    launchOptions, savePath: '/api/draft', async openDraft(page, target) {
      await page.route(target, route => {
        reloads++
        return route.continue()
      })
      return page.goto(target)
    } })
  assert.equal(result.status, 'pass')
  assert.equal(reloads, 2)
})

test('expired session rejects writes with 401 and checks local recovery', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const config = { selector: '#draft', checks: ['sessionExpired'], savePath: '/api/draft',
    launchOptions, restoreMs: 250, savedSelector: '#state:text-is("Saved")' }
  for (const [path, expected] of [['fallback', 'pass'], ['false-saved', 'lost']]) {
    const statuses = []
    const [row] = await audit({ ...config, url: url + '/' + path, async openDraft(page, target) {
      page.on('response', response => {
        if (response.url().endsWith('/api/draft')) statuses.push(response.status())
      })
      return page.goto(target)
    } })
    assert.deepEqual(statuses, [401])
    assert.equal(row.status, expected)
    assert.match(renderReport(buildReport([row])), /HTTP 401 returned/)
  }
  await assert.rejects(audit({ ...config, url, savePath: undefined }), /exact savePath/)
})

test('concurrent edits expose whole-form overwrites across tabs', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const config = { url: url + '/healthy', selectors: ['#draft', '#notes'], launchOptions,
    checks: ['simultaneousEdits'], settleMs: 100, restoreMs: 500 }
  await assert.rejects(audit({ ...config, selectors: ['#draft'] }), /exactly two/)
  const writers = []
  const [healthy] = await audit({ ...config, saveDraft(page, check) {
    assert.equal(check, 'simultaneousEdits')
    writers.push(page)
  } })
  assert.equal(writers.length, 3)
  assert.equal(writers[0], writers[1])
  assert.notEqual(writers[1], writers[2])
  assert.equal(healthy.status, 'pass')
  let visits = 0
  const [race] = await audit({ ...config, async showEditor(page) {
    if (++visits !== 2) return
    await page.evaluate(() => {
      const draft = document.querySelector('#draft')
      const notes = document.querySelector('#notes')
      // Hold the second tab's save until the first tab has written its edit.
      notes.addEventListener('input', event => {
        event.stopImmediatePropagation()
        const earlier = draft.value
        const save = () => {
          localStorage.setItem('draft', earlier)
          localStorage.setItem('notes', notes.value)
        }
        if (localStorage.getItem('draft') !== earlier) save()
        else window.addEventListener('storage', event => {
          if (event.key === 'draft') save()
        })
      }, true)
    })
  } })
  assert.equal(race.status, 'partial')
  assert.equal(race.fields.filter(field => field.previousVersion).length, 1)
  assert.match(buildReport([race]).scenarios[0].explanation, /Two tabs/)
})

test('an old parent confirmation cannot mask a new frame confirmation', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const [row] = await audit({ url: url + '/framed', frameSelector: 'iframe', selector: '#draft',
    launchOptions, checks: ['reload'], settleMs: 0, restoreMs: 300, async showEditor(page) {
      await page.locator('#state').evaluate(el => { el.textContent = 'Saved' })
      await page.frameLocator('iframe').locator('#draft').evaluate(el => {
        el.oninput = () => { document.querySelector('#state').textContent = 'Saved' }
      })
    } })
  assert.equal(row.status, 'lost')
  assert.equal(row.saveClue, 'newConfirmation')
})

test('rapid edits detect older saves completing last', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  for (const reversed of [false, true]) {
    const [row] = await audit({ url: url + '/broken', selector: '#draft', checks: ['rapidEdits'],
      launchOptions, settleMs: 250, restoreMs: 300, async showEditor(page) {
        await page.evaluate(reversed => {
          const field = document.querySelector('#draft')
          field.value = localStorage.getItem('draft') || ''
          const pending = []
          field.oninput = () => {
            const text = field.value
            pending.push(() => localStorage.setItem('draft', text))
            if (pending.length === 2) {
              if (reversed) pending.reverse()
              pending.forEach(save => save())
            }
          }
        }, reversed)
      } })
    assert.equal(row.status, reversed ? 'lost' : 'pass')
    if (reversed) {
      assert.equal(row.fields[0].previousVersion, true)
      assert.match(buildReport([row]).scenarios[0].explanation, /first edit/)
    }
  }
})

test('a password prompt replacing the editor is unverified', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  let visits = 0
  const [row] = await audit({ url: url + '/healthy', selector: '#draft', launchOptions,
    checks: ['reload'], settleMs: 0, restoreMs: 200, async showEditor(page) {
      if (++visits === 2) await page.locator('#draft').evaluate(el => {
        el.outerHTML = '<input id="draft" type="password">'
      })
    } })
  assert.equal(row.status, 'unverified')
})

test('manual controls from the online edit cannot explain an offline loss', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const [row] = await audit({ url: url + '/broken', selector: '#draft', checks: ['offlineEdit'],
    launchOptions, settleMs: 0, restoreMs: 250, async showEditor(page) {
      await page.locator('#state').evaluate(el => { el.textContent = 'Save and create checkpoint' })
    } })
  assert.equal(row.status, 'lost')
  assert.equal(row.saveClue, undefined)
})

test('rapid edits distinguish a first save from a confirmation of the latest edit', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  for (const [label, expected] of [['Saved', undefined], ['Save draft', 'saveRequested']]) {
    const [row] = await audit({ url: url + '/broken', selector: '#draft', checks: ['rapidEdits'],
      launchOptions, settleMs: 0, restoreMs: 250, async showEditor(page) {
        await page.evaluate(label => {
          let edits = 0
          document.querySelector('#draft').oninput = () => {
            document.querySelector('#state').textContent = ++edits === 1 ? 'Saved' : label
          }
        }, label)
      } })
    assert.equal(row.status, 'lost')
    assert.equal(row.saveClue, expected)
  }
})

test('manual saves run inside the interruption window and override button guesses', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const statuses = []
  const config = { url: url + '/broken', selector: '#draft', launchOptions, checks: ['reload', 'sessionExpired'],
    savePath: '/api/draft', settleMs: 0, restoreMs: 300, async showEditor(page) {
      await page.evaluate(() => {
        document.querySelector('#state').textContent = 'Save and create checkpoint'
        document.querySelector('#draft').value = localStorage.getItem('manual') ?? ''
      })
    },
    async saveDraft(page) {
      statuses.push(await page.evaluate(async () => {
        const value = document.querySelector('#draft').value
        const response = await fetch('/api/draft', { method: 'POST', body: value })
        if (response.ok) localStorage.setItem('manual', value)
        return response.status
      }))
    } }
  await assert.rejects(audit({ ...config, saveDraft: 'click' }), /saveDraft/)
  const results = await audit(config)
  assert.deepEqual(statuses, [204, 401])
  assert.deepEqual(results.map(row => row.status), ['pass', 'lost'])
  const explanation = buildReport(results).scenarios[1].explanation
  assert.match(explanation, /401/)
  assert.doesNotMatch(explanation, /checkpoint/i)
  const [manual] = await audit({ ...config, checks: ['reload'], async saveDraft(page) {
    await page.evaluate(() => fetch('/api/draft', { method: 'POST' }).then(response => response.status))
  } })
  assert.equal(manual.status, 'lost')
  assert.equal(manual.saveClue, undefined)
  assert.doesNotMatch(buildReport([manual]).scenarios[0].explanation, /left before using/)
  const [failed] = await audit({ ...config, checks: ['sessionExpired'], async saveDraft(page) {
    await config.saveDraft(page)
    throw new Error('Editor closed after rejection')
  } })
  assert.equal(failed.status, 'unverified')
  assert.equal(failed.evidence.rejected, 1)
})

test('sign-in rechecks the original edit without writing it again or masking a failed login', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const config = {
    url: url + '/false-saved', selector: '#draft', checks: ['sessionExpired'], savePath: '/api/draft',
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    settleMs: 300, restoreMs: 400,
    async openDraft(page, target) {
      await page.addInitScript(() => {
        document.addEventListener('input', event => sessionStorage.setItem('pending', event.target.value))
        window.addEventListener('load', () => {
          if (location.search === '?signed-in') document.querySelector('#draft').value = sessionStorage.getItem('pending')
        })
      })
      return page.goto(target)
    },
  }
  await assert.rejects(audit({ ...config, signInAgain: true }), /signInAgain/)
  const [row] = await audit({ ...config, signInAgain: (page, target) => page.goto(target + '?signed-in') })
  assert.equal(row.status, 'lost')
  assert.equal(row.evidence.afterSignIn.status, 'pass')
  const html = renderReport(buildReport([row]))
  assert.match(html, /Recovered after sign-in/)
  assert.doesNotMatch(html, /DraftCrash test|signed-in/)
  let visits = 0
  const [login] = await audit({ ...config, async showEditor(page) {
    if (++visits === 2) await page.locator('#draft').evaluate(el => {
      el.outerHTML = '<input type="password" id="draft">'
    })
  }, signInAgain: (page, target) => page.goto(target + '?signed-in') })
  assert.equal(login.status, 'unverified')
  assert.equal(login.evidence.afterSignIn.status, 'pass')
  const [blocked] = await audit({ ...config, async saveDraft(page) {
    await page.route(config.url, route => route.fulfill({ status: 401, contentType: 'text/html', body: 'Login required' }))
  }, signInAgain: (page, target) => page.goto(target + '?signed-in') })
  assert.equal(blocked.status, 'unverified')
  assert.equal(blocked.evidence.afterSignIn.status, 'pass')
  assert.match(renderReport(buildReport([blocked])), /Unverified after reload, Recovered after sign-in/)
  const [failed] = await audit({ ...config, signInAgain() { throw new Error('private login details') } })
  assert.equal(failed.status, 'lost')
  assert.equal(failed.evidence.afterSignIn.status, 'unverified')
  assert.doesNotMatch(JSON.stringify(failed), /private login details/)
})

test('rich text recovery distinguishes changed whitespace and a replaced editor', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  for (const expected of ['lost', 'unverified']) {
    let visits = 0
    const [result] = await audit({ url: url + '/keyboard', selector: 'article', launchOptions,
      checks: ['reload'], settleMs: 0, restoreMs: 250, async showEditor(page) {
        if (++visits === 2) await page.locator('article').evaluate((editor, expected) => {
          if (expected === 'lost') {
            editor.style.whiteSpace = 'pre'
            editor.innerText = editor.innerText.replace(' ', '  ')
          } else editor.contentEditable = 'false'
        }, expected)
      } })
    assert.equal(result.status, expected)
  }
})

test('a transparent status inside a hidden panel cannot confirm a lost draft', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  const [row] = await audit({ url: url + '/broken', selector: '#draft', launchOptions,
    checks: ['reload'], settleMs: 0, restoreMs: 200, async showEditor(page) {
      await page.evaluate(() => {
        const panel = document.createElement('div')
        panel.style.opacity = '0'
        panel.append(document.querySelector('#state'))
        document.body.append(panel)
        document.querySelector('#draft').oninput = () => { panel.firstChild.textContent = 'Saved' }
      })
    } })
  assert.equal(row.status, 'lost')
  assert.equal(row.saveClue, undefined)
})

test('duplicate and nested editors are rejected before the first write', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  let writes = 0
  for (const selectors of [['#draft', 'textarea#draft'], ['article', 'article p'], ['article p', 'article']]) {
    const [row] = await audit({ url: url + '/nested', selectors,
      launchOptions, checks: ['reload'], settleMs: 0, async showEditor(page) {
        page.on('console', message => { if (message.text() === 'input') writes++ })
        await page.evaluate(() => document.addEventListener('input', () => console.log('input')))
      } })
    assert.equal(row.status, 'setup-error')
  }
  assert.equal(writes, 0)
})

test('a constrained sibling stops setup before autosave can change another field', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  let writes = 0
  const [row] = await audit({ url: url + '/healthy', selectors: ['#draft', '#notes'], launchOptions,
    checks: ['reload'], settleMs: 0, async showEditor(page) {
      page.on('console', message => { if (message.text() === 'changed') writes++ })
      await page.evaluate(() => {
        document.querySelector('#notes').maxLength = 10
        document.querySelector('#draft').oninput = () => console.log('changed')
      })
    } })
  assert.equal(row.status, 'setup-error')
  assert.equal(writes, 0)
})

test('second edits fit the same length limit as the shared starting draft', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const rows = await audit({ url: url + '/healthy', selectors: ['#draft', '#notes'],
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    checks: ['rapidEdits', 'simultaneousEdits'], settleMs: 0, restoreMs: 500,
    async showEditor(page) {
      await page.locator('textarea').evaluateAll(fields => fields.forEach(field => { field.maxLength = 52 }))
    } })
  assert.deepEqual(rows.map(row => row.status), ['pass', 'pass'])
})

test('rejects conflicting field lists before opening the editor', async () => {
  await assert.rejects(audit({ url: 'http://localhost', selector: '#draft', selectors: ['#other'] }),
    /selector or selectors/)
})

test('two fields must recover together before the trial can pass', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  let visits = 0
  const [row] = await audit({ url: url + '/healthy', selectors: ['#draft', '#notes'],
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    checks: ['reload'], settleMs: 0, restoreMs: 700, async showEditor(page) {
      if (++visits === 2) await page.evaluate(() => {
        const notes = document.querySelector('#notes')
        const saved = notes.value
        notes.value = ''
        setTimeout(() => {
          document.querySelector('#draft').value = ''
          notes.value = saved
        }, 200)
      })
    } })
  assert.equal(row.status, 'partial')
  assert.deepEqual(row.fields.map(field => field.status), ['lost', 'pass'])
})

test('tab checks stop if opening another tab clears the first editor', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const saves = []
  const rows = await audit({ url: url + '/healthy', selectors: ['#draft', '#notes'],
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    checks: ['staleTab', 'simultaneousEdits'], settleMs: 0, restoreMs: 250,
    async showEditor(page) {
      const [first] = page.context().pages()
      if (first !== page) await first.locator('#draft').evaluate(field => { field.value = '' })
    },
    saveDraft(page, name) { saves.push(name) },
  })
  assert.deepEqual(rows.map(row => [row.status, row.sharedDraft]), [['unverified', false], ['unverified', false]])
  assert.deepEqual(saves, ['staleTab', 'simultaneousEdits'])
})

test('a missing field cannot extend the recovery window while waiting for its selector', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  let visits = 0
  const [row] = await audit({ url: url + '/healthy', selector: '#draft',
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    checks: ['reload'], settleMs: 0, restoreMs: 50, async showEditor(page) {
      if (++visits === 2) await page.evaluate(() => {
        const field = document.querySelector('#draft')
        field.remove()
        setTimeout(() => document.body.append(field), 250)
      })
    } })
  assert.equal(row.status, 'unverified')
})

test('Monaco checks the matching document even when the rendered line hides extra text', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const results = await audit({ url, selector: '.monaco-editor', checks: ['reload', 'reopen'],
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    settleMs: 0, restoreMs: 300, async showEditor(page) {
      await page.evaluate(() => {
        const root = document.createElement('div')
        root.className = 'monaco-editor'
        root.dataset.uri = 'draft'
        root.innerHTML = '<textarea class="inputarea"></textarea><div class="view-lines"></div>'
        document.body.append(root)
        const lines = root.lastElementChild
        lines.textContent = localStorage.draft || ''
        const reload = performance.getEntriesByType('navigation')[0].type === 'reload'
        window.monaco = { editor: { getModels: () => [
          { uri: 'other', getValue: () => 'unrelated' },
          { uri: 'draft', getValue: () => lines.textContent + (reload ? '\nextra text' : '') },
        ] } }
        root.firstElementChild.oninput = event => { lines.textContent = localStorage.draft = event.target.value }
      })
    } })
  assert.deepEqual(results.map(row => row.status), ['lost', 'pass'])
  assert.doesNotMatch(JSON.stringify(results), /extra text|unrelated/)
  assert.equal(results[0].fields[0].differentText, true)
  const report = buildReport(results, 'chromium', { reload: false })
  assert.match(report.scenarios[0].explanation, /different text.*clear/i)
  assert.match(renderReport(report), /Field 1: Lost \(different text present\)/)
})

test('an updated link can restore a missing field after partial recovery', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  const [row] = await audit({ url: url + '/link', selectors: ['#draft', '#notes'],
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    checks: ['reopen'], settleMs: 0, restoreMs: 300, async showEditor(page) {
      await page.locator('#notes').evaluate(el => {
        el.value = localStorage.notes ?? ''
        el.oninput = () => { localStorage.notes = el.value }
      })
    } })
  assert.equal(row.status, 'partial')
  assert.equal(row.updatedLinkRestored, true)
  const report = buildReport([row])
  assert.match(report.scenarios[0].explanation, /updated link brought/)
  assert.doesNotMatch(JSON.stringify(report), /127\.0\.0\.1|DraftCrash test/)
})

test('a sibling replaced by a password prompt receives no synthetic input', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  let changed = false
  const [row] = await audit({ url: url + '/login-prompt', selectors: ['#draft', '#password'],
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    checks: ['reload'], settleMs: 0, async showEditor(page) {
      page.on('console', message => { if (message.text() === 'changed') changed = true })
      await page.locator('#password').evaluate(el => { el.oninput = () => console.log('changed') })
    } })
  assert.equal(row.status, 'setup-error')
  assert.equal(changed, false)
})

test('a visible Save draft button suggests manual saving without clicking it', async t => {
  const { server, url } = await startDemo()
  t.after(() => server.close())
  for (const disabled of [false, true]) {
    const [row] = await audit({ url: url + '/broken', selector: '#draft', checks: ['reload'],
      launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
      settleMs: 0, restoreMs: 150, async showEditor(page) {
        await page.evaluate(disabled => {
          const save = document.createElement('input')
          save.type = 'submit'
          save.value = 'Save   draft'
          save.disabled = disabled
          save.onclick = () => { localStorage.clicked = 'yes' }
          document.body.append(save)
          if (localStorage.clicked) throw new Error('Unexpected click')
        }, disabled)
      } })
    assert.equal(row.status, 'lost')
    assert.equal(row.saveClue, disabled ? undefined : 'draftButton')
    assert.equal(buildReport([row]).scenarios[0].explanation.includes('manual save'), !disabled)
  }
})
