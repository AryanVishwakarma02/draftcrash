import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { audit } from './index.js'
import { buildReport, renderReport, saveFinding } from './report.js'

try {
  const config = JSON.parse(await readFile(process.argv[2] ?? 'draftcrash.json', 'utf8'))
  const results = await audit(config)
  const report = buildReport(results)
  await mkdir('reports', { recursive: true })
  await writeFile('reports/draftcrash.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile('reports/draftcrash.html', renderReport(report))
  console.table(results.map(({ name, status }) => ({ name, status })))
  for (const result of results) {
    if (result.evidence) console.log(saveFinding(result))
  }
  console.log('Reports: reports/draftcrash.json and reports/draftcrash.html')
  if (report.fullyRecovered !== report.scenarioCount) process.exitCode = 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
