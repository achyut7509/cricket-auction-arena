# Live Auction Analytics and Bidder Hold – Implementation Notes

## Scope implemented

This update extends the existing Cricket Auction Arena room state and real-time flow. It does not replace the bidding engine or add a separate analytics database.

### Live analytics

- Added room analytics payload assembly to `getRoomState`.
- Reads the auction-specific player pool, team squad rows and recorded bid rows when the room signature changes.
- Combines each purchased squad row with its auction player-pool snapshot so role and available statistical fields can be used without reading mutable global player master data.
- Removes user IDs and idempotency keys from the analytics bid/squad payload.
- Keeps the analytics payload in client state between lightweight unchanged room-state responses.
- The existing WebSocket `refresh` notifications cause the payload to be rebuilt after room version, bid, purchase, hold and lot changes.

The expanded Live Analytics panel includes:

1. Auction overview, sold/unsold, spend, average purchase and highest purchase.
2. Team financial and role composition comparison.
3. Team-specific player picks by role, overall fit, budget value, match-impact proxy and role alternative.
4. Role-adjusted player value shortlist.
5. Balanced, batting-focused and bowling-focused remaining squad scenarios.
6. Recorded competitor bid and purchase behaviour.
7. Conservative, balanced, aggressive and walk-away bid estimates.
8. Player-role scarcity and nomination signals.

### Scoring methodology

Scores are deterministic analytical estimates, not an external LLM prediction and not a guarantee of future performance. Only statistics present in the auction player snapshot are used.

- Batting signal: runs, batting average, strike rate, fours and sixes, normalized to a 0–100 range.
- Bowling signal: wickets, economy, bowling average and bowling strike rate, with lower economy/averages/strike rate treated as stronger.
- Fielding signal: catches, stumpings and run-outs.
- Role adjustment: specialist bowlers emphasize bowling; all-rounders combine batting and bowling; wicketkeepers combine batting and fielding; batsmen emphasize batting.
- Price efficiency: role score relative to the configured base price.
- Recent performance: an optional 15% blend only when a recent-form field is actually present in the auction snapshot. No recent-form data is fabricated.

Team fit is based on the actual purchased squad role counts, current slots and remaining purse. Suggested bids are snapped to legal increments and the team's affordable ceiling.

### Bidder hold behavior

- Added host configuration for enable/disable, shared maximum holds per player and hold duration.
- `current_lot_holds_used` is stored on the auction room and reset in `openLot` for each newly nominated player.
- The allowance is shared by all bidders, not reset per bidder.
- A hold stores `hold_ends_at` and `paused_remaining` on the room. The room remains `AUCTION_LIVE`; only the current lot's timer and bid submission are held.
- Open and sealed bid endpoints reject bids while a bidder hold is active.
- Lot settlement and host unsold/skip actions are blocked during an active hold.
- All connected clients schedule a refresh at the server-supplied hold deadline. The server reconciles expiry with room compare-and-swap, restores the preserved lot time and broadcasts the resumed state.
- The host can cancel an active bidder hold or globally pause the auction. Host pause/resume and bidder hold state use compare-and-swap room updates to reduce race conditions.

## Files changed

- `src/lib/server-fns.js`
- `src/lib/auction-calculations.js`
- `src/hooks/useRoomState.js`
- `src/components/auction/LiveAnalytics.jsx`
- `src/components/auction/BidConsole.jsx`
- `src/routes/_authed/create-auction.jsx`
- `src/routes/_authed/room.$code.jsx`
- `tests/bid-rules.test.js`

## Database migration

No SQL migration is required for this update. Auction entities are stored in the existing D1 JSON `data` payload, so the new auction configuration and per-lot hold state are additional JSON properties on existing AuctionRoom records. Existing rooms remain compatible: when `bidder_hold_enabled` is absent, the legacy `bidder_hold_count` value continues to act as the enable/limit setting.

## Verification

- `node --check src/lib/server-fns.js`: passed.
- `node --check src/lib/auction-calculations.js`: passed.
- `node --check src/hooks/useRoomState.js`: passed.
- TypeScript transpile syntax checks for all changed JSX/JS files: passed.
- `node --test tests/*.test.js`: 43 passed, 0 failed.

A full Vite build, browser-based multi-user test, and live Cloudflare D1/Worker integration test could not be run in this environment. Dependency installation timed out, and the available Node runtime is 22.16 while the project declares Node >=22.19. Those tests must be run with the supported Node version and installed project dependencies before production deployment.
