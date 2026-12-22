# DraftCrash

Find out whether your web app preserves drafts when a user is interrupted.

DraftCrash fills selected fields with synthetic text, interrupts the session, and compares the restored value with the original. It never clicks Submit. Use a local or authorized test environment with synthetic data. Only text/search inputs and text areas are supported. Credential fields are rejected.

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

## Development roadmap

- Baseline snapshots
- Delayed saves and out-of-order responses
- Session expiration and multi-tab conflicts
- CI regression comparisons

Initial prototype developed with AI assistance, tested against synthetic fixtures.
