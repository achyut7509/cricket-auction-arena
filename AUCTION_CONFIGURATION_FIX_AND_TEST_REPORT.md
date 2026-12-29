# Auction configuration fix and test report — 2026-12-29

## Implemented

1. **Squad-size validation alignment**
   - Create-auction UI minimum changed from 5 to 1 for both minimum and maximum squad size.
   - `createRoom` server validation now accepts integer squad sizes from 1 through 15 for `squadSize`, `minSquadSize`, and `maxSquadSize`.
   - Admin configuration validation now accepts squad sizes from 1 through 15.
   - Existing minimum-versus-maximum cross-check remains in place.
   - Pool sizing continues to use `maxBidders × maxSquadSize + reservePlayers`.

2. **Editable initial timer**
   - Initial open-bid timer is now editable for open auctions (5–120 seconds).
   - The saved `bid_timer_seconds` value is no longer overwritten with 60 seconds during room creation.
   - Every new open-bid lot uses the saved room timer.
   - Missing-deadline recovery uses the saved room timer as well.

3. **Editable reset-after-bid timer**
   - Reset-after-bid is now editable (3–120 seconds), including in open-bidding mode.
   - Every accepted open bid resets the timer to this configured duration unless it qualifies for the final-window rule.
   - Rejected bids do not reset the timer.

4. **Editable final-window timer**
   - Final-window threshold/duration is now editable (0–120 seconds).
   - A value of 0 disables the final-window override.
   - If an accepted bid arrives within the configured final window, the clock resets to that configured duration.

## Automated verification

- `node --test tests/*.test.js`: **48 passed, 0 failed**.
- `node --check` passed for `src/lib/bid-rules.js`, `src/lib/server-fns.js`, `src/lib/db.server.js`, and `src/lib/admin-fns.js`.
- Tests cover configured initial timer boundaries, reset-after-bid behavior, final-window behavior, zero disabling the final-window override, bidding increments, pool sizing, purse calculations, bidder holds, and player intelligence.

## Not verified in this environment

- Full Vite production build, ESLint, Playwright browser tests, and live Cloudflare D1/Worker integration were not run. Dependency installation (`npm ci`) timed out in this environment; the runtime Node version is 22.16.0 while the project and Wrangler require Node >=22.19.0.
- A real multi-user auction against the deployed Cloudflare Worker/D1 environment is still required before production deployment.

## Suggested manual smoke test

1. Create an open auction with minimum squad 3, maximum squad 4, 2 bidders, and 6 reserve players. Pool requirement should show 14.
2. Try minimum squad 5 and maximum squad 4. Creation must be blocked with the min/max validation message.
3. Set initial timer to 45 seconds and nominate a player. Each newly nominated lot should start at 45 seconds.
4. Set reset-after-bid to 12 seconds and final-window threshold/duration to 15 seconds. An accepted bid with more than 15 seconds remaining should reset to 12 seconds; an accepted bid with 15 seconds or less remaining should reset to 15 seconds.
5. Set final-window threshold/duration to 0. Accepted bids should then use the reset-after-bid duration only.
6. Confirm rejected, stale, unaffordable, and spectator bids do not change the timer.
7. Repeat with sealed mode and confirm the sealed lot duration remains controlled by the sealed timer.
