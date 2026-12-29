# Root Cause and Fix Report — Auction Room Start Failure

## User-visible symptom

The host receives the `Auction started` toast, then the room route `/room/:code` renders the generic TanStack error boundary.

## Root cause found in the uploaded source

The live room renders `BidConsole` when a player lot is open. In `src/components/auction/BidConsole.jsx`, the original code evaluated:

```js
const closed = !isLive || !timerStarted || remaining <= 0 || holdActive;
```

before it declared:

```js
const holdActive = holdState.active || Number(room?.hold_ends_at || 0) > Date.now();
```

Because `holdActive` is a `const`, JavaScript keeps it in the temporal dead zone until its declaration executes. Reading it earlier throws a `ReferenceError` (the expected message is `Cannot access 'holdActive' before initialization`). That exception occurs during the first live-lot render, after the start request has succeeded. This explains why the UI can show `Auction started` while the route then displays `Something went wrong`.

The screenshot itself does not expose the expanded error detail, so the exact browser exception text has not been independently captured from production. The source-level temporal-dead-zone defect is present and directly explains the observed start-then-render failure path.

## Code correction

1. Calculate `holdState` first.
2. Derive `holdActive` before calculating `closed`.
3. Calculate `closed` only after `holdActive` exists.
4. Use `max_squad_size` (falling back to `squad_size`) when determining whether a bidder has filled their squad. The previous check used only `squad_size`, which could disagree with the configured maximum.

No auction API, database table, migration, bid engine, timer engine, or production record was changed for this correction.

## Files changed

- `src/components/auction/BidConsole.jsx`
- `tests/room-render-regression.test.js` (new regression tests)
- `ROOT_CAUSE_AND_FIX_REPORT.md` (this report)
- `END_TO_END_TEST_REPORT.md` (test evidence and remaining verification)

## Expected outcome

When a room transitions to `AUCTION_LIVE` and the first player is open, `BidConsole` no longer reads `holdActive` before initialization. The live auction component can proceed to render, subject to the rest of the live Worker/D1 state being valid.

## Deployment note

This is a source ZIP correction only. It has not been deployed to Cloudflare. Deploy the updated Worker/frontend through the project's normal CI/CD process, then verify the live route. The existing production auction was not modified.
