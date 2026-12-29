# AuctionPro bidding turn-order repair

## Implemented
- Team identity is normalized case-insensitively and whitespace-insensitively.
- A team cannot place two consecutive accepted open bids on the same lot, including when two participant logins use the same team name.
- A participant cannot evade the turn rule by changing the team label during the same lot.
- A different team may bid, after which the earlier team may bid again (A, B, A, D, A).
- The rule is checked in the server handler and repeated in the D1 atomic compare-and-swap update.
- The BidConsole disables bid controls while the current team is the leading team.
- Bid timer extension/reset remains inside the atomic accepted-bid write; rejected requests do not update the room deadline.
- Existing bid amount/increment, purse, all-in, idempotency, and lot-version validation remain in place.

## Validation
- `node --test tests/*.test.js`: 90 passed, 0 failed.
- `node --check` passed for the changed server-side JavaScript modules.
- A production Vite build was not run: dependencies are not installed in this environment, and the available Node runtime is 22.16.0 while package.json requires >=22.19.0.

## Cloudflare request-lifecycle warning
The supplied warning does not include a Worker stack trace identifying the promise origin. This patch does not claim to resolve that separate End Auction runtime warning. Do not enable `handle_cross_request_promise_resolution` as a substitute for locating the originating async operation. Capture the complete Cloudflare invocation log/stack for that warning to identify the exact promise source.
