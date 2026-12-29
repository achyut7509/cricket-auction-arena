# Force End Auction – Creator Override

Date: 2026-12-29

## Changes

- Added a dedicated `canForceEndAuction` authorization rule: only the immutable `created_by` account or `GLOBAL_SUPER_ADMIN` can force-end an auction.
- Assigned room hosts retain their existing host controls but do not receive the creator-only force-end override.
- Reworked the server-side `finalizeAuction` operation to accept pre-start, live, paused, held, and other non-terminal room states without squad-size, unsold-player, or completion validations.
- Uses an atomic room compare-and-swap transition to the existing terminal status `AUCTION_COMPLETED`; this is the application's existing completed-state value and avoids introducing an incompatible status enum.
- Stops the active timer and bidder hold, marks the current lot as ended, and prevents subsequent bids/nominations through existing server status checks.
- Does not rewrite `AuctionPlayerPool` statuses. Existing sold, unsold, available, and nominated player records remain unchanged by force-end.
- Preserves bids, squads, purse values, and auction history in an idempotently persisted `AuctionResult`.
- Publishes `auction_force_ended` through the existing room Durable Object and displays a real-time notification to connected room clients.
- Added a settlement ownership/status re-check and compare-and-swap final commit so a settlement that loses the race to force-end cannot overwrite the final room state.
- Exposes `canForceEnd` to the room UI. The button appears for creators and Global Super Admin only, including in the pre-start lobby.

## Verification

- `node --check src/lib/server-fns.js` — passed.
- `node --check src/lib/auction-calculations.js` — passed.
- `node --check src/hooks/useRoomState.js` — passed.
- `node --test tests/*.test.js` — 59 passed, 0 failed.

The automated suite includes creator/admin authorization checks, rejection of assigned-host/bidder/spectator force-end authority, lifecycle-independent authorization, and regression assertions that the force-end server path contains no minimum-squad validation and does not update player-pool statuses.

## Not verified in this environment

- Production Vite build and browser E2E tests were not run because the available Node.js runtime is 22.16.0 while this project declares Node.js >=22.19.0, and dependencies are not installed in this workspace.
- No production database or Cloudflare deployment was accessed or changed.
