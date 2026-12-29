# Dynamic squad limits, bid ceiling, player cards and live analytics

## Squad requirements

Auction creation now accepts both:
- Minimum required squad size (mandatory to finish the auction)
- Maximum squad size (hard limit; stored in the legacy `squad_size` field for compatibility and also as `max_squad_size`)

The room stores `min_squad_size` and `max_squad_size` in its existing entity JSON data. Existing rooms without these properties continue to behave as fixed-size squads because both values fall back to `squad_size`.

The player pool capacity check is based on maximum squad size. Auction finalization is blocked until every bidder has at least the configured minimum squad size. Match simulation also validates the minimum squad size rather than requiring every team to have exactly the maximum.

## Automatic maximum bid

For each bidder and current player, the server calculates:

`maximum bid = remaining purse - sum of the cheapest base prices for the other mandatory slots still needed`

Only slots required to reach the minimum squad size are reserved. Optional slots between the minimum and maximum do not reduce the maximum bid. The current player is excluded from the reserve-player query. The value is recalculated from the bidder's current purse, squad count and remaining player pool whenever room state is requested and again on the server when a bid is placed.

## All-In

All-In is shown and accepted only when the bidder is purchasing the final player needed to reach the minimum squad size. The server enforces this independently of the UI. The All-In amount must exactly equal the calculated maximum affordable bid.

## Custom bid rounding

Custom amounts are rounded UP to the next valid increment relative to the current high bid (or the base price if no bid exists). Example: current bid 10, increment 5, typed amount 12 -> suggested/submitted amount 15. If the corrected amount exceeds the bidder's calculated ceiling, submission remains disabled. The server continues to reject uncorrected invalid amounts.

## Player lot card

The player lot card now gives role-sensitive key statistics stronger visual emphasis, with supporting statistics and performance category below.

## Live analytics

The auction room includes a shared analytics panel for bidders and spectators: live audience counts, sold/unsold/remaining pool, average sale price, squad completion, current lot bid activity, purse leaderboard and recent room events. Accepted open bids are now added to the room activity feed. Analytics refreshes with the existing room-state polling cycle (currently every five seconds).

Room state now fetches bidder-team records separately from the current viewer's spectator record. This avoids loading thousands of spectator rows just to render the bidder board; audience totals come from room counters.

## Database / deployment

No D1 migration is required. Room settings are persisted in the existing `AuctionRoom` entity JSON payload. Deploy the updated source files with the normal GitHub-to-Cloudflare deployment flow.

## Verification

- `node --check` passed for server-side modules.
- All 12 Node unit tests passed, including dynamic bid normalization and final-required-slot All-In rules.
- TypeScript JSX parser checks passed for all changed JSX files.
- A full Vite production build and live multi-device Cloudflare test were not completed in this environment. Live analytics use the existing five-second room polling; this is not a WebSocket load-test certification for thousands of concurrent viewers.
