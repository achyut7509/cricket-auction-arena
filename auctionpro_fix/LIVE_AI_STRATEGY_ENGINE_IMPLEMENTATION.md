# Live AI Auction Strategy Engine

## Implementation

- Replaced the previous large intelligence presentation with a compact right-side drawer and four mobile-first tabs: Overview, Team Picks, Player Value, and Bid Advisor.
- Added `src/lib/auction-intelligence-engine.js`, a deterministic calculation layer built from the room snapshot, participant purse values, confirmed team squad purchase records, player pool, and bid history already delivered by `getRoomState`.
- Reuses the existing room polling/BroadcastChannel/WebSocket refresh path. No new real-time connection or database schema was added.
- The drawer recalculates from updated `analyticsData` props and does not mutate auction state or call bidding actions.

## Calculation notes

- Confirmed spent is summed from team squad purchase prices; remaining purse uses the latest participant `purse_remaining` when present, otherwise initial purse less confirmed squad purchases.
- Remaining slots derive from the actual team squad row count and configured maximum squad size.
- Player recommendations are restricted to players whose current pool status is `available` or `nominated`, excluding sold/assigned records.
- Recommendation weights default to role need 30%, statistical quality 25%, affordability 20%, combination fit 15%, and value 10%. Missing components are omitted and remaining weights renormalised.
- Role need is relative to the observed average composition of participating squads; it is not presented as an auction rule or a fixed minimum squad quota.
- Player quality uses the existing percentile-based `playerIntelligence` calculations. Value rankings require both recorded quality and comparable sold-player prices for the same role; otherwise value is withheld.
- Bid advice is advisory only and capped at the team's remaining purse after reserving the configured minimum price for its other open slots. The actual auction bid validation remains untouched.
- Overseas counts are shown only where nationality/country is recorded. No overseas restriction is inferred because this room schema does not expose an overseas cap.

## Verification

- Added four focused engine tests covering availability filtering, purse/slot calculations, advisory bid caps, and empty data.
- `node --test tests/auction-intelligence-engine.test.js` passed (4/4).
- Full lint/build could not be run in this environment: dependencies were not present and `npm ci` timed out. Runtime Node is v22.16.0 while the repository requires Node >=22.19.0.
