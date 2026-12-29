# Auction room render error containment

## Symptom
After the host starts an auction, the server confirms `Auction started`, but the browser route can fail with a minified JavaScript temporal-dead-zone error such as `Cannot access 'oe' before initialization`.

## Root-cause correction

The supplied source contained a direct temporal-dead-zone defect in
`src/components/auction/BidConsole.jsx`: `closed` read `holdActive` before
the `const holdActive` declaration. The declaration order is now corrected so
the hold state is calculated first, followed by `closed` and `disabled`.
This addresses the concrete source-level cause of the reported error.

A regression test in `tests/room-render-regression.test.js` asserts that
`holdActive` is declared before `closed`.

## Changes
- Added `RoomWidgetBoundary` to isolate optional auction widgets (queue, player/bidding panel, live analytics, team board, and bid feed).
- Added an outer room boundary so an unexpected child render exception no longer replaces the entire room with the generic TanStack error page.
- The boundary logs the original error and stack to the browser console with a widget label, which makes the next diagnosis actionable instead of exposing only a minified variable name.
- The boundary fallback explicitly states that the auction state is stored server-side and offers a page reload.

## Important diagnostic note
The reported `oe` is a minified identifier. The screenshot alone does not identify the original source binding. The room error boundaries remain as secondary fault containment. If another independent widget error occurs, its browser-console stack should identify that separate issue.

## Verification status
- Source-level JSX changes reviewed.
- Regression test added for the discovered initialization-order defect.
- Full Vite production build and browser/Cloudflare D1 end-to-end tests were not run in this environment. The project declares Node.js `>=22.19.0`; the available runtime is Node.js `22.16.0`.
