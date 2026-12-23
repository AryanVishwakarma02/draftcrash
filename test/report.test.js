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
  assert.doesNotMatch(render('pass', evidence), /draft text was lost/)
  assert.match(render('unverified', { rejected: 0 }), /No matching save request/)
})

test('renders package versions without a git revision', () => {
  const html = renderReport({ ...buildReport([]), repo: 'example', version: '5.4.1<test>' })
  assert.match(html, /5\.4\.1&lt;test&gt;/)
})
