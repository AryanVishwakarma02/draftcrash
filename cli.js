import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { audit } from './index.js'
import { buildReport } from './report.js'

try {
  const config = JSON.parse(await readFile(process.argv[2] ?? 'draftcrash.json', 'utf8'))
  const results = await audit(config)
  const report = buildReport(results)
  await mkdir('reports', { recursive: true })
  await writeFile('reports/draftcrash.json', JSON.stringify(report, null, 2) + '\n')
  console.table(results.map(({ name, status }) => ({ name, status })))
  console.log('JSON report: reports/draftcrash.json')
  if (report.fullyRecovered !== report.scenarioCount) process.exitCode = 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
