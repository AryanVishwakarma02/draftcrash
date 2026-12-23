export function buildReport(results, browser = process.env.DRAFTCRASH_BROWSER ?? 'chromium') {
  const totals = { pass: 0, lost: 0, partial: 0, unverified: 0, 'setup-error': 0 }
  for (const result of results) totals[result.status]++
  return {
    schemaVersion: 1,
    browser,
    scenarioCount: results.length,
    fullyRecovered: totals.pass,
    totals,
    scenarios: results,
  }
}

const escape = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])

const labels = { pass: 'Recovered', lost: 'Lost', partial: 'Partial', unverified: 'Unverified', 'setup-error': 'Setup error' }

export function saveFinding({ evidence, status, fields }) {
  if (!evidence) return ''
  if (!evidence.rejected) return 'No matching save request. Check the endpoint and autosave delay.'
  const summary = 'HTTP 503 returned for ' + evidence.rejected + ' save request(s).'
  if (evidence.savedVisible && (status === 'lost' || fields?.some(field => field.status === 'lost'))) {
    return summary + ' The editor showed “Saved” before reload, but draft text was lost. Check the response status before confirming a save.'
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
    return `<tr><th scope="row">${escape(name)}</th>${cells.join('')}</tr>`
  })
  return `<section aria-labelledby="timing"><h2 id="timing">Recovery by delay</h2>
<p>Each column shows the configured wait after editing. Each cell represents one trial.</p>
<div class="table"><table aria-labelledby="timing"><thead><tr><th scope="col">Interruption</th>
${delays.map(ms => `<th scope="col">${ms} ms</th>`).join('')}</tr></thead>
<tbody>${rows.join('')}</tbody></table></div></section>`
}

export function renderReport(report) {
  const timing = timingTable(report.scenarios)
  const cards = Object.entries(report.totals).map(([status, count]) =>
    `<article><span>${escape(labels[status])}</span><strong>${escape(count)}</strong></article>`).join('')
  const rows = report.scenarios.map(result => `<tr data-status="${escape(result.status)}">
    <th scope="row">${escape(result.name)}${result.settleMs === undefined ? '' : ' · ' + escape(result.settleMs) + ' ms'}${result.evidence ? '<p class="finding">' + escape(saveFinding(result)) + '</p>' : ''}</th>
    <td><span class="badge ${escape(result.status)}">${escape(labels[result.status])}</span></td>
    <td>${result.fields?.map(field => 'Field ' + escape(field.field) + ': ' + escape(labels[field.status]) +
      (field.previousVersion ? ' (older version restored)' : '')).join('<br>') ?? 'No field evidence'}</td>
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
${report.repo ? `<p>${escape(report.repo)} · ${escape(report.version ?? report.sha?.slice(0, 10) ?? 'unknown revision')}${report.settleMs === undefined ? "" : " · " + escape(report.settleMs) + " ms before interruption"}</p>` : ''}
<p>Each scenario used synthetic draft text. Partial and unverified outcomes require further investigation.</p></header>
<section class="grid" aria-label="Scenario outcome counts">${cards}</section>
${timing}
<div class="toolbar"><h2>Scenario evidence</h2><label>Filter outcomes <select id="filter"><option value="all">All outcomes</option>${Object.entries(labels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label></div>
<div class="table"><table><thead><tr><th scope="col">Interruption</th><th scope="col">Outcome</th><th scope="col">Field recovery</th></tr></thead><tbody>${rows}</tbody></table></div>
<footer><p>Recovery reflects the configured browser and observation window. Field numbers follow selector order. The report excludes entered values and target URLs.</p></footer>
</main><script>document.getElementById('filter').addEventListener('change', event => {
  document.querySelectorAll('tr[data-status]').forEach(row => row.hidden = event.target.value !== 'all' && row.dataset.status !== event.target.value)
})</script></body></html>`
}
