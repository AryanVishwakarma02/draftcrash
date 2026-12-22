import { readFile } from 'node:fs/promises'
import { audit } from './index.js'

try {
  const config = JSON.parse(await readFile(process.argv[2] ?? 'draftcrash.json', 'utf8'))
  const results = await audit(config)
  console.table(results)
  if (results.some(result => result.status !== 'pass')) process.exitCode = 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
