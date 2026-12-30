import { audit } from '../index.js'
import { buildReport, renderReport } from '../report.js'
import { mkdir, writeFile } from 'node:fs/promises'

const browser = process.env.DRAFTCRASH_BROWSER ?? 'chromium'
const safari = browser === 'safari'

async function signIn(page, url) {
  const target = new URL(url)
  target.searchParams.delete('token')
  await page.goto(target.href)
  const login = new URL(page.url())
  if (target.hostname !== '127.0.0.1' || login.origin !== target.origin) throw new Error('Unexpected sign-in origin')
  let submit
  if (login.pathname === '/wp-login.php' && target.port === '38126') {
    await page.fill('#user_login', 'admin')
    await page.fill('#user_pass', process.env.WP_PLAYGROUND_PASSWORD)
    submit = () => page.click('#wp-submit')
  } else if (login.pathname === '/login' && ['38122', '38125'].includes(target.port)) {
    await page.fill('input[name=password]', process.env.JUPYTER_TOKEN)
    submit = () => page.press('input[name=password]', 'Enter')
  } else {
    throw new Error('Expected a local login prompt')
  }
  const [response] = await Promise.all([
    page.waitForNavigation({ url: u => u.origin === target.origin && u.pathname === target.pathname }),
    submit(),
  ])
  return response
}

export async function benchmark(app, { checks, settleMs, restoreMs }) {
  const recheck = process.argv.includes('--sign-in')
  if (recheck) {
    if (app.repo === 'WordPress/WordPress' && !process.env.WP_PLAYGROUND_PASSWORD) {
      throw new Error('Use a disposable WordPress Playground with auto-login off and set WP_PLAYGROUND_PASSWORD')
    }
    if (!checks.includes('sessionExpired')) throw new Error('Use --sign-in with --saves')
    checks = ['reload', 'sessionExpired']
  }
  const rapid = process.argv.includes('--rapid')
  if (rapid && (app.saveDraft || process.argv.includes('--tabs'))) throw new Error('Run --rapid separately')
  if (rapid) checks = ['rapidEdits']
  await mkdir('reports', { recursive: true })
  const results = await audit({
    ...app, browser, checks, settleMs, restoreMs,
    signInAgain: recheck ? async (page, url) => {
      await page.context().clearCookies()
      return signIn(page, url)
    } : undefined,
    saveDraft: app.saveDraft && (async (page, check) => {
      const [response] = await Promise.all([
        page.waitForResponse(response =>
          new URL(response.url()).pathname === app.savePath &&
          ['POST', 'PUT', 'PATCH'].includes(response.request().method()), { timeout: 12000 }),
        app.saveDraft(page),
      ])
      console.log(app.name, response.request().method(), response.status())
      const expected = check === 'sessionExpired' ? 401 : check === 'saveFailure' ? 503 : undefined
      if (expected ? response.status() !== expected : !response.ok()) throw new Error('Unexpected save response')
    }),
    launchOptions: process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
    openDraft: safari ? undefined : async (page, url) => {
      if (app.saveDraft) {
        page.context().on('dialog', dialog => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
      }
      const origin = new URL(url).origin
      await page.context().route('**/*', route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      if (origin === 'http://127.0.0.1:38126' && process.env.WP_PLAYGROUND_PASSWORD) {
        return signIn(page, url)
      }
      return page.goto(url)
    },
  })
  console.log(browser, app.name, results.map(row => row.name + '@' + (row.settleMs ?? settleMs) + '=' + row.status).join(' '))
  if (results.some(row => ['setup-error', 'unverified'].includes(row.status) ||
      row.evidence?.afterSignIn?.status === 'unverified')) process.exitCode = 1
  if (recheck) {
    for (const row of results) {
      if (row.evidence?.afterSignIn) console.log(app.name, 'after sign-in', row.evidence.afterSignIn.status)
    }
  }
  const report = { ...buildReport(results, browser), repo: app.repo, version: app.version, restoreMs }
  if (!Array.isArray(settleMs)) report.settleMs = settleMs
  const prefix = 'reports/' + browser + '-' + app.name + (recheck ? '-sign-in' : rapid ? '-rapid' : '')
  await writeFile(prefix + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(prefix + '.html', renderReport(report))
}
