import { saveControls, recordSaveClue } from './controls.js'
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

function readField(page, field) {
  const root = field.locate(page)
  // Sample without waiting for missing selectors. The recovery loop owns the deadline.
  return root.evaluateAll((elements, kind) => {
    if (elements.length !== 1) return null
    const [element] = elements
    if (kind === 'code') return (element.CodeMirror ?? element.env?.editor)?.getValue() ?? null
    if (kind === 'monaco') {
      if (element.dataset.uri && window.monaco?.editor?.getModels) {
        const model = window.monaco.editor.getModels().find(m => m.uri.toString() === element.dataset.uri)
        return model?.getValue() ?? null
      }
      // shortcut: only rendered lines are available when the app hides the model API.
      const lines = element.querySelectorAll('.view-lines')
      return lines.length === 1 ? lines[0].innerText.replaceAll('\u00a0', ' ') : null
    }
    if (kind === 'editor') return element.isContentEditable && element.hasAttribute('contenteditable')
      ? element.innerText.replaceAll('\u00a0', ' ') : null
    if (element instanceof HTMLTextAreaElement ||
        (element instanceof HTMLInputElement && ['text', 'search'].includes(element.type))) return element.value
    return null
  }, field.kind)
}

async function linkRestoresDraft(page, updated, fields, restoreMs, showEditor) {
  try {
    await page.goto('about:blank')
    requireSuccessfulNavigation(await page.goto(updated))
    await showEditor?.(page)
    return (await checkFields(page, fields, restoreMs)).status === 'pass'
  } catch {
    // An inconclusive link check must preserve the original trial.
    return false
  }
}

function fieldKind(element, length) {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if (element.matches(':disabled') || element.readOnly || (element.maxLength >= 0 && element.maxLength < length)) return null
    if (element instanceof HTMLTextAreaElement || ['text', 'search'].includes(element.type)) return 'input'
    return null
  }
  if (element.matches('.monaco-editor') && element.querySelector('textarea.inputarea, .native-edit-context')) return 'monaco'
  if (element.matches('.ace_editor') && element.env?.editor) return 'code'
  if (element.matches('.CodeMirror') && element.CodeMirror) return 'code'
  if (element.isContentEditable && element.hasAttribute('contenteditable')) return 'editor'
}

async function writeDraft(page, fields) {
  for (const field of fields) {
    const locator = field.locate(page)
    // Editing a sibling can replace this field with a login prompt.
    if (await locator.evaluate(fieldKind, field.token.length) !== field.kind) throw new Error('Draft field changed')
    if (field.kind === 'monaco') {
      const input = locator.locator('textarea.inputarea, .native-edit-context')
      // WebKit can leave the existing Monaco text unselected with Control+A.
      if (process.platform === 'darwin') await input.press('Meta+a')
      else {
        await input.press('Control+Home')
        await input.press('Control+Shift+End')
      }
      await page.keyboard.insertText(field.token)
    } else if (field.kind === 'code') {
      await locator.evaluate(element => {
        const editor = element.CodeMirror ?? element.env.editor
        editor.focus()
        if (!element.contains(document.activeElement)) throw new Error('Editor did not receive focus')
      })
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(field.token)
    } else if (field.kind === 'editor') {
      // Editors such as ZenPen persist on keyup.
      await locator.fill('')
      await locator.pressSequentially(field.token)
    } else {
      await locator.fill(field.token)
    }
  }
  for (const field of fields) {
    if (field.kind === 'monaco') {
      await expect.poll(() => readField(page, field), { timeout: 1500 }).toBe(field.token)
    } else if (await readField(page, field) !== field.token) {
      throw new Error('Synthetic input did not match the expected value')
    }
  }
}

const draftToken = () => 'DraftCrash test ' + randomUUID()

function nextEdit(fields) {
  for (const field of fields) {
    field.previous = field.token
    field.token = draftToken()
  }
}

async function sharedTabs(page, context, url, fields, settleMs, restoreMs, showEditor, simultaneous, saveDraft) {
  const newer = await context.newPage()
  requireSuccessfulNavigation(await newer.goto(url))
  await showEditor?.(newer)
  // Verify the tabs share the same draft before testing overwrite behavior.
  for (const tab of [newer, page]) {
    if ((await checkFields(tab, fields, restoreMs)).status !== 'pass') return null
  }
  nextEdit(fields)
  if (simultaneous) {
    await Promise.all([writeDraft(page, [fields[0]]), writeDraft(newer, [fields[1]])])
    if (saveDraft) await Promise.all([saveDraft(page, 'simultaneousEdits'), saveDraft(newer, 'simultaneousEdits')])
    await newer.waitForTimeout(settleMs)
  } else {
    await writeDraft(newer, fields)
    await saveDraft?.(newer, 'staleTab')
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
      nextEdit(fields)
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

async function checkFields(page, fields, restoreMs) {
  const deadline = Date.now() + restoreMs
  while (true) {
    const fieldResults = await Promise.all(fields.map(async (field, index) => {
      const restored = await readField(page, field).catch(() => null)
      if (field.previous && restored === field.previous) {
        return { field: index + 1, status: 'lost', previousVersion: true }
      }
      if (restored && restored !== field.token) return { field: index + 1, status: 'lost', differentText: true }
      return { field: index + 1, status: restored === null ? 'unverified' : restored === field.token ? 'pass' : 'lost' }
    }))
    const status = fieldStatus(fieldResults)
    const remaining = deadline - Date.now()
    if (status === 'pass' || remaining <= 0) return { status, fields: fieldResults }
    await page.waitForTimeout(Math.min(50, remaining))
  }
}

function fieldStatus(fields) {
  if (fields.some(result => result.status === 'unverified')) return 'unverified'
  if (fields.every(result => result.status === 'lost')) return 'lost'
  if (fields.some(result => result.status === 'lost')) return 'partial'
  return 'pass'
}

export async function audit({
  url, selector, selectors, frameSelector, settleMs: timing = 500, restoreMs = 1500,
  openDraft, showEditor, saveDraft, signInAgain, browser: engine = process.env.DRAFTCRASH_BROWSER ?? 'chromium',
  expectedRecovery = {}, savePath, savedSelector, checks = engine === 'safari' ? ['reload'] : Object.keys(scenarios), launchOptions = {},
}) {
  if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('An HTTP(S) URL is required')
  if (frameSelector !== undefined && (typeof frameSelector !== 'string' || !frameSelector.trim())) {
    throw new Error('frameSelector must identify an iframe')
  }
  if (selector !== undefined && selectors !== undefined) throw new Error('Use selector or selectors, not both')
  if (selectors === undefined) selectors = [selector]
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
      checks.some(name => typeof name !== 'string' || (!['saveFailure', 'sessionExpired', 'staleTab', 'simultaneousEdits', 'rapidEdits'].includes(name) && !Object.hasOwn(scenarios, name)))) {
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
  if (signInAgain !== undefined && (typeof signInAgain !== 'function' || !checks.includes('sessionExpired'))) {
    throw new Error('signInAgain requires a callback and sessionExpired')
  }
  if (saveDraft !== undefined && (typeof saveDraft !== 'function' || engine === 'safari' ||
      checks.some(name => !['reload', 'sessionExpired', 'saveFailure', 'staleTab', 'simultaneousEdits'].includes(name)))) {
    throw new Error('saveDraft requires a Playwright callback and reload, save interruption or tab checks')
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
      const interrupt = failure || name === 'rapidEdits' ? scenarios.reload : scenarios[name]
      const evidence = failure ? { rejected: 0 } : null
      const profile = name === 'restart' ? await mkdtemp(join(tmpdir(), 'draftcrash-profile-')) : null
      let context
      async function openProfile() {
        context = await engines[engine].launchPersistentContext(profile, launchOptions)
        return context
      }
      const fields = selectors.map(selector => ({
        locate: page => (frameSelector ? page.frameLocator(frameSelector) : page).locator(selector),
        token: draftToken(),
      }))
      let populated = false
      try {
        context = profile ? await openProfile() : await browser.newContext()
        let page = context.pages()[0] ?? await context.newPage()
        requireSuccessfulNavigation(openDraft ? await openDraft(page, url) : await page.goto(url))
        await showEditor?.(page)
        for (const field of fields) {
          const locator = field.locate(page)
          const kind = await locator.evaluate(fieldKind, field.token.length)
          if (!kind) throw new Error('Unsupported draft field')
          field.kind = kind
        }
        if (fields.length > 1) {
          const targets = fields.map(field => field.locate(page)).reduce((all, locator) => all.or(locator))
          const separate = await targets.evaluateAll((elements, count) => {
            return elements.length === count && elements.every(el => !elements.some(other => other !== el && el.contains(other)))
          }, fields.length)
          if (!separate) throw new Error('Expected separate editor elements')
        }
        const original = page.url()
        const linkSetting = name === 'reopen' && await page.evaluate(() =>
          [...document.querySelectorAll('input[type=checkbox]:checked')].some(box =>
            [...box.labels].some(label => /^(?:update|sync) (?:the )?(?:url|link) when (?:the )?(?:input|text|draft|document|content)(?: or \w+)? changes[.]?$/i.test(label.textContent.trim()))))
        const controls = async () => {
          const states = [await page.evaluate(saveControls)]
          if (frameSelector) states.push(await page.frameLocator(frameSelector).locator('html').evaluate(saveControls))
          return states
        }
        const before = await controls()
        const savedVisible = () => page.locator(savedSelector).filter({ visible: true }).evaluateAll(elements =>
          elements.some(element => element.checkVisibility?.({ opacityProperty: true }) !== false))
        const savedBefore = failure && savedSelector && await savedVisible()
        const stopIntercepting = failure && await interceptSaves(page, savePath, evidence, name === 'sessionExpired')
        await writeDraft(page, fields)
        if (name === 'rapidEdits') {
          const firstEdit = await controls()
          for (const [i, state] of firstEdit.entries()) {
            if (state.saved) before[i].saved = true
          }
          nextEdit(fields)
          await writeDraft(page, fields)
        }
        populated = true
        await saveDraft?.(page, name)
        await page.waitForTimeout(settleMs)
        if (failure) {
          await stopIntercepting()
          if (!evidence.rejected) {
            results.push({ ...trial, status: 'unverified', evidence })
            continue
          }
          if (savedSelector) {
            evidence.savedVisible = await savedVisible()
            if (savedBefore && evidence.savedVisible) evidence.alreadyVisible = true
          }
        }
        const after = await controls()
        const updated = page.url()
        if (name === 'staleTab' || name === 'simultaneousEdits') {
          page = await sharedTabs(page, context, url, fields, settleMs, restoreMs, showEditor, name === 'simultaneousEdits', saveDraft)
          if (!page) {
            results.push({ ...trial, status: 'unverified', sharedDraft: false })
            continue
          }
        }
        const retryLogin = name === 'sessionExpired' && signInAgain
        let result
        try {
          if (interrupt) page = (await interrupt(page, context, url, fields, settleMs, openProfile)) ?? page
          await showEditor?.(page)
          result = { ...trial, ...await checkFields(page, fields, restoreMs) }
        } catch (error) {
          if (!retryLogin) throw error
          result = { ...trial, status: 'unverified',
            fields: fields.map((_, i) => ({ field: i + 1, status: 'unverified' })) }
        }
        if (retryLogin && result.status !== 'pass') {
          evidence.afterSignIn = { status: 'unverified' }
          try {
            requireSuccessfulNavigation(await signInAgain(page, url))
            await showEditor?.(page)
            evidence.afterSignIn = await checkFields(page, fields, restoreMs)
          } catch {
            // Preserve the verified reload outcome if sign-in or navigation fails.
          }
        }
        if (linkSetting && ['lost', 'partial'].includes(result.status) && updated !== original &&
            new URL(updated).hash && updated.split('#')[0] === original.split('#')[0] &&
            new URL(updated).origin === new URL(url).origin &&
            await linkRestoresDraft(page, updated, fields, restoreMs, showEditor)) {
          result.updatedLinkRestored = true
        }
        if (['lost', 'partial'].includes(result.status) && !['staleTab', 'simultaneousEdits', 'offlineEdit'].includes(name)) {
          recordSaveClue(result, before, after)
          if (saveDraft && result.saveClue !== 'newConfirmation') delete result.saveClue
        }
        if (failure) result.evidence = evidence
        results.push(result)
      } catch {
        results.push({ ...trial, status: populated ? 'unverified' : 'setup-error', ...(failure && { evidence }) })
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
