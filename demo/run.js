import { audit } from '../index.js'
import { startDemo } from './server.js'

const { server, url } = await startDemo()
try {
  const launchOptions = process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
  for (const path of ['/healthy', '/broken']) {
    console.log(path)
    console.table(await audit({ url: url + path, selector: '#draft', launchOptions }))
  }
} finally {
  server.close()
}
