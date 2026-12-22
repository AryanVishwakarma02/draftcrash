import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

function requireSuccessfulNavigation(response) {
  if (!response?.ok()) throw new Error('Document navigation did not return a successful HTTP status')
}

export const scenarios = {
  reload: async (page) => { requireSuccessfulNavigation(await page.reload()) },
  reopen: async (page, context, url) => {
    await page.close()
    const reopened = await context.newPage()
    requireSuccessfulNavigation(await reopened.goto(url))
    return reopened
  },
  restart: async (_page, context, url, _fields, _settleMs, restartBrowser) => {
    await context.close()
    const restarted = await restartBrowser()
    const page = restarted.pages()[0] ?? await restarted.newPage()
    requireSuccessfulNavigation(await page.goto(url))
    return page
  },
  offlineEdit: async (page, context, _url, fields, settleMs) => {
    await context.setOffline(true)
    try {
      for (const field of fields) {
        field.token = 'DraftCrash offline edit ' + randomUUID()
        const locator = page.locator(field.selector)
        await locator.fill(field.token)
        if (await locator.inputValue() !== field.token) throw new Error('Offline edit could not be entered')
      }
      await page.waitForTimeout(settleMs)
    } finally {
      await context.setOffline(false)
    }
    requireSuccessfulNavigation(await page.reload())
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
    requireSuccessfulNavigation(await page.reload())
  },
}

export async function audit({ url, selector, selectors = [selector], settleMs = 500, restoreMs = 1500, checks = Object.keys(scenarios), launchOptions = {} }) {
  if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('An HTTP(S) URL is required')
  if (!Array.isArray(selectors) || !selectors.length || selectors.length > 20 ||
      new Set(selectors).size !== selectors.length ||
      selectors.some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error('One to twenty unique draft field selectors are required')
  }
  if (!Number.isFinite(settleMs) || settleMs < 0 || settleMs > 30000) throw new Error('Invalid settleMs')
  if (!Number.isFinite(restoreMs) || restoreMs < 1 || restoreMs > 30000) throw new Error('Invalid restoreMs')
  if (!Array.isArray(checks) || !checks.length || new Set(checks).size !== checks.length ||
      checks.some(name => typeof name !== 'string' || !Object.hasOwn(scenarios, name))) {
    throw new Error('checks must contain unique supported scenario names')
  }
  const browser = checks.some(name => name !== 'restart') ? await chromium.launch(launchOptions) : null
  try {
    const results = []
    for (const name of checks) {
      const interrupt = scenarios[name]
      const profile = name === 'restart' ? await mkdtemp(join(tmpdir(), 'draftcrash-profile-')) : null
      let context
      async function openProfile() {
        context = await chromium.launchPersistentContext(profile, launchOptions)
        return context
      }
      const fields = selectors.map(selector => ({ selector, token: 'DraftCrash test ' + randomUUID() }))
      let populated = false
      try {
        context = profile ? await openProfile() : await browser.newContext()
        let page = context.pages()[0] ?? await context.newPage()
        requireSuccessfulNavigation(await page.goto(url))
        for (const field of fields) {
          const locator = page.locator(field.selector)
          const safeType = await locator.evaluate(element =>
            element instanceof HTMLTextAreaElement ||
            (element instanceof HTMLInputElement && ['text', 'search'].includes(element.type)))
          if (!safeType) throw new Error('Only text inputs and text areas can be audited')
        }
        for (const field of fields) await page.locator(field.selector).fill(field.token)
        for (const field of fields) {
          if (await page.locator(field.selector).inputValue() !== field.token) {
            throw new Error('Synthetic input did not match the expected value')
          }
        }
        populated = true
        await page.waitForTimeout(settleMs)
        page = (await interrupt(page, context, url, fields, settleMs, openProfile)) ?? page
        const fieldResults = await Promise.all(fields.map(async (field, index) => {
          try {
            const locator = page.locator(field.selector)
            await expect(locator).toHaveValue(field.token, { timeout: restoreMs })
            return { field: index + 1, status: 'pass' }
          } catch {
            const restored = await page.locator(field.selector).inputValue({ timeout: 500 }).catch(() => null)
            return { field: index + 1, status: restored === null ? 'unverified' : restored === field.token ? 'pass' : 'lost' }
          }
        }))
        let status = 'pass'
        if (fieldResults.some(result => result.status === 'unverified')) status = 'unverified'
        else if (fieldResults.every(result => result.status === 'lost')) status = 'lost'
        else if (fieldResults.some(result => result.status === 'lost')) status = 'partial'
        results.push({ name, status, fields: fieldResults })
      } catch {
        results.push({ name, status: populated ? 'unverified' : 'setup-error' })
      } finally {
        try {
          await context?.close()
        } finally {
          if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3 })
        }
      }
    }
    return results
  } finally {
    await browser?.close()
  }
}
