# Dynamic Three Quick-Bid Cards

## Behavior

The active open-bidding console displays exactly three cards. Each card contains three amount buttons. Amounts are derived from the latest accepted high bid, or the player's base price before the first bid, and the room's configured `base_bid_increment`.

For reference amount `R` and increment `I`:
- Card 1: `R + 0I`, `R + 1I`, `R + 2I`
- Card 2: `R + 1I`, `R + 2I`, `R + 3I`
- Card 3: `R + 2I`, `R + 3I`, `R + 4I`

Amounts that are no longer legal (at or below the next minimum) or exceed the bidder's calculated purse/squad ceiling remain visible but disabled. This preserves the three-card layout without allowing an invalid bid.

## Server behavior

Quick-card submissions are exact amounts. The existing `placeBid` server function now rejects stale/invalid quick amounts instead of silently rounding them. The custom-bid path retains its existing configured-increment normalization. The existing D1 atomic room compare-and-swap plus bid insert remains the single write path; no duplicate API or table was introduced. A stale rejection returns the current minimum and the room refresh runs through the existing route action.

The existing server-authoritative 60-second deadline and accepted-bid-only 15-second late-window reset are unchanged. The timer deadline is only patched as part of a successful atomic bid write.

## Files changed

- `src/lib/bid-rules.js` — added `getQuickBidCards` shared calculation.
- `src/components/auction/BidConsole.jsx` — replaced the single row of three quick buttons with three cards containing three exact bid choices each.
- `src/lib/server-fns.js` — exact validation for quick-card bids; stale quick bids are rejected and returned with the latest minimum. Custom bid normalization remains intact.
- `tests/bid-rules.test.js` — added initial, consecutive-bid and non-default-increment card progression tests.

## Validation

- `node --test tests/bid-rules.test.js tests/auction-engine.test.js`: 18 tests passed.
- `node --check` passed for changed server/shared JavaScript modules.
- TypeScript JSX parser check passed for `BidConsole.jsx`.
- Full Vite production build and live Cloudflare multi-user testing were not run because this package archive does not include `node_modules` and dependencies were not installed in this environment.
