# Cricket Auction Arena – Dashboard, Timer and Shared Hold Corrections

## Source used

Implementation was made against the latest application archive available in this conversation: `cricket-auction-arena-application-audit-timer-correction(1).zip`. The production Cloudflare environment was not accessed or deployed from this workspace.

## Root causes found

1. **Dashboard:** the dashboard rendered general match/win/loss and aggregated purse metrics. Its Squad Book used participant-wide historical totals and did not present per-live-auction purchases and purse state.
2. **Initial timer:** `openLot()` called a helper that always used 60 seconds. The open-bid duration input was disabled in auction creation, so the saved host configuration was not used.
3. **Anti-sniping:** `atomicPlaceBid()` extended when remaining time was `<= 15,000ms` and set the deadline to `acceptanceNow + 15,000ms`. This made exactly 15 seconds trigger and discarded the remaining seconds. The required rule is strictly `< 15,000ms`, adding 15,000ms to the existing deadline.
4. **HOLD:** `requestBidderHold()` used `AuctionParticipant.holds_used`, giving each participant a separate allowance. The required allocation is shared by all teams for the current player. Creation defaulted to one hold and allowed values up to ten.

## Implemented changes

### Dashboard

- Removed Matches, Won/Lost and historical Purse Spent from the dashboard metric row.
- Added Completed Auctions, counted from distinct completed auction IDs in the logged-in user's non-spectator participation records.
- Added live auction cards only for auctions in which the logged-in user is a participating bidder.
- Each live card has its own player, base price, highest bid, leading team, timer, team count, purse total/spent/remaining and squad progress.
- Live purse spent is summed from `AuctionPurseTransaction` purchase records scoped to the room and the logged-in user's participant ID.
- Squad Book is now scoped per live auction and shows only that participant's `TeamSquad` rows for that room, including player, team and purchase price.
- Existing 5-second refresh and client-side display countdown are retained; the deadline comes from D1 room state.

### Timer

- Open auction creation now allows the host to set the initial timer from 5 to 120 seconds (including 60, 80 and 100).
- `openLot()` uses the saved `bid_timer_seconds` for every new player.
- Missing active-lot deadlines are reconstructed from `lot_started_at` and the saved duration; expired reconstructed deadlines are not silently restarted.
- The shared `getLotEndAfterBid()` rule now extends only when remaining time is strictly below 15 seconds, and adds 15 seconds to the existing deadline. Example: 14 seconds becomes 29 seconds.
- The D1 atomic bid path calls that shared helper inside its existing compare-and-swap transaction. Rejected/stale bids do not reach the timer extension update.
- Host pause/resume and automatic hold resume retain the frozen remaining duration. Automatic hold resume uses the scheduled hold expiration timestamp, avoiding extra timer time if an alarm runs slightly late.

### Shared HOLD feature

- Auction creation offers 0, 1, 2 or 3 shared holds per player; default is 0.
- Hold duration is fixed at 15 seconds; it is no longer a host-configurable duration.
- Shared allocation fields are stored in the existing `AuctionRoom.data` JSON: `player_holds_max`, `player_holds_used`, `hold_player_key`, hold requester and timestamps.
- A successful hold uses the existing room `lot_seq` compare-and-swap. Competing hold requests cannot both consume an allocation or create overlapping holds.
- The shared count resets in `openLot()` for every new player.
- Bidding is blocked while room status is `AUCTION_HELD`.
- The existing Durable Object alarm resumes the lot after the 15-second hold and restores the previously remaining bidding time. The existing realtime broadcast sends the updated hold and timer state.
- Hold requests accept a request ID and persist it for duplicate-request idempotency.
- Existing host-controlled individual bidder hold functionality was left intact.

### Database and realtime

- No existing user, room, participant, bid or squad records are deleted or rewritten by these source changes.
- No new table or JSON entity column is required: new room state is stored in the existing `entity_auctionroom.data` JSON document.
- Added migration `0008_live_dashboard_purchase_index.sql` for an idempotent expression index supporting room/participant/type-filtered purchase aggregation.
- Updated local and remote migration scripts to include migration 0008.
- Updated both server room snapshots and Durable Object broadcasts to include shared hold/timer fields.

## Files modified

1. `src/lib/bid-rules.js` – configurable initial deadline, strict additive anti-sniping rule and shared hold allocation helper.
2. `src/lib/db.server.js` – atomic bid transaction now uses the shared timer rule.
3. `src/lib/server-fns.js` – configured lot duration, shared per-player hold CAS, hold resume, dashboard aggregation and live Squad Book data.
4. `src/server.js` – Durable Object room snapshot and automatic hold-resume broadcast.
5. `src/routes/_authed/create-auction.jsx` – enabled host timer configuration and added 0–3 shared-hold selector.
6. `src/components/auction/BidConsole.jsx` – displays shared per-player hold usage and remaining allocations.
7. `src/routes/_authed/room.$code.jsx` – sends hold request IDs.
8. `src/routes/_authed/dashboard.jsx` – replaced old metrics and added per-live-auction details and Squad Book.
9. `tests/bid-rules.test.js` – timer boundary, additive extension, configured duration and shared hold allocation tests.
10. `package.json` – includes migration 0008 in database setup scripts.
11. `migrations/0008_live_dashboard_purchase_index.sql` – purchase aggregation index.

## Verification performed

- `node --test tests/*.test.js`: **32 passed, 0 failed**.
- `node --check src/server.js`: passed.
- `node --check src/lib/server-fns.js`: passed.
- `node --check src/lib/db.server.js`: passed.
- `node --check src/lib/bid-rules.js`: passed.
- Migration 0008 was executed against a local in-memory SQLite database with the expected entity table; the index was created successfully.
- Archive integrity was checked after packaging.

## Not verified / remaining deployment steps

- Frontend production build and JSX compilation were not completed. The available runtime is Node `v22.16.0`, while the project and Wrangler dependencies require Node `>=22.19.0`; `npm ci --engine-strict=false` timed out in this environment before installing the build tools.
- Browser E2E, real concurrent D1 requests, Durable Object alarm timing under production load, and live dashboard data against the user's D1 database were not executed.
- No Cloudflare remote migration or deployment was performed. Production D1 data and bindings were not accessed.

Before deploying, use Node 22.19+ and run `npm ci`, `npm test`, `npm run build`. Apply only the new idempotent index migration to the intended production database:

```bash
npx wrangler d1 execute cricket-auction-db --remote --file=migrations/0008_live_dashboard_purchase_index.sql
```

Then deploy using the repository's existing command:

```bash
npm run deploy
```

Verify the target D1 binding and deployed Worker before testing an active room. Existing rooms will use the default 60-second duration if they do not have `bid_timer_seconds`; new rooms will use the host-selected duration. Existing room hold counts are not migrated into a shared count; each player's shared allocation starts when that player is opened after deployment.
