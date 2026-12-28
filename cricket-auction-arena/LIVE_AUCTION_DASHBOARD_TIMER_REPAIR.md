# Live auction, bid validation and dashboard repair

## Implemented in this source tree

- Open-lot deadlines continue to start at 60 seconds.
- Bids accepted with 15 seconds or less remaining now add 15,000 ms to the existing deadline. For example, 3 seconds remaining becomes 18 seconds; it does not reset to 15 seconds. Each later accepted bid in the final 15-second window adds another 15 seconds.
- Bids accepted with more than 15 seconds remaining do not change the deadline.
- The extension decision remains in the existing atomic D1 bid write (`atomicPlaceBid`); no duplicate timer or bid API was added.
- The active open-bidding component already contains exactly three dynamic quick-bid cards and the custom-bid field. It does not render the legacy `Suggested Bids` / `ALL-IN` row shown in the supplied screenshot. The screenshot therefore reflects a different/older deployed frontend build than this uploaded archive.
- Added a regression test for the exact example: current bid ₹5, increment ₹5, next minimum ₹10; ₹10 validates successfully.
- Dashboard data now includes live-room team purse spent/remaining, squad count, current lot, current bid, leading team, sold count and team count. Dashboard refreshes every five seconds while open.

## Important production caveat

This archive does not include live Cloudflare credentials or the production D1 row. It is not possible to verify which Worker revision is currently deployed or inspect the actual room's `base_bid_increment`, `current_high_bid`, and `lot_ends_at` values from this local source review. The screenshot's legacy controls are evidence that the current production page is not serving the active `BidConsole` code in this archive. Deploy this updated archive before testing the fix; if ₹10 is still rejected afterward, capture the room's D1 JSON row and the `auction_bid_rejected` Worker log entry for the exact request.

## Validation

- `node --test tests/*.test.js`: 30 passed, 0 failed.
- `node --check` passed for `src/server.js`, `src/lib/server-fns.js`, `src/lib/db.server.js`, and `src/lib/bid-rules.js`.
- Full Vite production build and Cloudflare deployment were not run in this environment (installed Node is v22.16.0 while package.json requires >=22.19.0; dependencies and Cloudflare credentials are not available here).
