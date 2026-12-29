# Continuous bidding workflow fix

## Root causes found

1. `placeBid` rejected every request from the participant currently recorded as `current_high_bidder_id` (`You already hold the highest bid`). This was an unnecessary bidder lock. The rule has been removed; any eligible participant can submit a strictly higher valid bid, including the current leader.
2. `BidConsole` treated a bid as a room-wide busy operation. The `busy` and `localBusy` flags disabled all quick cards while one request was in flight. Open bidding now tracks pending amounts individually: only the exact card already being submitted is temporarily disabled. Different card amounts can be submitted while another request is pending.
3. After the room/bid D1 batch committed, the server separately queried and updated previous winning bids. With concurrent requests, an older request could mark a newer winning bid as `outbid`. Those winner-status changes are now part of the same D1 batch as the room compare-and-swap and new bid insertion.
4. The old `logEvent` helper performed a second non-conditional room update after a bid. That could overwrite a concurrent room update. Bid events are now inserted without rewriting the room.
5. Concurrent broadcasts/refreshes could arrive out of order. Room snapshots now ignore older `auction_version` values. Accepted bid broadcasts include the updated recent-bid feed and event so connected clients can update without a full spectator refresh.

## Backend behavior

- Every bid is checked against the latest room snapshot and retries against the newest version after a compare-and-swap conflict.
- Bid acceptance remains conditional on auction status, lot status, unexpired deadline, configured increment, participant eligibility and maximum affordable bid.
- No team rotation, per-team bid count or cooldown was added.
- D1 `batch()` now coordinates room CAS, bid insert, and prior-winner status transition.
- The bid insert checks that the room update for this exact idempotency key committed and that the key has not already been inserted. This prevents a stale/duplicate request from inserting a bid when its room CAS changed zero rows.
- A unique D1 expression index on `(room_id, idempotency_key)` already exists in the runtime schema bootstrap; no migration/table was added.
- Timer extension is decided in `atomicPlaceBid`: preserve the old deadline above 15 seconds; set deadline to server acceptance time + 15 seconds only in the final 15 seconds. Invalid, stale and duplicate requests do not modify the timer.

## Frontend and realtime behavior

- The same team can bid again after being outbid, and the current leader is not blocked from submitting a valid higher bid.
- Different quick-bid cards can be pending simultaneously; repeated clicks on the same amount are guarded locally and every request gets a unique idempotency key.
- Bid requests no longer use the room-wide `busy` lock.
- Rejected requests display the server reason and refresh the latest state.
- Durable Object broadcasts update the current bid, bidder, recent bid feed and event log. Older auction versions are ignored.

## Files changed

- `src/lib/server-fns.js`
- `src/lib/db.server.js`
- `src/components/auction/BidConsole.jsx`
- `src/routes/_authed/room.$code.jsx`
- `src/hooks/useRoomState.js`
- `tests/bid-rules.test.js`

## Database changes

No new tables or migrations. Existing `entity_auctionroom`, `entity_auctionbid` and `entity_auctionevent` tables are reused.

## Verification

- `npm test`: 20/20 tests passed.
- `node --check`: server functions, D1 store, bid rules and room-state hook passed.
- SQLite simulation: room CAS + bid insertion + prior-winner transition SQL passed for consecutive bids; duplicate idempotency key changed no rows; the winning status remained on the latest bid.
- Production build: not run successfully. This extracted environment has no `node_modules` (`vite: not found`) and Node is v22.16.0, below the package engine requirement `>=22.19.0`.
- Live Cloudflare multi-account end-to-end and 1,000–5,000 spectator load tests have not been run. They require deployment credentials and real connected clients; no claim of live E2E completion is made.
