# DraftCrash

Find out whether your web app preserves drafts when a user is interrupted.

DraftCrash fills selected fields with synthetic text, interrupts the session, and compares the restored value with the original. It never clicks Submit. Use a local or authorized test environment with synthetic data. Supported fields include text and search inputs, text areas and explicit `contenteditable` regions. DraftCrash checks the visible text of editable regions. Formatting and embedded media are outside this check. Password inputs are rejected.

## Quick start

Requires Node.js 22+.

```sh
npm ci
npx playwright install chromium
npm run demo
npm test
```

The demo runs five browser fixtures covering full recovery, total loss, partial recovery, online-only autosave and a misleading save confirmation. Open reports/demo-healthy.html or reports/demo-partial.html to inspect the resulting evidence.

## Audit your app

Create draftcrash.json:

```json
{
  "url": "http://localhost:3000/editor",
  "selector": "#draft",
  "settleMs": 500
}
```

Use "selectors": ["#draft", "#notes"] for a multi-field audit. Fields are reported by their 1-based index, and mixed recovery is marked partial. Optionally set "checks" to an array such as ["reload", "reopen"] to run only selected scenarios. Run npm run audit. The CLI saves a versioned JSON report in reports/draftcrash.json, with scenario outcomes and per-field evidence. Open reports/draftcrash.html for a filterable visual report that works offline. The command exits 1 if any scenario fails or cannot be verified and 2 for configuration or execution errors.

## Compare autosave timing

Set `"settleMs": [500, 700, 900, 1200]` in the audit configuration to repeat every selected check at four delays. The HTML report compares all delays side by side. Filter the evidence below it to inspect individual failures. JSON includes `settleMs` on each trial when you supply an array. A single number keeps the original report format.

Each check starts with a fresh browser context. You can specify up to ten distinct delays from 0 to 30,000 ms. The CLI exits with code 1 if any trial loses data or cannot be verified. The delays control how long DraftCrash waits after editing. Browser and operating system overhead can add time before the interruption takes effect.

## Current checks

| Check | What the browser does |
| --- | --- |
| `reload` | Refreshes the current tab. |
| `reopen` | Closes the tab and opens the same URL in a new tab. |
| `restart` | Closes Chromium cleanly, launches a new process with the same temporary profile and reopens the editor. |
| `offlineEdit` | Changes the draft offline, reconnects and reloads. |
| `offlineReload` | Attempts an offline reload and checks recovery after reconnecting. |

The restart check removes its temporary profile after each run. It tests a normal browser shutdown. Abrupt process termination and power loss are outside this check.

Set "restoreMs" (default 1500 ms) to allow time for asynchronous restoration after an interruption. Loss describes the value observed within that recovery window. Results distinguish verified recovery, observed loss, setup errors and unverified recovery, including failed document navigation. The audit runs each scenario in an isolated browser context and does not record entered values.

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

Choose a `settleMs` longer than your autosave debounce. If zero requests match, the result is unverified. The optional `savedSelector` should match only the successful state. DraftCrash samples its visibility immediately before reloading. A recovered local copy can pass even when the server rejected the save. JSON evidence contains the rejection count and, when configured, indicator visibility.

## Open-source editor results

DraftCrash ran five interruptions against unmodified local copies of two browser editors. Each row uses a fresh browser context per scenario and a 1,500 ms recovery window. These results came from headless Microsoft Edge on Windows.

| Editor and revision | Wait after edit | Reload | New tab | Restart | Offline edit | Offline reload |
| --- | ---: | --- | --- | --- | --- | --- |
| [Notepad](https://github.com/LevelUpInc/notepad/tree/4d7c122b7d9a37010d64e4fce7aeba4aaae693eb) | 500 ms | Lost | Lost | Lost | Lost | Lost |
| Notepad, same revision | 700 ms | Lost | Lost | Lost | Lost | Lost |
| Notepad, same revision | 900 ms | Pass | Pass | Pass | Pass | Pass |
| Notepad, same revision | 1,200 ms | Pass | Pass | Pass | Pass | Pass |
| [ZenPen](https://github.com/tholman/zenpen/tree/b39f57bbf505890bc6371700a1c532c58d1a59c0) | 100 ms | Pass | Pass | Pass | Pass | Pass |
| ZenPen, same revision | 500 ms | Pass | Pass | Pass | Pass | Pass |

[Notepad schedules its local write 800 ms after input](https://github.com/LevelUpInc/notepad/blob/4d7c122b7d9a37010d64e4fce7aeba4aaae693eb/script.js#L54-L65). In this run, all five checks lost text at 700 ms and recovered it at 900 ms. Each cell represents one trial. The test measures text recovery after an interruption proceeds. It does not evaluate whether a user would heed the app’s unsaved-changes warning.

[ZenPen saves on key release](https://github.com/tholman/zenpen/blob/b39f57bbf505890bc6371700a1c532c58d1a59c0/js/editor.js#L37-L44). DraftCrash types into both the title and article, then checks each field independently.

### Reproduce the comparison

After the quick start, run these commands from the repository root. Clone each app once.

```sh
git clone https://github.com/LevelUpInc/notepad.git reports/upstream/notepad
git clone https://github.com/tholman/zenpen.git reports/upstream/zenpen
npm run test:upstream
```

The runner serves pinned Git objects on loopback with external scripts and connections blocked. Open `reports/notepad-timing.html` and `reports/zenpen-timing.html` for the comparisons. The runner also writes individual reports for each delay and matching JSON files. Set `BROWSER_CHANNEL=msedge` to use installed Edge instead of bundled Chromium. The command measures recovery, so observed loss is a valid result. A setup error or unverified scenario causes a nonzero exit.

## Development roadmap

- Baseline snapshots
- Delayed saves and out-of-order responses
- Session expiration and multi-tab conflicts
- CI regression comparisons

Initial prototype developed with AI assistance, tested against synthetic fixtures.
