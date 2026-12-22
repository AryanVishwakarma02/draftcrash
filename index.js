import { chromium } from 'playwright'
import { randomUUID } from 'node:crypto'

export const scenarios = {
  reload: async (page) => { await page.reload() },
  reopen: async (page, context, url) => {
    await page.close()
    const reopened = await context.newPage()
    await reopened.goto(url)
    return reopened
  },
  offlineReload: async (page, context) => {
    await context.setOffline(true)
    try {
      await page.reload()
    } catch {
      // Some apps cannot load offline. Check recovery once connectivity returns.
    } finally {
      await context.setOffline(false)
    }
    await page.reload()
  },
}

export async function audit({ url, selector, settleMs = 500, checks = Object.keys(scenarios), launchOptions = {} }) {
  if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('An HTTP(S) URL is required')
  if (typeof selector !== 'string' || !selector.trim()) throw new Error('A draft field selector is required')
  if (!Number.isFinite(settleMs) || settleMs < 0 || settleMs > 30000) throw new Error('Invalid settleMs')
  if (!Array.isArray(checks) || !checks.length || new Set(checks).size !== checks.length ||
      checks.some(name => !Object.hasOwn(scenarios, name))) {
    throw new Error('checks must contain unique supported scenario names')
  }
  const browser = await chromium.launch(launchOptions)
  try {
    const results = []
    for (const name of checks) {
      const interrupt = scenarios[name]
      const context = await browser.newContext()
      const token = 'DraftCrash test ' + randomUUID()
      let populated = false
      try {
        let page = await context.newPage()
        await page.goto(url)
        await page.locator(selector).fill(token)
        populated = true
        await page.waitForTimeout(settleMs)
        page = (await interrupt(page, context, url)) ?? page
        const restored = await page.locator(selector).inputValue({ timeout: 5000 })
        results.push({ name, status: restored === token ? 'pass' : 'lost' })
      } catch {
        results.push({ name, status: populated ? 'unverified' : 'setup-error' })
      } finally {
        await context.close()
      }
    }
    return results
  } finally {
    await browser.close()
  }
}


