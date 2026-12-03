# Budget — plugin Noyau

Personal budget plugin for [Noyau](https://github.com/getnoyau): the month's spending and margins, savings, bank accounts linked through [Enable Banking](https://enablebanking.com), advice and a budget agent answered by Noyau's model.

## Features

- Month overview: real and planned spending per category, safe-to-spend amount, daily allowance, savings, warnings.
- Modules: recurring charges, assets (liquid or invested), envelopes and transfers that shape the forecast.
- Operations: bank operations grouped by merchant, purchase dates for card payments, internal transfers and duplicates left out, sorting by Noyau's model.
- Banks: each account links its own banks through its own Enable Banking application (DSP2). Accounts are read on the first open of the day after 6 a.m. (Paris time), or on demand.
- Advice and agent: concrete, figured advice for the month and a conversation about the budget, through `ai:complete` (a trimmed snapshot of the recent months, never the bank identifiers).
- Works offline: the page and the last overview, advice and bank status stay readable on the device; changes wait for the network.
- Every account has its own budget; nothing is shared between accounts.

## Permissions

| Permission | Why |
| --- | --- |
| `network:*.enablebanking.com` | Enable Banking API, and its sign-in page opened from the frame |
| `storage:large` | Several years of operations per account |
| `storage:shared` | Instance-wide merchant rules and bank list set by an admin |
| `secrets:account` | The account's Enable Banking private key, sealed by Noyau: never in the plugin's storage, never sent back to a page or a phone, never exported |
| `returns` | After the bank sign-in, the bank sends the browser back to `/banking/callback`; Noyau forwards it, same-site, to that route only |
| `ai:complete` | Advice, agent answers and sorting of operations |
| `notifications` | « Reply ready » when the agent has answered |

## Enable Banking setup

1. Create an application at Enable Banking and download its private key (RSA, PEM).
2. Register the redirect URL `https://<your Noyau address>/api/plugins/noyau-budget/return/banking/callback` (the former `/api/finance/banking/callback` keeps working).
3. In Budget → Banks, enter the application ID, the key and the same redirect URL, then link a bank.

## Admin overrides (shared storage)

- `categories`: `{ "<category id>": ["merchant term", …] }`, matched before the built-in rules.
- `banks`: `[{ "id": "mybank", "name": "My Bank", "access": "DSP2 via agrégateur", "pattern": "my\\s*bank" }]` replaces the bank list.

## Install

Administration → Plugins → Catalogue → **Budget**. Data of the former built-in module (budgets, operations, bank links, advice, Enable Banking configuration) is imported on first start; the private key goes straight to the account's sealed secrets.

## Develop

```sh
npm install
npm run build      # ui-src/ → ui/app.js, ui/app.css (committed)
npm run validate   # manifest check
npm test
```

`server.js` runs in Noyau's isolated plugin process; `ui/index.html` is the frame view, which talks to Noyau only through the `noyau:*` postMessage bridge (`ui-src/bridge.js`).

## License

AGPL-3.0-only. See [LICENSE](LICENSE).
