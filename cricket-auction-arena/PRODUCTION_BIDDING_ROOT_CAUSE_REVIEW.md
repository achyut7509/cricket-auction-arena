# Cricket Auction Arena – Bidding, Timer and UI Root-Cause Review

## Scope and source limitation

This update was made against the latest project archive available in this conversation (`cricket-auction-arena-custom-bid-timer-update.zip`). The latest user message supplied a requirements text file, not a new source archive. Therefore this is a repair/review of that available source tree, not proof that it is byte-for-byte identical to the GitHub branch or the deployed Cloudflare Worker.

## Confirmed source defects and corrections

### 1. Active bid summary component had an unconditional runtime error

`src/routes/_authed/room.$code.jsx` imports and renders `BidSummaryCards` for an open lot. `src/components/auction/BidSummaryCards.jsx` referenced `increment` and `nextMinimum` without declaring either variable. Rendering the active summary component could therefore throw a `ReferenceError` before the complete bidding section rendered.

Correction: derive both values in the component from the shared `getRoomBidIncrement(room)` and `getNextMinimumBid(...)` helpers.

### 2. WebSocket next-minimum calculation did not use the shared increment resolver

`src/hooks/useRoomState.js` previously derived the next minimum from `base_bid_increment` alone, with a hardcoded fallback of 5. The bidding console and backend use `getRoomBidIncrement`, which also supports legacy `minimum_custom_bid_increment` and `bid_increment` fields. A WebSocket update could therefore calculate a different next minimum from the active card/backend rule when a room record used an alias field.

Correction: WebSocket state updates now merge the incoming room snapshot and resolve the increment through `getRoomBidIncrement`, the same helper used by the bidding UI and backend.

### 3. Durable Object expiry snapshot omitted increment aliases

`src/server.js`'s compact realtime room snapshot did not include `minimum_custom_bid_increment`, `bid_increment`, or `custom_bidding_enabled`.

Correction: include those fields in the existing snapshot. No second realtime channel or state store was added.

## Existing behavior verified in source

- Active open-bid UI is `src/components/auction/BidConsole.jsx`; it renders three independent quick-bid buttons and a separate Custom Bid input.
- The active source tree contains no `Suggested Bids (+5x)` UI label. `All-In` references are in auction-creation configuration/backend compatibility, not a second active open-bid panel. If the old controls remain visible in production, the deployed assets/revision do not match this source archive, or another production source tree is being served.
- `placeBid` is the existing TanStack Start server function. It calls the shared `getBidIncrementValidation` helper and uses the existing D1 atomic write method. It is not a separate new bid API.
- Currency arithmetic in `src/lib/bid-rules.js` converts INR amounts to integer paise before increment modulo validation.
- `openLot()` creates a new open-auction deadline at server time + 60,000 ms.
- `atomicPlaceBid()` preserves the deadline when more than 15,000 ms remain and extends it to server acceptance time + 15,000 ms only when the existing deadline has positive remaining time at or below 15,000 ms.
- The D1 write uses a room version/lot-sequence conditional update, inserts the bid in the same D1 batch, and guards duplicate idempotency keys.

## Increment rejection: what is and is not proven

For current bid ₹5, base ₹5, increment ₹5, and submitted bid ₹10, the checked-in shared validator returns valid. The source therefore does not support claiming that this exact validator rejects that example when it receives those exact values.

The production screenshot alone does not reveal the actual D1 increment, stored current bid, request payload, deployed Worker revision, or which route handled the request. Those are necessary to establish the production rejection's exact cause. The existing Worker rejection diagnostic logs include room/player/team identifiers, current bid, base, submitted bid, increment, reference, difference, currency representation, reason, timestamp, and remaining timer; no credentials or tokens are logged.

## Timer 3.1-second display

The checked-in source initializes each newly opened open lot with a 60-second deadline and does not reset it on normal bids. A 3.1-second display can be the legitimate remaining time on an existing deadline; the screenshot alone cannot distinguish that from a stale deadline, wrong deployment, or bad D1 row. Verify the active room's `lot_started_at`, `lot_ends_at`, `current_lot_key`, `current_lot_status`, and deployed Worker revision before attributing a production root cause.

## Database and deployment

- No D1 schema or migration changes were made.
- No Cloudflare production deployment was performed.
- No production D1 row or Worker deployment SHA was available to inspect.
- A production build/browser verification was not possible in this environment because dependencies are not installed and the available Node version is 22.16.0 while `package.json` requires Node >=22.19.0.

## Files modified

1. `src/components/auction/BidSummaryCards.jsx`
2. `src/hooks/useRoomState.js`
3. `src/server.js`

## Tests

Command: `node --test tests/*.test.js`

Result: **29 passed, 0 failed**. These are the repository's Node tests, including dynamic cards, custom bid validation, relative increment arithmetic, timer boundaries, and continuous-bidding rule tests. They are not live Cloudflare D1 concurrency tests or browser production tests.

## Required production verification

1. Deploy this exact source commit to the intended production Worker and assets environment.
2. Confirm the Cloudflare deployment SHA matches the source commit.
3. Confirm the Worker uses D1 database `cricket-auction-db` and the expected binding.
4. Query the active room row to inspect `current_high_bid`, `current_lot_base`, `base_bid_increment`, `minimum_custom_bid_increment`, `bid_increment`, `lot_started_at`, and `lot_ends_at`.
5. In the deployed room, verify the active UI has three cards plus Custom Bid, submit ₹5 then ₹10, and inspect Worker logs if a bid is rejected.
6. Test bids at 16 seconds, 15 seconds, and 10 seconds using server-side deadlines.

Production status remains **unverified** until these steps are completed.
