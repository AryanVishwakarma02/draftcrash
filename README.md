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

The demo runs four real browser fixtures: healthy, broken, partial recovery, and online-only autosave. Open reports/demo-healthy.html or reports/demo-partial.html to inspect the resulting evidence.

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

- Page reload
- Closing and reopening a tab in the same browser session
- Editing an existing draft while offline, then reconnecting and reloading
- Reload during network loss and recovery after reconnecting

Set "restoreMs" (default 1500 ms) to allow time for asynchronous restoration after an interruption. Loss describes the value observed within that recovery window. Results distinguish verified recovery, observed loss, setup errors and unverified recovery, including failed document navigation. The audit runs each scenario in an isolated browser context and does not record entered values.

## Development roadmap

- Baseline snapshots
- Browser process restart and persistent profiles
- Controlled API failures and delayed responses
- Session expiration and multi-tab conflicts
- CI regression comparisons

Initial prototype developed with AI assistance, tested against synthetic fixtures.









