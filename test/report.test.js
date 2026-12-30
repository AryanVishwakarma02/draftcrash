import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, renderReport } from '../report.js'

test('report separates verified loss, partial recovery and uncertainty', () => {
  const report = buildReport(['pass', 'lost', 'partial', 'unverified', 'setup-error']
    .map(status => ({ name: 'reload', status })))
  assert.equal(report.scenarioCount, 5)
  assert.equal(report.fullyRecovered, 1)
  assert.deepEqual(report.totals, { pass: 1, lost: 1, partial: 1, unverified: 1, 'setup-error': 1 })
  assert.equal(report.schemaVersion, 1)
})


test('HTML report shows totals and escapes scenario names', () => {
  const report = buildReport([{ name: '<img src=x onerror=alert(1)>', status: 'lost', fields: [{ field: 1, status: 'lost' }] }])
  const html = renderReport(report)
  assert.match(html, /0 of 1 scenarios recovered/)
  assert.match(html, /Field 1: Lost/)
  assert.match(html, /&lt;img src=x/)
  assert.doesNotMatch(html, /<img src=x/)
})

test('reports false saved indicators only with observed loss', () => {
  const evidence = { rejected: 1, savedVisible: true }
  const render = (status, detail) => renderReport(buildReport([{ name: 'saveFailure', status, evidence: detail }]))
  assert.match(render('lost', evidence), /editor showed “Saved” before reload/)
  assert.doesNotMatch(render('pass', evidence), /first check found missing text/)
  assert.match(render('unverified', { rejected: 0 }), /No matching save request/)
})

test('renders package versions without a git revision', () => {
  const html = renderReport({ ...buildReport([]), repo: 'example', version: '5.4.1<test>' })
  assert.match(html, /5\.4\.1&lt;test&gt;/)
})

test('loss needs an expectation or a saved indicator before suggesting a bug', () => {
  const row = { name: 'reload', status: 'lost' }
  const explain = (expectedRecovery, evidence) =>
    buildReport([{ ...row, evidence }], 'chromium', expectedRecovery).scenarios[0].explanation
  assert.match(explain(), /Does the app promise/)
  assert.match(explain({ reload: true }), /Possible bug/)
  assert.match(explain({ reload: false }), /Expected behavior/)
  assert.match(explain({ reload: false }, { savedVisible: true }), /Possible bug/)
  assert.throws(() => explain({ reload: 'false' }), /expectedRecovery/)
  assert.throws(() => explain({ typo: true }), /expectedRecovery/)
})

test('only compares recovery after the same interruption at a longer delay', () => {
  const report = buildReport([
    { name: 'reopen', status: 'lost', settleMs: 0 },
    { name: 'reload', status: 'lost', settleMs: 0 },
    { name: 'reload', status: 'pass', settleMs: 3000 },
    { name: 'reload', status: 'pass', settleMs: 1500 },
  ])
  assert.doesNotMatch(report.scenarios[0].explanation, /1500/)
  assert.match(report.scenarios[1].explanation, /1500 ms/)
})

test('an existing confirmation does not prove the latest edit was saved', () => {
  const evidence = { savedVisible: true, rejected: 1, alreadyVisible: true }
  const html = renderReport(buildReport([{ name: 'saveFailure', status: 'lost', evidence }]))
  assert.match(html, /already visible/)
  assert.doesNotMatch(html, /Possible bug|editor showed “Saved”/)
})

test('partial recovery explains both kinds of explicit saving rules', () => {
  const row = { name: 'reload', status: 'partial' }
  const explain = reload => buildReport([row], 'chromium', { reload }).scenarios[0].explanation
  assert.match(explain(true), /Possible bug.*every field/)
  assert.match(explain(false), /expected the draft to clear/)
  assert.doesNotMatch(buildReport([row]).scenarios[0].explanation, /Possible bug/)
})

test('a restored older version violates an explicit clearing rule', () => {
  for (const name of ['rapidEdits', 'offlineEdit', 'staleTab', 'simultaneousEdits']) {
    const row = { name, status: 'lost', fields: [{ field: 1, status: 'lost', previousVersion: true }] }
    const report = buildReport([row], 'chromium', { [name]: false })
    assert.match(report.scenarios[0].explanation, /older version.*expected the draft to clear/)
  }
})

test('a sign-in follow-up keeps the original save indicator evidence', () => {
  for (const alreadyVisible of [true, false]) {
    const evidence = { rejected: 1, savedVisible: true, alreadyVisible, afterSignIn: { status: 'pass' } }
    const html = renderReport(buildReport([{ name: 'sessionExpired', status: 'lost', evidence }]))
    assert.match(html, /came back after signing in again/)
    assert.match(html, alreadyVisible ? /already visible/ : /editor showed “Saved” before reload/)
    assert.match(html, /Every edit was present after sign-in.*counts describe the first reload/)
    assert.doesNotMatch(html, /draft text was lost|Check whether the app offers a local backup/)
    assert.equal(html.includes('Possible bug'), !alreadyVisible)
  }
})

test('a blocked reload stays unverified when signing in restores the draft', () => {
  const row = { name: 'sessionExpired', status: 'unverified', evidence: { rejected: 1, afterSignIn: { status: 'pass' } } }
  const report = buildReport([row])
  assert.equal(report.totals.unverified, 1)
  assert.equal(report.fullyRecovered, 0)
  assert.match(report.scenarios[0].explanation, /first reload could not be checked.*present after sign-in/)
})

test('a longer delay can explain partial recovery without overriding an explicit rule', () => {
  const results = [
    { name: 'reload', status: 'partial', settleMs: 0 },
    { name: 'reload', status: 'partial', settleMs: 100 },
    { name: 'reload', status: 'pass', settleMs: 500 },
  ]
  assert.match(buildReport(results).scenarios[0].explanation, /Some fields.*500 ms/)
  assert.match(buildReport(results, 'chromium', { reload: true }).scenarios[0].explanation, /Possible bug/)
  assert.doesNotMatch(buildReport(results.slice(0, 2)).scenarios[0].explanation, /time to save/)
})
