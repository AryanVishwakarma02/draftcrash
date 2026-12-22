import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport } from '../report.js'

test('report separates verified loss, partial recovery and uncertainty', () => {
  const report = buildReport(['pass', 'lost', 'partial', 'unverified', 'setup-error']
    .map(status => ({ name: 'reload', status })))
  assert.equal(report.scenarioCount, 5)
  assert.equal(report.fullyRecovered, 1)
  assert.deepEqual(report.totals, { pass: 1, lost: 1, partial: 1, unverified: 1, 'setup-error': 1 })
  assert.equal(report.schemaVersion, 1)
})
