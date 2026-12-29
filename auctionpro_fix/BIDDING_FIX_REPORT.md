# Consecutive Team Bidding Fix

## Result

The existing bidding flow now enforces a successful-bid turn rule: the team that placed the latest accepted bid cannot submit another successful bid until a different team wins a bid. A previous bidder becomes eligible immediately after a different team's bid is committed.

## Implementation

- `src/lib/bid-rules.js`: adds normalized team identity and shared same-team comparison. Team names are normalized for Unicode compatibility, case, and whitespace; participant ID is also checked as a defensive identity guard.
- `src/lib/server-fns.js`: checks the current winning team before bid validation/commit and returns the requested message: **“Your team cannot bid twice consecutively. Wait for another team to place a bid.”** On a successful bid, it stores `current_high_bidder_team_key`. New-lot and cleared-lot transitions clear this key.
- `src/lib/db.server.js`: repeats participant/team turn checks in the existing D1 compare-and-swap update, in the same atomic batch that updates the room and inserts the bid. Concurrent submissions cannot both commit against the same room version. The room deadline and last bidder change only in that successful update.
- `src/components/auction/BidConsole.jsx`: disables the bid controls when the current leading bidder belongs to the viewer's team; backend validation remains authoritative.
- `tests/continuous-bidding-turn-order.test.js`: covers normalized team identity, alternating team eligibility, backend guard, atomic database guard, UI state, timer safety, and reset behavior.

## Existing behavior preserved

The existing increment/minimum-bid validation, purse cap, bid idempotency, timer reset/anti-sniping logic, bid history, and realtime room update path remain in the existing bidding flow. Rejected requests do not reach the atomic room update, so they do not modify the high bid, last successful team, bid log, or timer.

## Verification

- `node --test tests/*.test.js`: **90 passed, 0 failed**.
- `node --check` passed for `src/lib/bid-rules.js`, `src/lib/server-fns.js`, and `src/lib/db.server.js`.
- Production build could not be executed in this environment: `npm run build` reports `vite: not found` because project dependencies are not installed. Therefore a successful production build is not claimed. Install dependencies with the lockfile and run `npm run build` in the deployment environment before release.
