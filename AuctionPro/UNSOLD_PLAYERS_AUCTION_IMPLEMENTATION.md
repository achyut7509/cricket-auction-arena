# Unsold Players Auction and Squad Completion Validation

## Implemented

- Extended the existing `AuctionPlayerPool` lifecycle with a persisted `auction_round` value. New player rows start in round 1; unsold rows reactivated for the second chance are tagged round 2.
- Persisted `auction_round`, `first_round_sold_count`, `second_round_sold_count`, and `unsold_round_total` on the existing AuctionRoom entity. The app uses its existing dynamic JSON entity schema, so no new D1 table or migration is required.
- Added an atomic compare-and-swap claim before starting round 2 so duplicate host clicks or automatic settlement cannot start the round twice.
- Kept the existing room Durable Object, WebSocket broadcast, timers, bidding validation, purse rules, increment modes, and sealed/open bidding paths.
- Added a host Unsold Players & Squad Completion panel showing player totals, first-round sales/unsold totals, second-round sales and remaining round-2 players, team squad counts, minimum gaps, available slots, and remaining purse.
- Added re-auction controls for unsold/available round-2 players. Already-sold and already-nominated players are rejected by the existing nomination path; room CAS protects concurrent nominations.
- Second-round sales increment a separate counter while preserving the overall sold count and existing bid/squad history.
- A player re-auctioned from `unsold` decrements the current unsold count; if it remains unsold after settlement it is counted again.
- Start-round eligibility uses actual persisted TeamSquad rows and the configured maximum squad size. Teams with available slots and enough purse can participate even if they have already met the minimum. Bid acceptance continues to enforce existing purse and maximum-squad limits.
- End Auction now uses a strict completion policy based on actual TeamSquad composition. If teams are incomplete and first-round unsold players exist, the creator is offered the unsold round. If teams remain incomplete after round 2, the server returns exact team counts and missing-player numbers and blocks completion. Available/nominated players and active lots must also be resolved.
- Successful completion stops the timer, atomically transitions the room, persists results idempotently, and broadcasts `auction_completed` through the existing realtime channel.

## Validation

- `node --test tests/*.test.js`: **69 passed, 0 failed**.
- `node --check` passed for modified server-side JavaScript modules.
- Build was attempted, but could not run because dependencies were not installed: `vite: not found`. `npm ci --ignore-scripts` timed out in this environment. The available Node runtime is 22.16.0 while this project declares Node >=22.19.0.
- Browser E2E and live Cloudflare/D1 testing were not performed.

## Deployment

1. Use Node.js 22.19.0 or newer.
2. Extract the ZIP and run `npm ci`.
3. Run `npm test`, `npm run lint`, and `npm run build`.
4. No new database migration is required for the added fields because this project stores entity attributes in its existing JSON `data` column.
5. Deploy with `npm run deploy` using the existing Cloudflare Worker and D1 bindings.
6. Test with at least two bidder teams: sell/mark players unsold in round 1, start the unsold round, pause/resume, sell and re-auction an unsold player, reconnect bidder/spectator clients, then verify completion blocks until all squads meet the configured minimum.

## Important behavior

This is a normal, validated completion flow, not the previous force-end override. Minimum squad requirements are never bypassed by End Auction. Existing skipped players remain skipped; sold transactions and bid history are not rewritten when round 2 starts.
