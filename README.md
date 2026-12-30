# DraftCrash

Find out whether your web app preserves drafts when a user is interrupted.

DraftCrash fills selected fields with synthetic text, interrupts the session, and compares the restored value with the original. It never clicks Submit. Use a local or authorized test environment with synthetic data. Supported fields include text and search inputs, text areas and explicit `contenteditable` regions. DraftCrash checks the visible text of editable regions. Formatting and embedded media are outside this check. Password inputs are rejected.

For Ace or classic CodeMirror, select the editor root (`.ace_editor` or `.CodeMirror`). DraftCrash focuses the editor, replaces its contents with keyboard input and checks the full document through the editor API. Avoid selecting the hidden keyboard buffer. For fields inside one iframe, add `"frameSelector": "iframe.some-editor"` alongside `"selector": "textarea"`. This scopes all draft fields to that frame. Automatic saving clues include the selected frame. An explicit `savedSelector` still targets the main page.

## Quick start

Requires Node.js 22+.

```sh
npm ci
npx playwright install chromium
npm run demo
npm test
```

The demo runs six browser fixtures covering full recovery, total loss, partial recovery, online-only autosave, stale tabs and a misleading save confirmation. Open reports/demo-healthy.html or reports/demo-partial.html to inspect the resulting evidence.

## Audit your app

Create draftcrash.json:

```json
{
  "url": "http://localhost:3000/editor",
  "selector": "#draft",
  "settleMs": 500
}
```

For a multi-field audit, replace `"selector": "#draft"` with `"selectors": ["#draft", "#notes"]`. Select separate editors. Selecting the same element twice or an editor inside another selected editor stops the check before typing. Fields are reported by their 1-based index, and mixed recovery is marked partial. Optionally set "checks" to an array such as ["reload", "reopen"] to run only selected scenarios. Run npm run audit. The CLI saves a versioned JSON report in reports/draftcrash.json, with scenario outcomes and per-field evidence. Open reports/draftcrash.html for a filterable visual report that works offline. The command exits 1 if any scenario fails or cannot be verified and 2 for configuration or execution errors.

### Compare against a baseline in CI

Keep a reviewed copy of a CLI report outside the reports folder as `baseline.json`. After another audit, run `npm run compare -- baseline.json` or provide a second JSON path for the current report. Run comparison even if the audit returned 1. Stop on audit errors (exit 2) to avoid comparing an old report.

The comparison exits 1 for newly missing fields, 0 for stable or improved recovery and 2 for incomplete or incompatible results. It matches browser engine, recovery window, check, delay and field number, even when trials are reordered. Save interruption trials must show at least one rejected request. Keep the same target and selector order yourself. Reports omit those details for privacy. Older reports without timing metadata need a fresh run.

### Does a missing draft count as a bug?

Playwright and native Safari check visible English buttons and status messages on the main page and in the selected frame before and after editing. A new “Saved” message followed by missing text suggests a possible bug. A message already present before typing may describe an older version. DraftCrash also flags a stale tab that brings back an older draft. Controls such as “Save draft”, “Done” or “Save and create checkpoint” are clues about manual saving. Their presence alone cannot establish intent. The report stores categories, excluding the raw labels. The offline edit and stale-tab checks use a second edit, so the first edit’s save message cannot confirm the final edit.

DraftCrash compares each loss with longer waits for the same action. When a later trial recovers, the report points out a possible save delay.

On Playwright, the reopen check looks for a checked English option such as “Update the URL when the input changes”. If the original link loses one or more fields and only the URL fragment changed, DraftCrash tries the updated link on the same origin in the same browser context. When all test values return, it records `updatedLinkRestored: true` and explains which link restored the edit. The original trial keeps its lost or partial outcome. Reports omit both links and the text. A successful retry gives a clue about the design. It cannot establish every saving promise the app makes.

Add `"expectedRecovery": { "reload": true, "reopen": false }` to the audit JSON if your app promises to keep edits on refresh and clear them on reopening. Use only checks included in the run. Each rule applies to all delays for that check. Omit a rule when the design is unknown. The report explains the result alongside your expectation. A newly visible Saved indicator followed by missing text flags a possible bug even if clearing was expected. Recovery counts and CLI exit codes still measure how much text returned.

## Choose a browser

Run `npx playwright install firefox webkit` and set `"browser": "firefox"` or `"browser": "webkit"` in your JSON file. Chromium is the default. The CLI, demo, benchmarks and tests also accept the `DRAFTCRASH_BROWSER` environment variable. Set `BROWSER_CHANNEL=msedge` to run the CLI with installed Edge. Explicit JSON `browser` and `launchOptions` settings take precedence over their environment defaults. Clear `BROWSER_CHANNEL` when switching away from Chromium. Reports record the selected engine.

Firefox can restore form values itself on reload. The demo disables this on its text areas to isolate app storage. Real audits leave the page settings intact, so a pass measures what the user gets back regardless of which layer restored it.

### Native Safari on macOS

[Playwright WebKit](https://playwright.dev/docs/browsers#webkit) and Apple Safari are separate targets. For Safari, install the optional client with `npm install --no-save selenium-webdriver@4.35.0`, [enable SafariDriver](https://www.selenium.dev/documentation/webdriver/browsers/safari/) with `safaridriver --enable` and set `"browser": "safari"` before running `npm run audit`.

Native Safari defaults to reload. Set `"checks": ["reload", "reopen"]` for both reload and fresh-tab recovery. Timing sweeps, multiple fields, partial recovery and a single iframe are supported. Use ordinary CSS selectors for text/search inputs, textareas or explicit contenteditable regions. Safari also supports a Monaco root with a data-uri attribute and a matching model exposed by window.monaco. It writes the model directly and reads it back. The JavaScript showEditor callback receives a Selenium driver in this mode. Playwright-only selectors, openDraft and launch options are unsupported. HTTP error detection depends on Safari exposing the navigation response status.

## Compare autosave timing

Set `"settleMs": [500, 700, 900, 1200]` in the audit configuration to repeat every selected check at four delays. The HTML report compares all delays side by side. Filter the evidence below it to inspect individual failures. JSON includes `settleMs` on each trial when you supply an array. A single number keeps the original report format.

Each check starts with a fresh browser context. You can specify up to ten distinct delays from 0 to 30,000 ms. The CLI exits with code 1 if any trial loses data or cannot be verified. The delays control how long DraftCrash waits after editing. Browser and operating system overhead can add time before the interruption takes effect.

## Current checks

| Check | What the browser does |
| --- | --- |
| `reload` | Refreshes the current tab. |
| `reopen` | Closes the tab and opens the same URL in a new tab. |
| `restart` | Closes the browser cleanly, launches a new process with the same temporary profile and reopens the editor. |
| `offlineEdit` | Changes the draft offline, reconnects and reloads. Flags fields that reverted to the last online version. |
| `offlineReload` | Attempts an offline reload and checks recovery after reconnecting. |

The restart check removes its temporary profile after each run. It tests a normal browser shutdown. Abrupt process termination and power loss are outside this check.

Set "restoreMs" (default 1500 ms) to allow time for asynchronous restoration after an interruption. Loss describes the value observed within that recovery window. Results distinguish verified recovery, observed loss, setup errors and unverified recovery, including failed document navigation. The audit runs each scenario in an isolated browser context and does not record entered values.

## Can leaving an older tab overwrite the latest edit?

Set `"checks": ["reload", "staleTab"]` to compare ordinary recovery with an older tab leaving the editor. Allow enough time in `settleMs` for each save. DraftCrash confirms that a second tab sees the first draft, writes a new version there, then navigates the first tab away. A fresh third tab reads the saved text so the second tab cannot accidentally save again during verification.

If the original text returns, the report marks that field as lost with `previousVersion: true`. A blank or different value counts as loss without that flag. When a field contains other nonempty text, `differentText: true` distinguishes it from a blank field without recording the text. When the two tabs cannot establish a shared draft, the result is unverified. See `reports/demo-stale-tab.html` after running the demo.

### Concurrent edits

Select exactly two fields and include `simultaneousEdits` in `checks`. After verifying both tabs share the initial draft, DraftCrash edits a different field in each tab concurrently. A third tab checks both edits while the writers remain open. An earlier value can indicate that one tab saved a whole form over the other tab’s change. This tests two tabs in one browser session.

## Does “Saved” mean the draft is safe?

Run `npm run demo` and open `reports/demo-false-saved.html`. The same editor recovers after a normal reload. When its save fails, it still displays “Saved” and loses the edit.

To test your own editor, put the following in `draftcrash.json` and run `npm run audit`. Adjust the endpoint, selectors and timing for your test app.

```json
{
  "url": "http://localhost:3000/editor",
  "selector": "#draft",
  "checks": ["reload", "saveFailure"],
  "savePath": "/api/draft",
  "savedSelector": "#state:text-is(\"Saved\")",
  "settleMs": 1500
}
```

The optional `saveFailure` check intercepts same-origin fetch and XHR writes (POST, PUT or PATCH) to the exact path, ignoring query strings. It returns HTTP 503 during editing. Use a dedicated draft endpoint in a disposable test environment. Other requests, including retries after the observation window, can reach the server.

Use `sessionExpired` in place of `saveFailure` to simulate HTTP 401 on the same writes. This checks whether a local draft survives an expired login response. By default, cookies stay intact. A redirect that hides the editor can leave recovery unverified.

To check a missing edit again, pass an async `signInAgain(page, url)` callback to the Playwright JavaScript API with `sessionExpired`. The callback should sign back in, open the same document and return its successful navigation response. DraftCrash calls it after a rejected save if the reload check returns lost, partial or unverified fields. This includes a login prompt replacing the editor or a rejected page reload that prevents opening it. It then runs `showEditor` and looks for the same field values without typing or saving again. The original outcome and counts describe the first reload. The second observation is stored in `evidence.afterSignIn`. A failed callback leaves the second observation unverified.

For manual saving, pass an async `saveDraft(page, check)` callback to the Playwright JavaScript API. Use `checks: ['reload', 'sessionExpired']` with the same editor and `savePath` to compare a working save with a rejected one. Trigger the save and wait for its response inside the callback. Handle an expected rejection so the reload can proceed. The callback also supports `saveFailure`, `staleTab` and `simultaneousEdits`. It runs once for the initial draft and again for each tab that writes a newer edit. The two competing saves run concurrently. Use disposable data because the control and tab checks write to the app.

After the second tab loads, DraftCrash checks both editors. If either tab cannot verify every starting field, the tab checks return `unverified` with `sharedDraft: false` and stop before competing edits.

Choose a `settleMs` longer than your autosave debounce. If zero requests match, the result is unverified. The optional `savedSelector` should match only the successful state. DraftCrash samples its visibility immediately before reloading. A recovered local copy can pass even when the server rejected the save. JSON evidence contains the rejection count and, when configured, indicator visibility.

## Open-source editor results

### Two quick edits in 11 apps

Append `--rapid` to the local Playwright benchmark commands after starting the fixtures below. This runs only `rapidEdits` and writes separate `-rapid.json` and `-rapid.html` files. For example, use `npm run test:upstream -- --large --rapid` or `node demo/workflows.js --rapid`.

On Windows with Edge, the second edit returned in 9 of 18 trials. None of the other nine restored the first test value. The 74 accompanying interruption checks recovered 39 edits. Timing varied between runs, especially near autosave deadlines.

| App | Latest edit recovered | Wait after second edit |
| --- | --- | --- |
| Notepad | 2/4 | Recovered at 900 and 1,200 ms. Missing at 500 and 700 ms. |
| Swagger Editor | 1/2 | Recovered at 1,200 ms. Missing at 0 ms. |
| ZenPen | 2/2 | 100 and 500 ms |
| CyberChef | 2/2 | 0 and 1,500 ms |
| TiddlyWiki | 1/1 | 1,200 ms |
| VS Code | 1/1 | 2,500 ms |
| Node-RED | 0/2 | 0 and 1,500 ms |
| WordPress and Jupyter Notebook | 0/2 | 1,500 ms each |
| JupyterLab | 0/1 | 2,500 ms |
| Markdown Editor | 0/1 | 1,200 ms |

WordPress offered Save draft after the title changed. Node-RED still offered Done and Cancel. Jupyter Notebook offered a checkpoint. These controls indicate ways to save manually. The trials interrupted editing before using them.

### What the automatic explanations found

An Edge run on Windows covered 74 interruptions across 11 local apps, including four stale-tab checks. The runner recovered 38 edits. It flagged no possible bugs among the 36 losses. No recovery rules were supplied.

| App | Recovered | Evidence from this run |
| --- | --- | --- |
| Node-RED | 0/6 | Done and Cancel were visible. The test left the dialog before choosing either. |
| WordPress | 0/2 | Saved changed to Save draft after typing. The previous confirmation did not cover the new title. |
| Jupyter Notebook | 0/2 | Save and create checkpoint was available. |
| CyberChef | 2/6 | The updated link restored the input in a follow-up check. The original link opened blank. |
| Notepad and Swagger Editor | 17/32 | All five interruption types recovered with a longer wait. |
| Markdown Editor and JupyterLab | 0/7 | The automatic checks could not determine the saving policy. |
| ZenPen, TiddlyWiki and VS Code | 19/19 | All tested edits returned. |

Separate manual-save checks restored WordPress, Jupyter Notebook and JupyterLab edits. These controls are excluded from the counts. The app benchmarks below use different delays and scenarios. A loss by itself gives no verdict on the app’s design.

DraftCrash ran five interruptions against unmodified local copies of two browser editors. Each row uses a fresh browser context per scenario and a 1,500 ms recovery window. These results came from headless Microsoft Edge on Windows.

| Editor and revision | Wait after edit | Reload | New tab | Restart | Offline edit | Offline reload |
| --- | ---: | --- | --- | --- | --- | --- |
| [Notepad](https://github.com/LevelUpInc/notepad/tree/4d7c122b7d9a37010d64e4fce7aeba4aaae693eb) | 500 ms | Lost | Lost | Lost | Lost | Lost |
| Notepad, same revision | 700 ms | Lost | Lost | Lost | Pass | Lost |
| Notepad, same revision | 900 ms | Pass | Pass | Pass | Pass | Pass |
| Notepad, same revision | 1,200 ms | Pass | Pass | Pass | Pass | Pass |
| [ZenPen](https://github.com/tholman/zenpen/tree/b39f57bbf505890bc6371700a1c532c58d1a59c0) | 100 ms | Pass | Pass | Pass | Pass | Pass |
| ZenPen, same revision | 500 ms | Pass | Pass | Pass | Pass | Pass |

[Notepad schedules its local write 800 ms after input](https://github.com/LevelUpInc/notepad/blob/4d7c122b7d9a37010d64e4fce7aeba4aaae693eb/script.js#L54-L65). At 700 ms the offline edit recovered in one run and failed in another. All five checks recovered at 900 ms in both runs. Each cell represents one trial. The test measures text recovery after an interruption proceeds. It does not evaluate whether a user would heed the app’s unsaved-changes warning.

[ZenPen saves on key release](https://github.com/tholman/zenpen/blob/b39f57bbf505890bc6371700a1c532c58d1a59c0/js/editor.js#L37-L44). DraftCrash types into both the title and article, then checks each field independently.

### Reproduce the comparison

After the quick start, run these commands from the repository root. Clone each app once.

```sh
git clone https://github.com/LevelUpInc/notepad.git reports/upstream/notepad
git clone https://github.com/tholman/zenpen.git reports/upstream/zenpen
npm run test:upstream
```

The runner serves pinned Git objects on loopback with external scripts and connections blocked. Open `reports/notepad-timing.html` and `reports/zenpen-timing.html` for the comparisons. The runner also writes individual reports for each delay and matching JSON files. Set `BROWSER_CHANNEL=msedge` to use installed Edge instead of bundled Chromium. The command measures recovery, so observed loss is a valid result. A setup error or unverified scenario causes a nonzero exit.

### Larger applications

The following runs used headless Edge on Windows with fresh profiles or contexts, local assets and external connections blocked. Each count covers reload, reopen, browser restart, offline editing and offline reload once each. The stale-tab check ran separately at 1,200 ms.

| Application | Immediate recovery | Recovery after 1,200 ms | Stale tab |
| --- | --- | --- | --- |
| [Swagger Editor 4.14.8](https://www.npmjs.com/package/swagger-editor-dist/v/4.14.8) | 0/5 | 5/5 | Pass |
| [TiddlyWiki 5.4.1](https://www.npmjs.com/package/tiddlywiki/v/5.4.1) with browser storage | — | 5/5 | Pass |
| [Markdown Editor 58aa8bf](https://github.com/jbt/markdown-editor/tree/58aa8bfe18c5a30af2c6fb08221b00b841688dd9) | — | 0/5 | — |

- Swagger Editor showed the new text in Ace before it reached local storage. A separate check with a small OpenAPI document found the new text absent at the 600 ms sample and present at 800 ms. It survived reload then. Timing varies by machine.
- The [test wiki](demo/wiki) opens an existing draft and uses TiddlyWiki’s browser-storage plugin with a draft-only save filter. The test targets the visible iframe. This result applies to that configuration.
- Markdown Editor [saves explicitly with Ctrl+S](https://github.com/jbt/markdown-editor/blob/58aa8bfe18c5a30af2c6fb08221b00b841688dd9/index.js#L239-L283). A separate Ctrl+S check recovered the document on reload. The table measures unsaved edits. The stale-tab check requires a shared saved draft, so it was skipped here.

Install the two pinned distributions outside the project dependencies and clone Markdown Editor once. Run from the repository root after the quick start.

```sh
npm install --prefix reports/apps --ignore-scripts swagger-editor-dist@4.14.8 tiddlywiki@5.4.1
git clone https://github.com/jbt/markdown-editor.git reports/upstream/markdown-editor
npm run test:upstream -- --large
```

Open `reports/swagger-editor-timing.html`, `reports/TiddlyWiki5-timing.html` and `reports/markdown-editor-timing.html`. The separate manual-save and OpenAPI storage checks are outside the automated suite.

### IDE recovery

The [IDE benchmark](demo/ide.js) wrote a synthetic line, waited 2,500 ms and reloaded or closed and reopened the tab. Each cell covers one run of each interruption on Windows. The recovery window was 10 seconds.

| Local app | Edge (Chromium) | Firefox | WebKit |
| --- | --- | --- | --- |
| [VS Code Web](https://github.com/microsoft/vscode/tree/5333c1dd678257d8b3d71cbd683e0923ad2d3d0d) 1.151.1, untitled file | 2/2 | 2/2 | 2/2 |
| [JupyterLab 4.5.2](https://github.com/jupyterlab/jupyterlab/tree/v4.5.2), unsaved text file | 0/2 | 0/2 | 0/2 |

The benchmark accepts the browser's leave-page prompt. A separate WebKit check with Ctrl+S confirmed JupyterLab wrote the file and recovered it after reload. These results measure short interruptions. They do not establish a general autosave failure.

To reproduce, start VS Code in one terminal from the repository root.

```sh
npm install --prefix reports/code --ignore-scripts @vscode/test-web@0.0.81
cd reports/code
node node_modules/@vscode/test-web --browser none --quality stable --commit 5333c1dd678257d8b3d71cbd683e0923ad2d3d0d --host 127.0.0.1 --port 38121
```

In a second terminal, create an empty directory containing only a disposable `draft.txt`. Run the following from that directory with uv installed. Keep the generated login token private.

```sh
uv tool run --python 3.12 --from jupyterlab==4.5.2 jupyter-lab --no-browser --ip=127.0.0.1 --port=38122 --ServerApp.port_retries=0 --ServerApp.terminals_enabled=False
```

In a third terminal at the DraftCrash root set `JUPYTER_TOKEN` to the token from the local server and `DRAFTCRASH_BROWSER` to the desired Playwright engine. Run `node demo/ide.js`. Reports use the browser and app names. Stop both servers with Ctrl+C when finished.

The JavaScript-only `openDraft(page, url)` callback runs once per trial and must return the initial navigation response. VS Code uses it to create an untitled document. Reopening skips the callback to avoid creating another document. Select a single visible `.monaco-editor` root. When the root has a `data-uri` and the page exposes `window.monaco.editor.getModels()`, Playwright checks the full matching document. A missing match leaves recovery unverified. Otherwise the check covers only rendered lines and can miss offscreen text.

### CyberChef and Node-RED

[The workflow benchmark](demo/workflows.js) tests reload, reopening the original URL and offline editing at 0 and 1,500 ms. It uses isolated browser contexts and a 3,500 ms recovery window. For Node-RED, DraftCrash edits the name and body of a comment without clicking Done or Deploy. The JavaScript callback `showEditor(page)` reveals the same node on each visit, including recovery. Keep it free of writes so it cannot recreate a missing draft.

For native Safari, run the **Safari app benchmarks** workflow in GitHub Actions. It checks reload and reopening at both delays on macOS with a 10-second recovery window. Download the safari-results artifact for JSON and HTML reports. A setup error or unverified trial fails the job. Loss is a measured result.

On Windows, each of Edge, Firefox and WebKit ran six checks per application. At 1,500 ms, CyberChef recovered reloads and offline edits in all three browsers. Reopening the original URL lost the input in all six trials across both delays. A separate Edge check confirmed that opening the updated URL in a fresh context restored the draft from its fragment. **Treat the updated URL as private.** Immediate reload results varied across runs.

Node-RED restored neither field in the 18 trials. These were unconfirmed edits to the comment dialog. The benchmark never deployed the flow.

Use two local servers and synthetic data only. Extract the [CyberChef 11.7.0 release](https://github.com/gchq/CyberChef/releases/tag/v11.7.0) into `reports/chef` with `CyberChef_v11.7.0.html` at its root. From the repository root, start the first server.

```sh
python -m http.server 38123 --bind 127.0.0.1 --directory reports/chef
```

In a second terminal, use a fresh Node-RED directory. Copy the supplied settings and flow once. These PowerShell commands bind the editor to loopback and keep flows stopped.

```powershell
npm install --prefix reports/red --ignore-scripts node-red@4.1.3
Copy-Item demo/node-red reports/red/data -Recurse
Set-Location reports/red
node node_modules/node-red/red.js --userDir data --settings data/settings.js --safe
```

From the repository root in a third terminal, run `node demo/workflows.js` with `DRAFTCRASH_BROWSER` set to `chromium`, `firefox` or `webkit`. Each run writes HTML and JSON files under `reports` with the engine and app name. Stop both servers with Ctrl+C when finished.

### WordPress and Jupyter Notebook

[The publishing benchmark](demo/publishing.js) checks an existing WordPress 6.8.3 draft title inside the block editor iframe and one Markdown cell in Jupyter Notebook 7.5.2. It waits 1,500 ms before reload or reopening the original URL and allows 4 seconds for recovery. It never clicks Save or Publish. Both apps may autosave, so use only disposable local data.

1. Start an isolated WordPress Playground on loopback port 38126 with automatic login. Create a scratch draft using the default block editor and set `WP_DRAFT_ID` to its numeric post ID. Keep this instance inaccessible from the network.
2. In a fresh directory, create `draft.ipynb` containing exactly one rendered Markdown cell with placeholder text. Run `uv tool run --python 3.12 --from notebook==7.5.2 jupyter-notebook --no-browser --ip=127.0.0.1 --port=38125 --ServerApp.port_retries=0 --ServerApp.terminals_enabled=False`. Set `JUPYTER_TOKEN` in the benchmark terminal to the temporary server token. The runner dismisses kernel selection without executing a cell.
3. Run `node demo/publishing.js` from the DraftCrash root with `DRAFTCRASH_BROWSER` set to `chromium`, `firefox` or `webkit`. Shut down both services afterward. Only the app and version appear in the reports, never the token or draft URL.

On Windows, neither app restored the new text after either interruption on Edge, Firefox or WebKit. These 12 checks cover unsaved edits during the first 1.5 seconds. They do not measure recovery after explicit saves or longer autosave intervals.


### Rejected saves and two-tab edits

Use **disposable local copies**. The save checks overwrite files and draft posts. Follow the server and browser setup above with Playwright. Each runner writes HTML and JSON under `reports` with a `-saves` or `-concurrent` suffix.

- Run `node demo/ide.js --saves` with the JupyterLab token and a scratch `draft.txt`. This mode only opens JupyterLab.
- Run `node demo/publishing.js --saves` with the Notebook token and WordPress draft ID. Create `tabs.ipynb` with exactly two rendered Markdown cells and give the WordPress draft a title and one nonempty paragraph. The benchmark saves the draft through the editor. It requires the WordPress REST path `/wp-json/wp/v2/posts/<id>`.
- Run `npm run test:upstream -- --tabs` for ZenPen’s heading and body. Run `node demo/workflows.js --tabs` for the Node-RED comment name and body in safe mode. The latter leaves the dialog open without deploying flows. An unverified check sets exit code 1.

On Edge for Windows, WordPress 6.8.3, Notebook 7.5.2 and JupyterLab 4.5.2 all returned HTTP 200 on normal saves and restored the text on refresh. When DraftCrash responded with HTTP 401 to the same save, the new text was missing after refresh in each app. The benchmark simulated a rejected write while keeping the browser signed in. It did not check a later retry or recovery after signing in again.

The two-tab check waits for a shared starting draft, edits a different field per tab and reads both from a fresh tab. These results describe the observed save order and can vary on repeat runs.

| Editor | What the reader saw |
| --- | --- |
| Jupyter Notebook | One Markdown cell reverted to its earlier text despite two HTTP 200 responses. |
| WordPress | The title and paragraph sometimes both survived. In another run one field reverted. Both saves returned HTTP 200 in the instrumented trials. |
| ZenPen | One earlier field returned at both 100 and 500 ms. The affected field varied across runs. |
| Node-RED | The second tab could not verify the initial comment. The check ended before competing edits. |

### Recovery after signing back in

Run `node demo/ide.js --saves --sign-in` with the disposable JupyterLab instance or `node demo/publishing.js --saves --sign-in` with Notebook and WordPress. Follow the rejected-save setup above. For WordPress, disable automatic login, use the local Playground admin account, and set `WP_PLAYGROUND_PASSWORD` to its temporary password. Each Jupyter command needs the corresponding server's `JUPYTER_TOKEN`.

On Edge for Windows, each normal save returned HTTP 200 and survived refresh. After the simulated HTTP 401, DraftCrash checked the edit on reload, cleared the isolated browser context's cookies, opened the protected editor without a token in its URL, and signed in through the login form. The WordPress title and paragraph, both Notebook cells and the JupyterLab text were still missing after sign-in. This measures automatic recovery after a rejected save. The test never resubmits the missing edit. Reports end in `-saves-sign-in`.

### Repeated two-tab results

Run `node demo/publishing.js --tabs` with the same two-field scratch documents to run only competing saves. To repeat the checks, rerun this command, `npm run test:upstream -- --tabs` and `node demo/workflows.js --tabs`. Copy the `-concurrent` reports between runs to keep each observation.

Five Edge runs per app and delay produced the following results. The two tabs used the same account or browser storage.

| App | Wait | Both edits survived | Earlier value returned | Could not verify shared draft |
| --- | ---: | ---: | ---: | ---: |
| WordPress | 1,500 ms | 1 | 4 | 0 |
| Jupyter Notebook | 1,500 ms | 0 | 5 | 0 |
| ZenPen | 100 ms | 0 | 5 | 0 |
| ZenPen | 500 ms | 0 | 5 | 0 |
| Node-RED | 1,500 ms | 0 | 0 | 5 |

The WordPress paragraph and the second Notebook cell reverted in every partial result. ZenPen restored an older heading nine times and an older body once. Node-RED stopped before the competing writes because the first tab's unconfirmed comment was missing in the second tab. These counts describe this run and can vary with timing.

### Retest the Notepad fix

Run `npm run test:upstream -- --fixed` after cloning Notepad as above. The runner applies [the patch](demo/notepad-autosave.patch) to a temporary copy of the pinned script and saves separate results in `reports/notepad-fixed-timing.html` and `reports/notepad-fixed-tabs.html`. The unmodified test run also writes `reports/notepad-tabs.html` and `reports/zenpen-tabs.html`.

With the same four delays and five interruptions, the patched copy recovered **20 of 20** drafts. The unmodified copy recovered **11 of 20** in the comparison run and **10 of 20** in an earlier run. The separate stale-tab check passed at 1,200 ms in both versions and in ZenPen.

The patch writes the current text to local storage on each input, warns on failed writes and removes the pending timer that could recreate a draft after a manual save. Synchronous writes may affect typing latency for large documents.

## Can a slower save overwrite a newer edit?

Include `rapidEdits` in `checks` to write two different versions back to back, wait `settleMs` after the second and refresh. A return to the first version flags a possible bug. The check exercises normal app timing. It cannot prove which request finished first. The synthetic regression test holds the first save response until the second edit arrives and checks both completion orders.

Initial prototype developed with AI assistance, tested against synthetic fixtures.
