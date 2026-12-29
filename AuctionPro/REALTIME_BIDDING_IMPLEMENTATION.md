# Real-time bidding and server-authoritative timer update

## What changed

### Three live summary cards

`src/components/auction/BidSummaryCards.jsx` adds exactly three auction summary cards:

1. Current bid — displays the base price until the first bid, then the accepted highest amount and leader identity/team/avatar when available.
2. Next minimum bid — uses the configured increment and the latest accepted bid.
3. Highest bidder — displays display name, team, avatar, and latest accepted amount, or “Waiting for first bid”.

The existing three quick-bid actions and custom-bid field remain below these summary cards so bidders can still submit the three suggested amounts.

### Timer rules

Open-bid lots now start with a server-generated deadline exactly 60 seconds in the future. A valid bid accepted with 15 seconds or less remaining resets the deadline to `server acceptance time + 15 seconds`. A bid accepted with more than 15 seconds remaining does not change the deadline. Sealed auctions retain their configured sealed timer.

The Worker validates the deadline again when accepting a bid. The browser countdown is only a display derived from the server deadline and server/client clock offset.

### Atomic D1 bid acceptance

`AuctionRoom.atomicPlaceBid()` in `src/lib/db.server.js` uses one D1 batch transaction to:

- compare the expected lot sequence and auction version;
- verify the room is still live and the deadline has not expired;
- reject an idempotency key already used for the room;
- update the room's highest bid and deadline;
- insert the accepted bid record.

A unique partial index protects `(room_id, idempotency_key)`. The index is created by the runtime schema bootstrap/lazy entity bootstrap, so no manual D1 SQL migration is required. Rejected and duplicate submissions do not extend the timer or alter the cards.

### Durable Object real-time delivery

`src/server.js` exports `RoomRealtimeDurableObject`. `wrangler.jsonc` binds one SQLite-backed Durable Object per room under `ROOMS`.

- Authenticated users can connect to `/api/rooms/{ROOM_CODE}/live`.
- Private room connections require the user to be the host/creator or an existing participant.
- Bid broadcasts carry the latest public room bid state and highest bidder, so connected spectators do not query D1 for every bid.
- Lot, pause/resume, and hold state changes broadcast refresh events.
- Durable Object alarms track lot deadlines and bidder-hold expiry. At lot expiry, the Durable Object invokes the same idempotent settlement core using its D1 binding, so sold/unsold results are persisted even if every browser is closed. Connected clients receive the updated room and next-lot state.
- The browser reconnects after a WebSocket interruption and uses polling only as a fallback while disconnected.

## Files modified

- `src/components/auction/BidSummaryCards.jsx` — new three-card summary component.
- `src/components/auction/BidConsole.jsx` — 15-second warning treatment and extension count.
- `src/hooks/useRoomState.js` — WebSocket connection, reconnect, authoritative state updates, and polling fallback.
- `src/routes/_authed/room.$code.jsx` — renders the three summary cards and supplies highest-bidder data.
- `src/routes/_authed/create-auction.jsx` — displays fixed 60-second open timer and fixed 15-second final-window reset.
- `src/lib/bid-rules.js` — initial deadline and final-window reset helpers.
- `src/lib/server-fns.js` — fixed timer values, bidder-card data, atomic bid operation, and room broadcasts.
- `src/lib/db.server.js` — atomic room-plus-bid D1 transaction, idempotency unique index, and Durable Object publisher.
- `src/server.js` — authenticated WebSocket route and room Durable Object with alarms.
- `wrangler.jsonc` — `ROOMS` Durable Object binding and SQLite class migration.
- `tests/bid-rules.test.js` — timer boundary tests.

## Deployment

1. Replace the repository files with this project version and commit/push to GitHub.
2. Confirm Cloudflare builds from this repository's `wrangler.jsonc` and `src/server.js` entrypoint.
3. Deploy the Worker. Wrangler will apply the `v1-room-realtime` Durable Object class migration as part of deployment.
4. Confirm the Worker has the existing D1 binding `DB` and the new `ROOMS` Durable Object binding.
5. Test a private room with a host, two bidders, and at least one spectator.

No manual D1 migration is required for this update. Existing room records continue to work; open lots already in progress keep their existing persisted deadline. New open-bid lots start at 60 seconds.

## Verification and limitations

- `npm test`: 15/15 tests passed.
- Node syntax checks passed for all `.js` files.
- TypeScript's JSX parser successfully transpiled all 101 `.jsx` files without syntax diagnostics.
- `wrangler.jsonc` parsed as JSON.
- The D1 atomic SQL statements were exercised against SQLite with a successful bid and a duplicate idempotency retry; the duplicate did not change the room or insert a second bid.
- A full Vite production build could not be completed in this environment: `npm ci` timed out, leaving Vite unavailable (`vite: not found`). The runtime reports Node v22.16.0 while the package requires Node >=22.19.0.
- No live Cloudflare deployment or 1,000–5,000-connection load test was run. Durable Objects remove per-bid spectator polling, but capacity and billing must be confirmed with a staged load test on the target Cloudflare plan.
- The Durable Object alarm now runs settlement without requiring an open browser. Live Cloudflare validation is still required to verify D1 binding availability from the Durable Object and alarm behavior in the deployed account.
