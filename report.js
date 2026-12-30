export function validateRules(expectedRecovery, checks) {
  if (!expectedRecovery || typeof expectedRecovery !== 'object' || Array.isArray(expectedRecovery) ||
      Object.entries(expectedRecovery).some(([name, value]) => typeof value !== 'boolean' || !checks.includes(name))) {
    throw new Error('expectedRecovery must map selected check names to true or false')
  }
}

export function buildReport(results, browser = process.env.DRAFTCRASH_BROWSER ?? 'chromium', expectedRecovery = {}) {
  validateRules(expectedRecovery, results.map(row => row.name))
  const totals = { pass: 0, lost: 0, partial: 0, unverified: 0, 'setup-error': 0 }
  for (const result of results) totals[result.status]++
  return {
    schemaVersion: 1,
    browser,
    scenarioCount: results.length,
    fullyRecovered: totals.pass,
    totals,
    scenarios: results.map(row => ({
      ...row, explanation: explain(row, Object.hasOwn(expectedRecovery, row.name) ? expectedRecovery[row.name] : undefined, results),
    })),
  }
}

const escape = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])

function explain(row, expected, results = []) {
  if (row.status === 'setup-error') return 'DraftCrash could not verify the starting draft. Check the editor setup.'
  if (row.sharedDraft === false) return 'DraftCrash could not verify the same starting draft in both tabs. It stopped before making competing edits. Check that both tabs open the same saved draft.'
  const newConfirmation = row.saveClue === 'newConfirmation' ||
    (row.evidence?.savedVisible && !row.evidence.alreadyVisible && row.status !== 'pass')
  if (row.evidence?.afterSignIn?.status === 'pass') {
    if (row.status === 'unverified') return 'The first reload could not be checked. Every edit was present after sign-in.'
    const warning = expected === true || newConfirmation ? 'Possible bug. ' : ''
    return warning + 'The first reload missed some or all edits. Every edit was present after sign-in. The counts describe the first reload.'
  }
  if (row.status === 'unverified') return 'DraftCrash could not confirm what came back. Try this check again.'
  if (expected === false && row.fields?.some(field => field.previousVersion)) {
    return 'An older version returned even though you expected the draft to clear. Check whether earlier edits should also be removed.'
  }
  if (row.name === 'rapidEdits' && row.fields?.some(field => field.previousVersion)) {
    return 'Possible bug. The first edit came back instead of the second. Check whether a slow save overwrote the latest change.'
  }
  if (row.name === 'staleTab' && row.fields?.some(field => field.previousVersion)) return 'Possible bug. After the older tab closed, an earlier version replaced the latest edit.'
  if (newConfirmation) {
    return 'Possible bug. A save confirmation appeared after editing, but some or all of the latest text was missing.'
  }
  if (expected === false && row.fields?.some(field => field.differentText)) {
    return 'A field contained different text even though you expected it to clear. Check whether the editor supplies a default value.'
  }
  if (row.name === 'simultaneousEdits' && row.fields?.some(field => field.previousVersion)) {
    return (expected === true ? 'Possible bug. ' : '') + 'Two tabs edited different fields. An earlier value returned. Check how the app combines changes.'
  }
  if (row.name === 'offlineEdit' && row.fields?.some(field => field.previousVersion)) {
    const detail = 'An earlier online version came back without the offline change.'
    return expected === true ? 'Possible bug. ' + detail : detail
  }
  if (row.updatedLinkRestored && expected === undefined) {
    return 'Link recovery verified. The updated link brought back every field. The original link missed some or all edits. Keep the updated link private.'
  }
  if (expected === undefined && !row.evidence && !row.saveClue && ['partial', 'lost'].includes(row.status)) {
    const later = results
      .filter(other => other.name === row.name && other.settleMs > row.settleMs && other.status === 'pass')
      .sort((a, b) => a.settleMs - b.settleMs)[0]
    if (later) {
      const missing = row.status === 'partial' ? 'Some fields were missing.' : 'The edit was missing.'
      return missing + ' All fields came back after waiting ' + later.settleMs + ' ms in another test. The app may need time to save.'
    }
  }
  if (row.status === 'partial') {
    if (expected === true) return 'Possible bug. You expected every field to return, but some were missing.'
    if (expected === false) return 'Some fields came back even though you expected the draft to clear.'
    return 'Some fields came back and others did not. Check the saving rules for each field.'
  }
  if (row.status === 'pass') return expected === false
    ? 'The text came back even though you expected it to clear. Check the app’s clearing behavior.'
    : 'The latest test text came back in every field.'
  if (expected === true) return 'Possible bug. You expected the app to keep the text, but the latest edit was missing.'
  if (expected === false) return 'Expected behavior under your rule. You said the app should clear this draft.'
  if (row.evidence?.rejected) {
    const reason = row.name === 'sessionExpired' ? 'HTTP 401 (session expired)' : 'HTTP 503 (save unavailable)'
    return 'DraftCrash simulated ' + reason + ' on a save request. The latest edit was missing after reload. Check whether the app offers a local backup.'
  }
  if (row.saveClue === 'saveRequested') return 'The app changed from “Saved” to “Save draft” when you typed. The earlier message covered the previous version. The new edit may still need saving.'
  if (row.saveClue === 'draftButton') return 'The editor offered a Save draft button. This check left it untouched. The app may require a manual save.'
  if (row.saveClue === 'confirmationButtons') return 'The editor offered Done and Cancel. DraftCrash left before choosing either. The app may require confirmation to keep this edit.'
  if (row.saveClue === 'checkpoint') return 'The editor offered Save and Create Checkpoint. DraftCrash left before using it. Automatic recovery is uncertain.'
  return 'The latest text was missing. Does the app promise to keep edits through this interruption?'
}

const actions = {
  reload: 'Refresh the page',
  reopen: 'Close the tab and open the original link',
  restart: 'Restart the browser and reopen the editor',
  offlineEdit: 'Edit offline, reconnect and refresh',
  offlineReload: 'Refresh offline, reconnect and refresh again',
  rapidEdits: 'Edit twice and refresh',
  simultaneousEdits: 'Edit different fields in two tabs',
  staleTab: 'Leave an older tab after saving in another tab',
  saveFailure: 'Save fails while editing',
  sessionExpired: 'Session expires while saving',
}

export function validateChecks(checks, browser, fieldCount) {
  if (!Array.isArray(checks) || !checks.length || new Set(checks).size !== checks.length ||
      checks.some(name => typeof name !== 'string' || !Object.hasOwn(actions, name))) {
    throw new Error('checks must contain unique supported scenario names')
  }
  if (checks.includes('simultaneousEdits') && fieldCount !== 2) {
    throw new Error('simultaneousEdits requires exactly two fields')
  }
  if (browser === 'safari' && checks.some(name => !['reload', 'reopen'].includes(name))) {
    throw new Error('Native Safari supports reload and reopen')
  }
}

const action = name => escape(Object.hasOwn(actions, name) ? actions[name] : name)

const labels = { pass: 'Recovered', lost: 'Lost', partial: 'Partial', unverified: 'Unverified', 'setup-error': 'Setup error' }

export function saveFinding({ name, evidence, status, fields }) {
  if (!evidence) return ''
  if (!evidence.rejected && status === 'setup-error') return 'The starting draft could not be verified. Check the editor setup before testing saves.'
  if (!evidence.rejected) return 'No matching save request. Check the endpoint and autosave delay.'
  let summary = (name === 'sessionExpired' ? 'HTTP 401' : 'HTTP 503') + ' returned for ' + evidence.rejected + ' save request(s).'
  if (evidence.afterSignIn) {
    const outcome = {
      pass: 'All the latest edits came back after signing in again.',
      partial: 'Only some of the latest edits came back after signing in again.',
      lost: 'None of the latest edits were present after signing in again.',
      unverified: 'DraftCrash could not verify recovery after sign-in.',
    }
    summary += ' ' + outcome[evidence.afterSignIn.status]
  }
  if (evidence.alreadyVisible) return summary + ' The save indicator was already visible before typing. It may refer to an earlier edit.'
  if (evidence.savedVisible && (status === 'lost' || fields?.some(field => field.status === 'lost'))) {
    return summary + ' The editor showed “Saved” before reload, but the first check found missing text. Check the response status before confirming a save.'
  }
  if (evidence.savedVisible) return summary + ' The saved indicator was visible before reload.'
  if (evidence.savedVisible === false) return summary + ' The saved indicator was absent before reload.'
  return summary
}

function timingTable(results) {
  const delays = [...new Set(results.map(row => row.settleMs))].sort((a, b) => a - b)
  if (delays.length < 2 || !delays.every(Number.isFinite)) return ''
  const names = [...new Set(results.map(row => row.name))]
  const rows = names.map(name => {
    const cells = delays.map(delay => {
      const trial = results.find(row => row.name === name && row.settleMs === delay)
      if (!trial) return '<td>Untested</td>'
      return `<td><span class="badge ${escape(trial.status)}">${escape(labels[trial.status])}</span></td>`
    })
    return `<tr><th scope="row">${action(name)}</th>${cells.join('')}</tr>`
  })
  return `<section aria-labelledby="timing"><h2 id="timing">Recovery by delay</h2>
<p>Each column shows the configured wait after editing. Each cell represents one trial.</p>
<div class="table"><table aria-labelledby="timing"><thead><tr><th scope="col">Interruption</th>
${delays.map(ms => `<th scope="col">${ms} ms</th>`).join('')}</tr></thead>
<tbody>${rows.join('')}</tbody></table></div></section>`
}

export function renderReport(report) {
  const timing = timingTable(report.scenarios)
  const details = []
  if (report.repo) details.push(report.repo, report.version ?? report.sha?.slice(0, 10) ?? 'unknown revision')
  if (report.settleMs !== undefined) details.push(report.settleMs + ' ms before interruption')
  if (report.restoreMs !== undefined) details.push(report.restoreMs + ' ms recovery window')
  const cards = Object.entries(report.totals).map(([status, count]) =>
    `<article><span>${escape(labels[status])}</span><strong>${escape(count)}</strong></article>`).join('')
  const rows = report.scenarios.map(result => `<tr data-status="${escape(result.status)}">
    <th scope="row">${action(result.name)}${result.settleMs === undefined ? '' : ' · ' + escape(result.settleMs) + ' ms'}${result.evidence ? '<p class="finding">' + escape(saveFinding(result)) + '</p>' : ''}</th>
    <td><span class="badge ${escape(result.status)}">${escape(labels[result.status])}</span><p>${escape(result.explanation ?? explain(result))}</p></td>
    <td>${result.fields?.map(field => 'Field ' + escape(field.field) + ': ' + escape(labels[field.status]) +
      (field.previousVersion ? ' (older version restored)' : field.differentText ? ' (different text present)' : '') +
      (result.evidence?.afterSignIn?.fields ? ' after reload, ' +
        escape(labels[result.evidence.afterSignIn.fields[field.field - 1]?.status]) + ' after sign-in' : '')).join('<br>') ?? 'No field evidence'}</td>
  </tr>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DraftCrash recovery report</title>
<style>
:root{color-scheme:dark;--bg:#10141b;--panel:#1a202a;--border:#343f50;--text:#eef2f6;--muted:#a9b7ca;font:16px system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text)}main{max-width:1050px;margin:auto;padding:48px 24px}
header{border-bottom:1px solid var(--border);padding-bottom:28px;margin-bottom:28px}h1{font-size:clamp(2rem,5vw,3.5rem);letter-spacing:-.045em;margin:8px 0}p{color:var(--muted);line-height:1.6}small{color:#76d8ba;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px;margin:24px 0}article{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:18px}article span{display:block;color:var(--muted)}article strong{font-size:2rem;display:block;margin-top:5px}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:30px 0 12px}h2{margin:0;font-size:1.2rem}select{font:inherit;padding:9px;background:var(--panel);color:var(--text);border:1px solid var(--border);border-radius:6px}
.table{overflow:auto;border:1px solid var(--border);border-radius:12px}table{border-collapse:collapse;width:100%;text-align:left;min-width:500px}th,td{padding:14px 18px;border-bottom:1px solid var(--border);vertical-align:top}thead{background:var(--panel);color:var(--muted)}tbody tr:last-child>*{border-bottom:0}
.finding{max-width:44ch;font-size:.9rem;font-weight:400;margin:6px 0 0;overflow-wrap:anywhere}
.badge{display:inline-block;padding:4px 8px;border-radius:5px;background:#414b58;color:#fff;white-space:nowrap}.pass{color:#b4f5df;background:#164536}.lost{color:#ffd5d4;background:#622d32}.partial{color:#ffe5b0;background:#624a24}
:focus-visible{outline:3px solid #76d8ba;outline-offset:3px}footer{margin-top:30px;font-size:.85rem}
</style></head><body><main>
<header><small>DraftCrash / Recovery audit · ${escape(report.browser)}</small><h1>${escape(report.fullyRecovered)} of ${escape(report.scenarioCount)} ${timing ? "trials" : "scenarios"} recovered</h1>
${details.length ? `<p>${details.map(escape).join(' · ')}</p>` : ''}
<p>DraftCrash typed test text and checked for it after each interruption. <strong>Recovered</strong> means the same text came back. <strong>Lost</strong> means it was missing or different when checked. The app may still have a copy elsewhere.</p>
<p><strong>Is it a bug?</strong> A loss is a possible bug if the app promised to keep that edit. An app may deliberately clear unsaved work. DraftCrash looks for saving clues and checks whether an updated link brings the text back. Your own rules take priority over guesses.</p></header>
<section class="grid" aria-label="Scenario outcome counts">${cards}</section>
${timing}
<div class="toolbar"><h2>Scenario evidence</h2><label>Filter outcomes <select id="filter"><option value="all">All outcomes</option>${Object.entries(labels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label></div>
<div class="table"><table><thead><tr><th scope="col">Interruption</th><th scope="col">Outcome</th><th scope="col">Field recovery</th></tr></thead><tbody>${rows}</tbody></table></div>
<footer><p>Recovery reflects the configured browser and observation window. Field numbers follow selector order. The report excludes entered values and target URLs.</p></footer>
</main><script>document.getElementById('filter').addEventListener('change', event => {
  document.querySelectorAll('tr[data-status]').forEach(row => row.hidden = event.target.value !== 'all' && row.dataset.status !== event.target.value)
})</script></body></html>`
}
