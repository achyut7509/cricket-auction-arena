# Auction room render error containment

## Symptom
After the host starts an auction, the server confirms `Auction started`, but the browser route can fail with a minified JavaScript temporal-dead-zone error such as `Cannot access 'oe' before initialization`.

## Changes
- Added `RoomWidgetBoundary` to isolate optional auction widgets (queue, player/bidding panel, live analytics, team board, and bid feed).
- Added an outer room boundary so an unexpected child render exception no longer replaces the entire room with the generic TanStack error page.
- The boundary logs the original error and stack to the browser console with a widget label, which makes the next diagnosis actionable instead of exposing only a minified variable name.
- The boundary fallback explicitly states that the auction state is stored server-side and offers a page reload.

## Important diagnostic note
The reported `oe` is a minified identifier. The screenshot alone does not identify the original source binding. The guard prevents a render exception in the room subtree from taking down the full route, but the browser console will identify the failing widget and original stack for a precise follow-up correction if one of the isolated widgets still fails.

## Verification status
- Source-level JSX changes reviewed.
- Full Vite production build and browser/Cloudflare D1 end-to-end tests were not run in this environment. The project declares Node.js `>=22.19.0`; the available runtime is Node.js `22.16.0`.
