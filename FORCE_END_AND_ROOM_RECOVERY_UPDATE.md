# Cricket Auction Arena — Force-End Recovery Update

Date: 2026-12-29

## Changes made in this update

### Force-end backend
- Replaced the strict completion-validation branch in `finalizeAuction` with an explicit force-end path.
- The original creator and Global Super Admin remain the only roles authorized by `canForceEndAuction`.
- Force-end no longer checks minimum squad size, unsold-round eligibility, unprocessed player count, or active-lot completion.
- The terminal transition uses the existing `AUCTION_COMPLETED` status and room compare-and-swap operation, stops the lot timer and hold state, and invalidates stale room versions.
- Existing pool/player records, sold and unsold statuses, bids, squads, and purse balances are not rewritten by the force-end operation.
- Result persistence remains deterministic/idempotent, and the existing room realtime channel publishes `auction_force_ended`.

### Room UI
- Updated the confirmation text to explain that the operation stops bidding and preserves existing records without changing incomplete squads or remaining players.
- Updated success/error copy to identify the operation as force-end rather than validated completion.

### Existing room-render error
- The supplied source already has the `BidConsole` temporal-dead-zone correction: `holdActive` is declared before `closed` reads it. The reported minified error (`Cannot access 'oe' before initialization`) matches the historical bug described in `ROOM_RENDER_RUNTIME_FIX_2026-12-29.md`.

## Files modified
- `src/lib/server-fns.js`
- `src/routes/_authed/room.$code.jsx`
- `tests/auction-engine.test.js`
- `tests/unsold-auction.test.js`

## Automated verification
- `node --check src/lib/server-fns.js`: PASS
- `node --test tests/*.test.js`: PASS — 73 tests, 0 failures.
- ZIP integrity: to be checked after packaging.

## Not verified
- Vite production build and browser E2E were not completed. The available runtime is Node.js 22.16.0, below the project's declared Node.js >=22.19.0 requirement. Dependency installation timed out in this environment.
- No production Cloudflare account, D1 database, or deployed room was accessed. No live production data was changed.
- The 25-step acceptance matrix requiring real accounts and simultaneous browser sessions has not been run end-to-end.

## Deployment
1. Use Node.js 22.19 or newer.
2. Run `npm ci`.
3. Run `npm test` and `npm run build`.
4. Apply only migrations that are not already applied in the target D1 database; do not blindly rerun initial migrations on an existing production database.
5. Deploy through the existing Cloudflare Worker release process.
6. Verify the Super Admin bootstrap account and `GLOBAL_SUPER_ADMIN` role in the target D1 database before testing cross-owner administration.

This archive contains source changes only; it does not deploy or modify the live application.
