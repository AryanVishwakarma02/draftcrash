import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { audit } from './index.js'
import { buildReport, renderReport, saveFinding } from './report.js'

try {
  if (process.argv.length > 3) throw new Error('Usage: npm run audit -- [config.json]')
  const config = JSON.parse(await readFile(process.argv[2] ?? 'draftcrash.json', 'utf8'))
  if (process.env.BROWSER_CHANNEL && config.launchOptions === undefined) {
    config.launchOptions = { channel: process.env.BROWSER_CHANNEL }
  }
  const results = await audit(config)
  const report = buildReport(results, config.browser, config.expectedRecovery)
  report.restoreMs = config.restoreMs ?? 1500
  if (!Array.isArray(config.settleMs)) report.settleMs = config.settleMs ?? 500
  await mkdir('reports', { recursive: true })
  await writeFile('reports/draftcrash.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile('reports/draftcrash.html', renderReport(report))
  console.table(results.map(({ name, settleMs, status }) =>
    settleMs === undefined ? { name, status } : { name, settleMs, status }))
  for (const result of report.scenarios) {
    const prefix = result.name + (result.settleMs === undefined ? '' : ' at ' + result.settleMs + ' ms') + ' · '
    if (result.fields?.some(field => field.previousVersion)) console.log(prefix + result.explanation)
    if (result.evidence) console.log(prefix + saveFinding(result))
  }
  console.log('Reports: reports/draftcrash.json and reports/draftcrash.html')
  if (report.fullyRecovered !== report.scenarioCount) process.exitCode = 1
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid audit JSON. Check the configuration file.' : error.message)
  process.exitCode = 2
}
