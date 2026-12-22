export function buildReport(results) {
  const totals = { pass: 0, lost: 0, partial: 0, unverified: 0, 'setup-error': 0 }
  for (const result of results) totals[result.status]++
  return {
    schemaVersion: 1,
    scenarioCount: results.length,
    fullyRecovered: totals.pass,
    totals,
    scenarios: results,
  }
}
