import { mkdir, writeFile } from 'node:fs/promises'
import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'
import { startDemo } from './server.js'

const { server, url } = await startDemo()
try {
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  await mkdir('reports', { recursive: true })
  for (const [path, selectors] of [
    ['healthy', ['#draft', '#notes']],
    ['broken', ['#draft', '#notes']],
    ['partial', ['#draft', '#notes']],
    ['online-only', ['#draft']],
  ]) {
    console.log(path)
    const results = await audit({ url: url + '/' + path, selectors, launchOptions })
    const report = buildReport(results)
    console.table(results.map(({ name, status }) => ({ name, status })))
    await writeFile('reports/demo-' + path + '.json', JSON.stringify(report, null, 2) + '\n')
    await writeFile('reports/demo-' + path + '.html', renderReport(report))
  }
  console.log('Demo reports are available in reports/')
} finally {
  server.close()
}
