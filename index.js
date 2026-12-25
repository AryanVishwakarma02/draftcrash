import { validateRules } from './report.js'
import { chromium, firefox, webkit } from 'playwright'
import { expect } from 'playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

function requireSuccessfulNavigation(response) {
  if (!response?.ok()) throw new Error('Document navigation did not return a successful HTTP status')
}

async function readField(locator, field, options) {
  if (field.monaco) {
    // shortcut: only the visible single-line probe, use a model API for longer documents.
    return (await locator.locator('.view-lines').innerText(options)).replaceAll('\u00a0', ' ')
  }
  if (field.codeEditor) {
    return locator.evaluate(element => (element.CodeMirror ?? element.env?.editor)?.getValue() ?? null, undefined, options)
  }
  if (field.editableRegion) return (await locator.innerText(options)).replaceAll('\u00a0', ' ')
  return locator.inputValue(options)
}

async function linkRestoresDraft(page, updated, fields, restoreMs) {
  try {
    await page.goto('about:blank')
    requireSuccessfulNavigation(await page.goto(updated))
    await Promise.all(fields.map(field => expectDraft(field.locate(page), field, restoreMs)))
    return true
  } catch {
    // An inconclusive link check must preserve the original trial.
    return false
  }
}

async function writeDraft(page, fields) {
  for (const field of fields) {
    const locator = field.locate(page)
    if (field.monaco) {
      const input = locator.locator('textarea.inputarea, .native-edit-context')
      // WebKit can leave the existing Monaco text unselected with Control+A.
      if (process.platform === 'darwin') await input.press('Meta+a')
      else {
        await input.press('Control+Home')
        await input.press('Control+Shift+End')
      }
      await page.keyboard.insertText(field.token)
    } else if (field.codeEditor) {
      await locator.evaluate(element => {
        const editor = element.CodeMirror ?? element.env.editor
        editor.focus()
        if (!element.contains(document.activeElement)) throw new Error('Editor did not receive focus')
      })
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(field.token)
    } else if (field.editableRegion) {
      // Editors such as ZenPen persist on keyup.
      await locator.fill('')
      await locator.pressSequentially(field.token)
    } else {
      await locator.fill(field.token)
    }
  }
  for (const field of fields) {
    if (field.monaco) {
      await expectDraft(field.locate(page), field, 1500)
    } else if (await readField(field.locate(page), field) !== field.token) {
      throw new Error('Synthetic input did not match the expected value')
    }
  }
}

async function expectDraft(locator, field, timeout) {
  if (field.monaco || field.codeEditor) {
    await expect.poll(() => readField(locator, field, { timeout }), { timeout }).toBe(field.token)
  } else if (field.editableRegion) {
    await expect(locator).toHaveText(field.token, { useInnerText: true, timeout })
  } else {
    await expect(locator).toHaveValue(field.token, { timeout })
  }
}

async function sharedTabs(page, context, url, fields, settleMs, restoreMs, showEditor, simultaneous) {
  const newer = await context.newPage()
  requireSuccessfulNavigation(await newer.goto(url))
  await showEditor?.(newer)
  // Verify the tabs share the same draft before testing overwrite behavior.
  await Promise.all(fields.map(field => expectDraft(field.locate(newer), field, restoreMs)))
  for (const field of fields) {
    field.previous = field.token
    field.token = 'DraftCrash newer edit ' + randomUUID()
  }
  if (simultaneous) {
    await Promise.all([writeDraft(page, [fields[0]]), writeDraft(newer, [fields[1]])])
    await newer.waitForTimeout(settleMs)
  } else {
    await writeDraft(newer, fields)
    await newer.waitForTimeout(settleMs)
    await page.goto('about:blank')
    await page.close()
  }
  // Reloading the newer tab could save its text again and mask an overwrite.
  const reader = await context.newPage()
  requireSuccessfulNavigation(await reader.goto(url))
  return reader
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
        field.previous = field.token
        field.token = 'DraftCrash offline edit ' + randomUUID()
      }
      await writeDraft(page, fields)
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

function saveControls() {
  const labels = new Set()
  for (const element of document.querySelectorAll('button, [role="button"], jp-button, output, [role="status"], [aria-live="polite"]')) {
    if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible') continue
    const label = element.getAttribute('aria-label') || element.innerText || ''
    labels.add(label.trim().toLowerCase())
  }
  return {
    saved: labels.has('saved') || labels.has('all changes saved') || labels.has('draft saved'),
    saveDraft: labels.has('save draft'),
    confirm: labels.has('done') && labels.has('cancel'),
    checkpoint: [...labels].some(label => label.startsWith('save and create checkpoint')),
  }
}

async function interceptSaves(page, path, evidence, expired) {
  const origin = new URL(page.url()).origin
  const matches = url => url.origin === origin && url.pathname === path
  await page.route(matches, async route => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType()) ||
        !['POST', 'PUT', 'PATCH'].includes(request.method())) {
      return route.fallback()
    }
    await route.fulfill(expired
      ? { status: 401, json: { error: 'Session expired' } }
      : { status: 503, json: { error: 'Autosave unavailable' } })
    evidence.rejected++
  })
  return () => page.unroute(matches)
}

function fieldStatus(fields) {
  if (fields.some(result => result.status === 'unverified')) return 'unverified'
  if (fields.every(result => result.status === 'lost')) return 'lost'
  if (fields.some(result => result.status === 'lost')) return 'partial'
  return 'pass'
}

export async function audit({
  url, selector, selectors = [selector], frameSelector, settleMs: timing = 500, restoreMs = 1500,
  openDraft, showEditor, browser: engine = process.env.DRAFTCRASH_BROWSER ?? 'chromium',
  expectedRecovery = {}, savePath, savedSelector, checks = engine === 'safari' ? ['reload'] : Object.keys(scenarios), launchOptions = {},
}) {
  if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('An HTTP(S) URL is required')
  if (frameSelector !== undefined && (typeof frameSelector !== 'string' || !frameSelector.trim())) {
    throw new Error('frameSelector must identify an iframe')
  }
  if (!Array.isArray(selectors) || !selectors.length || selectors.length > 20 ||
      new Set(selectors).size !== selectors.length ||
      selectors.some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error('One to twenty unique draft field selectors are required')
  }
  const delays = Array.isArray(timing) ? timing : [timing]
  if (!delays.length || delays.length > 10 || new Set(delays).size !== delays.length ||
      delays.some(ms => !Number.isFinite(ms) || ms < 0 || ms > 30000)) {
    throw new Error('Invalid settleMs. Use 1 to 10 distinct delays between 0 and 30000 ms.')
  }
  if (!Number.isFinite(restoreMs) || restoreMs < 1 || restoreMs > 30000) throw new Error('Invalid restoreMs')
  if (!Array.isArray(checks) || !checks.length || new Set(checks).size !== checks.length ||
      checks.some(name => typeof name !== 'string' || (!['saveFailure', 'sessionExpired', 'staleTab', 'simultaneousEdits'].includes(name) && !Object.hasOwn(scenarios, name)))) {
    throw new Error('checks must contain unique supported scenario names')
  }
  if (checks.includes('simultaneousEdits') && selectors.length !== 2) {
    throw new Error('simultaneousEdits requires exactly two fields')
  }
  validateRules(expectedRecovery, checks)
  if (checks.includes('saveFailure') || checks.includes('sessionExpired')) {
    if (typeof savePath !== 'string' || !savePath.startsWith('/') || savePath.startsWith('//') ||
        new URL(savePath, url).pathname !== savePath) {
      throw new Error('Save interruption requires an exact savePath such as /api/draft')
    }
    if (savedSelector !== undefined && (typeof savedSelector !== 'string' || !savedSelector.trim())) {
      throw new Error('savedSelector must identify the visible saved state')
    }
  }
  if (showEditor !== undefined && typeof showEditor !== 'function') throw new Error('showEditor must be a function')
  if (openDraft !== undefined && typeof openDraft !== 'function') throw new Error('openDraft must be a function')
  const runs = delays.flatMap(settleMs => checks.map(name => ({ name, settleMs })))
  if (engine === 'safari') {
    if (openDraft || checks.some(name => !['reload', 'reopen'].includes(name)) || Object.keys(launchOptions).length) {
      throw new Error('Native Safari supports reload and reopen without openDraft or launchOptions')
    }
    if (process.platform !== 'darwin') throw new Error('Native Safari requires macOS. Use webkit for engine testing.')
    const { safariTrials } = await import('./safari.js')
    const results = await safariTrials({ url, selectors, frameSelector, restoreMs, showEditor }, runs)
    return results.map((result, i) => {
      const { name, settleMs } = runs[i]
      if (result.fields) result.status = fieldStatus(result.fields)
      if (Array.isArray(timing)) result.settleMs = settleMs
      return { name, ...result }
    })
  }
  const engines = { chromium, firefox, webkit }
  if (typeof engine !== 'string' || !Object.hasOwn(engines, engine)) throw new Error('Unsupported browser')
  if (engine !== 'chromium' && launchOptions.channel) throw new Error('Browser channels require Chromium')
  const browser = checks.some(name => name !== 'restart') ? await engines[engine].launch(launchOptions) : null
  try {
    const results = []
    for (const { name, settleMs } of runs) {
      const trial = Array.isArray(timing) ? { name, settleMs } : { name }
      const failure = name === 'saveFailure' || name === 'sessionExpired'
      const interrupt = failure ? scenarios.reload : scenarios[name]
      const evidence = failure ? { rejected: 0 } : null
      const profile = name === 'restart' ? await mkdtemp(join(tmpdir(), 'draftcrash-profile-')) : null
      let context
      async function openProfile() {
        context = await engines[engine].launchPersistentContext(profile, launchOptions)
        return context
      }
      const fields = selectors.map(selector => ({
        locate: page => (frameSelector ? page.frameLocator(frameSelector) : page).locator(selector),
        token: 'DraftCrash test ' + randomUUID(),
      }))
      let populated = false
      try {
        context = profile ? await openProfile() : await browser.newContext()
        let page = context.pages()[0] ?? await context.newPage()
        requireSuccessfulNavigation(openDraft ? await openDraft(page, url) : await page.goto(url))
        await showEditor?.(page)
        for (const field of fields) {
          const locator = field.locate(page)
          const kind = await locator.evaluate(element => {
            if (element instanceof HTMLInputElement) return ['text', 'search'].includes(element.type) ? 'input' : null
            if (element instanceof HTMLTextAreaElement) return 'input'
            if (element.matches('.monaco-editor') && element.querySelector('textarea.inputarea, .native-edit-context')) return 'monaco'
            if (element.matches('.ace_editor') && element.env?.editor) return 'code'
            if (element.matches('.CodeMirror') && element.CodeMirror) return 'code'
            if (element.isContentEditable && element.hasAttribute('contenteditable')) return 'editor'
          })
          if (!kind) throw new Error('Unsupported draft field')
          field.monaco = kind === 'monaco'
          field.codeEditor = kind === 'code'
          field.editableRegion = kind === 'editor'
        }
        const original = page.url()
        const linkSetting = name === 'reopen' && await page.evaluate(() =>
          [...document.querySelectorAll('input[type=checkbox]:checked')].some(box =>
            [...box.labels].some(label => /^(?:update|sync) (?:the )?(?:url|link) when (?:the )?(?:input|text|draft|document|content)(?: or \w+)? changes[.]?$/i.test(label.textContent.trim()))))
        const before = await page.evaluate(saveControls)
        const savedBefore = failure && savedSelector && await page.locator(savedSelector).isVisible()
        const stopIntercepting = failure && await interceptSaves(page, savePath, evidence, name === 'sessionExpired')
        await writeDraft(page, fields)
        populated = true
        await page.waitForTimeout(settleMs)
        if (failure) {
          await stopIntercepting()
          if (!evidence.rejected) {
            results.push({ ...trial, status: 'unverified', evidence })
            continue
          }
          if (savedSelector) {
            evidence.savedVisible = await page.locator(savedSelector).isVisible()
            if (savedBefore && evidence.savedVisible) evidence.alreadyVisible = true
          }
        }
        const after = await page.evaluate(saveControls)
        const updated = page.url()
        if (name === 'staleTab' || name === 'simultaneousEdits') {
          page = await sharedTabs(page, context, url, fields, settleMs, restoreMs, showEditor, name === 'simultaneousEdits')
        } else {
          page = (await interrupt(page, context, url, fields, settleMs, openProfile)) ?? page
        }
        await showEditor?.(page)
        const fieldResults = await Promise.all(fields.map(async (field, index) => {
          const locator = field.locate(page)
          try {
            await expectDraft(locator, field, restoreMs)
            return { field: index + 1, status: 'pass' }
          } catch {
            const restored = await readField(locator, field, { timeout: 500 }).catch(() => null)
            if (field.previous && restored === field.previous) {
              return { field: index + 1, status: 'lost', previousVersion: true }
            }
            return { field: index + 1, status: restored === null ? 'unverified' : restored === field.token ? 'pass' : 'lost' }
          }
        }))
        const result = { ...trial, status: fieldStatus(fieldResults), fields: fieldResults }
        if (linkSetting && result.status === 'lost' && updated !== original &&
            new URL(updated).hash && updated.split('#')[0] === original.split('#')[0] &&
            new URL(updated).origin === new URL(url).origin &&
            await linkRestoresDraft(page, updated, fields, restoreMs)) {
          result.updatedLinkRestored = true
        }
        if (['lost', 'partial'].includes(result.status) && !['staleTab', 'simultaneousEdits'].includes(name)) {
          if (name !== 'offlineEdit' && !before.saved && after.saved) result.saveClue = 'newConfirmation'
          else if (before.saved && after.saveDraft && !after.saved) result.saveClue = 'saveRequested'
          else if (after.confirm) result.saveClue = 'confirmationButtons'
          else if (after.checkpoint) result.saveClue = 'checkpoint'
        }
        if (failure) result.evidence = evidence
        results.push(result)
      } catch {
        results.push({ ...trial, status: populated ? 'unverified' : 'setup-error' })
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
