# Auction bidding repair — updated source package

## Changes in this package

1. `src/routes/_authed/room.$code.jsx`
   - The bid console already sends the displayed current bid as its fifth callback argument.
   - The route previously accepted only four arguments and silently dropped that snapshot.
   - It now forwards `expectedCurrentBid` to the existing `placeBid` server function. The server can now distinguish a stale card from an invalid increment and return the latest accepted state.

2. `src/lib/server-fns.js`
   - Added structured, secret-free `auction_bid_rejected` diagnostics at the existing backend validation failure point.
   - Diagnostic fields include auction/room, player, team, current high bid, base, submitted amount, configured increment, reference, difference, currency representation, reason, timestamp, and remaining server timer.
   - No passwords, tokens, cookies, or authorization data are logged.
   - The existing increment validator remains enabled. It compares the submitted amount against the latest accepted bid (or base price before the first bid), in integer paise.

3. `src/hooks/useRoomState.js`
   - WebSocket-driven next-minimum calculations now resolve the increment using the same `getRoomBidIncrement()` helper as the UI and backend, rather than reading only `base_bid_increment` with a hard-coded fallback.
   - This prevents WebSocket updates from calculating cards with a different increment alias than the server.

4. `tests/bid-rules.test.js`
   - Added the requested validation matrix and timer boundary checks against the exact shared rule functions called by `placeBid` and the timer implementation.

## Existing implementation verified

- `src/components/auction/BidConsole.jsx` renders exactly three individual open-bid buttons using `getQuickBidCards()`.
- The open-bid card values are derived from current accepted bid/base price and the configured increment.
- `src/lib/server-fns.js` `openLot()` initializes a new open lot with a server deadline of `serverNow + 60,000`.
- `src/lib/db.server.js` `atomicPlaceBid()` preserves the existing deadline above 15 seconds and sets it to server acceptance time + 15,000 only for an accepted bid inside the final 15 seconds.
- The D1 write uses the existing compare-and-swap on lot sequence and auction version, with bid insertion and winner-status transition in the same D1 batch.
- No new endpoint, timer, table, or parallel auction state was added.
- The active source tree contains no `Suggested Bids` or `Custom Bid` UI labels. It contains only the three-card `BidConsole`. The All-In string occurs in configuration/backend compatibility code, not in the active open-bidding console. If the deployed page still shows those controls, Cloudflare is not serving this source revision or is serving a different frontend artifact/Worker deployment.

## Test results

- `npm test`: PASS — 30 tests, 0 failures.
- `node --check`: PASS for `server-fns.js`, `db.server.js`, `bid-rules.js`, and `useRoomState.js`.
- `npm run build`: NOT VERIFIED. The package install did not complete within the available execution window; Vite remained unavailable. The environment Node version is 22.16.0 while this project and current Wrangler dependencies declare Node >=22.19.0.
- Live Cloudflare D1 / Worker concurrency and production UI tests: NOT RUN. This package has no access to the user's Cloudflare account or production room data.

## Production verification still required

1. Deploy this exact package from the correct repository branch and confirm the Worker deployment revision.
2. Open the actual room and verify that the page contains only the three cards.
3. Inspect Worker logs for `auction_bid_rejected` if a bid is rejected. The structured record will show the actual server-side current bid and configured increment.
4. Run the three user-specified bid/timer checks in the deployed room.
5. Remove the temporary `console.warn(JSON.stringify(diagnostic))` line after collecting a successful production diagnostic sample, if desired.

No production success is claimed by this report.
