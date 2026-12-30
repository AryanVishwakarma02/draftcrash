import { saveControls, recordSaveClue } from './controls.js'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Builder, By, until } from 'selenium-webdriver'
import safari from 'selenium-webdriver/safari.js'

export async function safariTrials(options, runs) {
  const service = new safari.ServiceBuilder('/usr/bin/safaridriver')
  if (process.env.DRAFTCRASH_SAFARI === '1') service.setStdio('inherit')
  const server = service.build()
  try {
    const address = await server.start().catch(async error => {
      // A previous SafariDriver can still be shutting down. Never replay a started trial.
      if (!error.message.includes('Server terminated early')) throw error
      await delay(2000)
      return server.start()
    })
    const results = []
    for (const run of runs) {
      const driver = await new Builder().disableEnvironmentOverrides().usingServer(address).forBrowser('safari').build()
      try {
        results.push(await webdriverTrial(driver, { ...options, ...run }))
      } finally {
        await driver.quit()
      }
    }
    return results
  } finally {
    await server.kill()
  }
}

export async function webdriverTrial(driver, { url, selectors, frameSelector, name, settleMs, restoreMs, showEditor }) {
  const tokens = selectors.map(() => 'DraftCrash test ' + randomUUID())
  let populated = false
  let before
  async function enterDocument() {
    const status = await driver.executeScript("return performance.getEntriesByType('navigation')[0]?.responseStatus")
    if (status && (status < 200 || status >= 300)) throw new Error('Document failed to load')
    await showEditor?.(driver)
    if (!populated) before = [await driver.executeScript(saveControls)]
    if (frameSelector) {
      const frames = await driver.wait(until.elementsLocated(By.css(frameSelector)), restoreMs)
      if (frames.length !== 1) throw new Error('Expected one frame')
      await driver.switchTo().frame(frames[0])
      if (!populated) before.push(await driver.executeScript(saveControls))
    }
  }
  // Resolve again on every poll because editors may replace their DOM during hydration.
  function snapshot(writing) {
    return driver.executeScript(function (selectors, tokens, writing) {
      const seen = []
      return selectors.map((selector, index) => {
        const matches = document.querySelectorAll(selector)
        if (matches.length !== 1) return null
        const el = matches[0]
        if (seen.some(other => other.contains(el) || el.contains(other))) return null
        seen.push(el)
        const compare = value => value === tokens[index] ? 'pass' : value ? 'different' : 'lost'
        if (el.matches('.monaco-editor[data-uri]')) {
          const model = window.monaco?.editor.getModels().find(m => m.uri.toString() === el.dataset.uri)
          if (!model) return null
          if (writing) return { monaco: el.dataset.uri }
          return compare(model.getValue())
        }
        const editable = !el.matches('input,textarea') && el.isContentEditable && el.hasAttribute('contenteditable')
        if (!editable && !el.matches('textarea,input:not([type]),input[type=text],input[type=search]')) return null
        if (writing && !editable && (el.matches(':disabled') || el.readOnly ||
            (el.maxLength >= 0 && el.maxLength < tokens[index].length))) return null
        if (writing) return el
        const value = editable ? el.innerText.replaceAll('\u00a0', ' ') : el.value
        return compare(value)
      })
    }, selectors, tokens, writing)
  }
  try {
    await driver.get(url)
    await enterDocument()
    const inputs = await driver.wait(async () => {
      const fields = await snapshot(true)
      return fields.every(Boolean) && fields
    }, restoreMs)
    for (const index of inputs.keys()) {
      const input = index ? (await snapshot(true))[index] : inputs[index]
      if (!input) throw new Error('Draft field changed')
      if (input.monaco) {
        await driver.executeScript(function (uri, token) {
          window.monaco.editor.getModels().find(m => m.uri.toString() === uri).setValue(token)
        }, input.monaco, tokens[index])
        continue
      }
      await input.clear()
      await input.sendKeys(tokens[index])
    }
    await driver.wait(async () => (await snapshot(false)).every(status => status === 'pass'), restoreMs)
    populated = true
    await delay(settleMs)
    const after = frameSelector ? [await driver.executeScript(saveControls)] : []
    await driver.switchTo().defaultContent()
    after.unshift(await driver.executeScript(saveControls))
    if (name === 'reopen') {
      const original = await driver.getWindowHandle()
      await driver.switchTo().newWindow('tab')
      const fresh = await driver.getWindowHandle()
      await driver.switchTo().window(original)
      await driver.close()
      await driver.switchTo().window(fresh)
      await driver.get(url)
    } else {
      const root = await driver.findElement(By.css('html'))
      await driver.navigate().refresh()
      await driver.wait(until.stalenessOf(root), restoreMs)
    }
    await enterDocument()
    const deadline = Date.now() + restoreMs
    while (true) {
      const statuses = await snapshot(false)
      if (statuses.every(status => status === 'pass') || Date.now() >= deadline) {
        const result = { fields: statuses.map((status, i) => status === 'different'
          ? { field: i + 1, status: 'lost', differentText: true }
          : { field: i + 1, status: status ?? 'unverified' }) }
        if (statuses.every(Boolean) && statuses.some(status => status !== 'pass')) recordSaveClue(result, before, after)
        return result
      }
      await delay(50)
    }
  } catch (error) {
    if (process.env.DRAFTCRASH_SAFARI === '1') console.warn(name, populated ? 'restore' : 'setup', error.name)
    return { status: populated ? 'unverified' : 'setup-error' }
  }
}
