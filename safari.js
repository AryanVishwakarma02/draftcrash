import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Builder, By, until } from 'selenium-webdriver'

export async function safariReload(url, selector, settleMs, restoreMs) {
  const driver = await new Builder().disableEnvironmentOverrides().forBrowser('safari').build()
  const token = 'DraftCrash test ' + randomUUID()
  const value = element => driver.executeScript('return arguments[0].value', element)
  let populated = false
  try {
    async function field() {
      const status = await driver.executeScript("return performance.getEntriesByType('navigation')[0]?.responseStatus")
      if (status && (status < 200 || status >= 300)) throw new Error('Document failed to load')
      const matches = await driver.wait(until.elementsLocated(By.css(selector)), restoreMs)
      if (matches.length !== 1 || !await driver.executeScript(
        "return arguments[0].matches('textarea,input:not([type]),input[type=text],input[type=search]')", matches[0]
      )) throw new Error('Expected a single text field')
      return matches[0]
    }
    await driver.get(url)
    const input = await field()
    await input.clear()
    await input.sendKeys(token)
    if (await value(input) !== token) throw new Error('Input mismatch')
    populated = true
    await delay(settleMs)
    await driver.navigate().refresh()
    await driver.wait(until.stalenessOf(input), restoreMs)
    const restored = await field()
    const deadline = Date.now() + restoreMs
    while (await value(restored) !== token) {
      if (Date.now() >= deadline) return 'lost'
      await delay(50)
    }
    return 'pass'
  } catch {
    return populated ? 'unverified' : 'setup-error'
  } finally {
    await driver.quit()
  }
}
