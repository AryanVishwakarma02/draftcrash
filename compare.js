import { readFile } from 'node:fs/promises'
import { validateChecks } from './report.js'

async function snapshot(path) {
  const report = JSON.parse(await readFile(path, 'utf8'))
  if (report.schemaVersion !== 1 || !['chromium', 'webkit', 'firefox', 'safari'].includes(report.browser) ||
      !Number.isFinite(report.restoreMs) || report.restoreMs < 1 || report.restoreMs > 30000 ||
      !Array.isArray(report.scenarios) || !report.scenarios.length || report.scenarios.length !== report.scenarioCount) {
    throw new Error('Expected a CLI report with timing metadata')
  }
  const outcomes = { pass: 0, partial: 0, lost: 0, unverified: 0, 'setup-error': 0 }
  const fields = new Map()
  const delays = new Set()
  const checks = new Set()
  for (const row of report.scenarios) {
    if (Object.hasOwn(row, 'settleMs') === Object.hasOwn(report, 'settleMs')) {
      throw new Error('Expected a single report delay or a delay on every trial')
    }
    const delay = row.settleMs ?? report.settleMs
    if (!Number.isFinite(delay) || delay < 0 || delay > 30000 ||
        !Array.isArray(row.fields) || !row.fields.length || row.fields.length > 20 ||
        row.fields.length !== report.scenarios[0].fields.length) {
      throw new Error('Cannot compare incomplete trials')
    }
    if (['saveFailure', 'sessionExpired'].includes(row.name) &&
        (!Number.isSafeInteger(row.evidence?.rejected) || row.evidence.rejected < 1)) {
      throw new Error('Save interruption requires evidence of a rejected request')
    }
    delays.add(delay)
    checks.add(row.name)
    const recovered = row.fields.filter(field => field.status === 'pass').length
    const status = recovered === 0 ? 'lost' : recovered === row.fields.length ? 'pass' : 'partial'
    if (row.status !== status) throw new Error('Trial outcome conflicts with field evidence')
    outcomes[status]++
    for (const [i, field] of row.fields.entries()) {
      const key = row.name + ' at ' + delay + ' ms, field ' + (i + 1)
      if (fields.has(key) || field.field !== i + 1 || !['pass', 'lost'].includes(field.status)) {
        throw new Error('Duplicate or incomplete field evidence')
      }
      fields.set(key, field.status)
    }
  }
  validateChecks([...checks], report.browser, report.scenarios[0].fields.length)
  if (delays.size > 10 || checks.size * delays.size !== report.scenarioCount) throw new Error('Invalid timing sweep')
  if (report.fullyRecovered !== outcomes.pass ||
      Object.entries(outcomes).some(([status, count]) => report.totals?.[status] !== count)) {
    throw new Error('Report totals conflict with trial outcomes')
  }
  return { browser: report.browser, restoreMs: report.restoreMs, fields }
}

try {
  if (process.argv.length < 3 || process.argv.length > 4) {
    throw new Error('Usage: npm run compare -- baseline.json [current.json]')
  }
  const baseline = await snapshot(process.argv[2])
  const current = await snapshot(process.argv[3] ?? 'reports/draftcrash.json')
  if (baseline.browser !== current.browser || baseline.restoreMs !== current.restoreMs ||
      baseline.fields.size !== current.fields.size || [...baseline.fields.keys()].some(key => !current.fields.has(key))) {
    throw new Error('Browser, timing, checks and fields must match the baseline')
  }
  for (const [key, status] of baseline.fields) {
    if (status === 'pass' && current.fields.get(key) === 'lost') {
      console.log('New loss:', key)
      process.exitCode = 1
    }
  }
  if (!process.exitCode) console.log('No new field losses.')
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid report JSON. Check both report files.' : error.message)
  process.exitCode = 2
}
