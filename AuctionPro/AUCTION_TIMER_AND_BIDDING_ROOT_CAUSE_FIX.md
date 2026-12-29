# Cricket Auction Arena — timer, quick cards and bidding validation fix

## Source inspected
The supplied `cricket-auction-arena-increment-validation-fix.zip` was unpacked and inspected. The active route is `src/routes/_authed/room.$code.jsx`, which renders `src/components/auction/BidConsole.jsx`. The Worker bidding handler is `placeBid` in `src/lib/server-fns.js`; the room/bid compare-and-swap transaction is `AuctionRoom.atomicPlaceBid` in `src/lib/db.server.js`; room WebSockets and deadline alarms are in `src/server.js`.

## Findings

1. **The checked-in open-bid component already contained exactly three individual quick-bid buttons.** There were no `Suggested Bids` or `Custom Bid` labels in the active open-bid component. The remaining All-In references are auction-creation configuration and server-side legacy validation, not active open-bid controls. If the live page still shows the old controls, Cloudflare is serving a different/older commit, branch, build output or Worker deployment than this supplied source. Confirm the Pages/Workers Git integration's repository, production branch, root directory and deployed commit SHA.
2. **The timer start path writes epoch milliseconds** (`Date.now() + 60_000`) in `openLot`. The timer can nevertheless display `0.0s` for an already-active legacy room if its `lot_ends_at` is missing or stored as epoch seconds. The client previously treated every timestamp as milliseconds. Active no-bid lots with no deadline now receive a one-time 60-second deadline using the room lot-sequence compare-and-swap. Legacy second-based timestamps are normalized to milliseconds. A lot that already has a bid is not restarted merely because its deadline is missing.
3. **The timer extension code only extends when the remaining deadline is positive and <= 15,000 ms.** The 48-second reset is not reproducible from the supplied current source's extension condition. This symptom is consistent with an older/different Worker deployment. The extension decision remains server-side in the atomic bid transaction; bids above 15 seconds preserve the deadline.
4. **The generic increment error could mask a stale quick-card request.** A card can be rendered against one current bid, then another bidder changes the reference before the request reaches the Worker. The old amount may be above the new minimum but no longer lie on the new increment ladder, so it was reported as an increment error. The client now sends the bid-reference snapshot; if the server sees that the reference changed and the amount is no longer valid, it reports a stale-card response and refreshes state. Genuine malformed bids still fail increment validation.
5. **Configured increment resolution was not centralized for legacy room shapes.** The quick cards, summary card and Worker now resolve `base_bid_increment`, `minimum_custom_bid_increment`, or `bid_increment` through one shared helper, with the existing default of 5.

## Implementation

- `src/lib/bid-rules.js`: added room increment resolver, epoch-millisecond normalization and structured relative-increment validation. All money comparisons use integer paise.
- `src/lib/server-fns.js`: active room deadline recovery, legacy timestamp normalization, shared increment lookup, and stale quick-card snapshot detection. The existing conditional D1 transaction, budget checks, idempotency, sold/unsold and timer extension behavior remain in place.
- `src/lib/db.server.js`: normalizes legacy seconds before calculating the final-window extension in the atomic bid transaction.
- `src/components/auction/BidConsole.jsx`: shared increment configuration and explicit waiting state if no deadline exists; sends the current-bid snapshot with each quick-card request.
- `src/components/auction/BidSummaryCards.jsx`: summary and displayed increment use the same room increment resolver.
- `src/hooks/useRoomState.js`: countdown accepts a server deadline plus server/client offset and normalizes legacy seconds.
- `src/routes/_authed/room.$code.jsx`: uses the server-offset-aware countdown and sends the card reference to the Worker.
- `src/server.js`: Durable Object alarm handling normalizes legacy seconds.
- `tests/bid-rules.test.js`: tests relative validation, stale/invalid distinctions, increment aliases, non-round bid references and legacy timestamp normalization.

## Database
No new tables, columns or migrations. The repair uses existing JSON entity fields and the existing room lot-sequence CAS.

## Verification
- `node --test tests/*.test.js`: 28/28 passed.
- `node --check` passed for `src/lib/bid-rules.js`, `src/lib/server-fns.js`, `src/lib/db.server.js` and `src/server.js`.
- Production build attempted with `npm run build`, but could not run because dependencies are not installed in this extracted environment (`vite: not found`). The project requires Node >=22.19.0; this environment has Node 22.16.0.
- No live Cloudflare D1/Worker multi-account E2E or 1,000–5,000 spectator load test was possible here. Do not treat local unit tests as proof of live deployment.
