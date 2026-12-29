# Advanced Player Intelligence – Implementation Notes

## Scope

This update builds on the supplied Cricket Auction Arena project. It does not add a Player Role column or use a role label to calculate player scores. All intelligence is derived from the existing player-statistics columns and current auction records.

## Central engine

`src/lib/player-intelligence.js` is the shared role-free calculation module. It is used by the auction-pool scoring path and the live analytics interface.

### Statistical dimensions

All player metrics are converted to relative percentile scores within the current auction's frozen player pool. Lower-is-better percentiles are used for bowling average, economy, bowling strike rate, ducks and runs conceded in best bowling figures. Missing values are excluded from that metric's weighted average rather than treated as zero.

- **Batting strength:** Runs 20%, batting average 20%, batting strike rate 15%, 50s 10%, 30s 5%, highest score 5%, fours 5%, sixes 10%, not-outs 5%, ducks penalty 5%.
- **Bowling strength:** Wickets 25%, bowling average 15%, economy 15%, bowling strike rate 15%, three-wicket hauls 10%, five-wicket hauls 15%, best bowling figures 5% split between wickets and runs conceded.
- **Consistency:** Batting average 30%, 30s 15%, 50s 20%, ducks 20%, not-outs 15%.
- **Power hitting:** Strike rate 30%, sixes 25%, fours 15%, highest score 15%, runs 15%.
- **Bowling impact:** Wickets 35%, three-wicket hauls 20%, five-wicket hauls 25%, bowling strike rate 10%, best figures 10% split between wickets and runs conceded.
- **Bowling economy:** Economy 50%, bowling average 25%, bowling strike rate 25%.
- **Leadership:** Captaincy win percentage is multiplied by a sample-confidence factor capped at 20 captaincy matches. One match at 100% therefore does not receive full confidence.

The combined statistical score is the mean of the dimensions with available evidence. The confidence/coverage indicator communicates how much of the score is supported by source data. It is not a claim about matches played or statistical exposure: the provided schema has no matches, innings or balls-faced columns.

## Descriptive profiles

Players may have multiple descriptive profiles, including Batting-Dominant, Consistent Run Scorer, Power-Hitting Profile, Bowling-Dominant, Wicket-Taking Profile, Economical Bowling Profile and Dual-Strength Contributor. Players with insufficient source metrics are labelled Insufficient Statistical Evidence. The engine does not infer wicketkeeping ability or a playing position.

## Auction pool data preservation

The room-creation snapshot now carries the available source fields into `AuctionPlayerPool`: not-outs, runs, highest score, batting average, batting strike rate, 30s, 50s, fours, sixes, ducks, wickets, best bowling figures, three/five-wicket hauls, economy, bowling strike rate, bowling average, captaincy matches and captaincy win percentage. Missing source values remain null. Existing host/imported base prices remain authoritative.

`computePool` now uses the same role-free intelligence service for batting, bowling and overall performance scores. The score does not change based on an optional `playing_role` field.

## Strategic analytics

- **Player Scarcity Index:** counts available/nominated players meeting statistical profile thresholds and compares them with the number of teams whose corresponding squad dimension is below the configured strength threshold. Sold and unavailable players are excluded.
- **Squad Strength Radar:** averages the seven statistical dimensions across a team's actual purchased player snapshots. Missing dimensions remain unavailable instead of being rendered as measured zero performance.
- **Purse Survival Predictor:** calculates remaining purse, remaining slots, minimum reserve, strategic budget, maximum affordable next bid, affordable pool count and 1x/1.25x/1.5x/2x base-price scenarios.
- **Player Alternative Finder:** compares normalized dimension scores and returns up to three available players with the closest statistical profile. Base-price difference is shown separately and is not used as the only similarity criterion.
- **Auction Market Tracker:** calculates average, median, highest and lowest actual sold prices, comparable-player averages, base-to-final price ratio, profile-level average prices and a sold-player price chart. Comparable-price warnings require at least two comparable purchases and are labelled low confidence for small samples.
- **Team recommendations:** rank affordable players by statistical fit to the team's weaker dimensions and price efficiency.
- **Squad combinations:** use a bounded beam search over eligible players, with balanced, batting-dominant and bowling-dominant scoring weights plus additional weight for dimensions in which the current team is weak. Existing purchases are shown separately and are not re-purchased by the optimizer.
- **Strategic Bid Assistant:** derives next minimum from the existing shared bid increment rule and caps every recommendation at the team's maximum affordable bid while preserving minimum-price reserves. Suggested amounts are snapped relative to the current accepted bid so they follow the configured increment.

All recommendations are estimates, not predictions or automatic bids. Auction bid validation remains in the existing backend bidding engine.

## Live updates and permissions

The analytics component consumes the room snapshot's existing `analyticsData` (`playerPool`, `teamSquads`, `bidHistory`). It therefore follows the existing room-state signature/event refresh path rather than introducing a new polling loop. The server snapshot already removes user IDs from squad player objects and only returns public bidder names/teams and bid data. Spectators remain read-only because this feature adds no mutation controls.

For a bidder, the analytics selector defaults to that bidder's own team. Spectators and hosts can inspect public team comparisons and select a team for public analysis.

## Database migrations

No new D1 table or SQL migration is required. The existing entity-backed D1 storage accepts the additional fields in auction-pool JSON snapshots. New auctions persist the full available-statistics snapshot. Historical auctions are not backfilled; their intelligence is limited to whatever statistics their existing snapshots contain.

## Modified files

- `src/lib/player-intelligence.js` – centralized statistical scoring, profiles, scarcity, purse, alternatives, market, optimizer and bid strategy.
- `src/lib/auction-engine.server.js` – role-free shared scoring for pool performance and derived prices.
- `src/lib/server-fns.js` – preserve source statistic columns and nulls in auction snapshots.
- `src/components/auction/LiveAnalytics.jsx` – complete role-free live analytics interface, charts, comparisons and recommendations.
- `src/components/auction/PlayerLotCard.jsx` – display actual available statistics without implying a playing role.
- `src/lib/match-sim.server.js` – select bowling candidates using recorded bowling metrics/scores rather than role labels.
- `src/routes/_authed/room.$code.jsx` – pass authenticated participant context for own-team analytics.
- `tests/player-intelligence.test.js` – new intelligence calculation tests.
- `tests/auction-engine.test.js` – role-independence regression test.

## Verification

- Automated Node test suite: **54 passed, 0 failed**.
- TypeScript compiler parser/transpilation syntax checks: passed for modified JSX/JS modules.
- Vite production build: not completed. `npm ci` timed out before installing Vite. The current environment uses Node 22.16.0 while `package.json` declares Node >=22.19.0. Run dependency installation and build with Node 22.19 or newer before deployment.
- Live Cloudflare D1 multi-user verification: not performed in this environment.

## Run and deploy

Use Node.js 22.19 or newer:

```bash
npm ci
npm test
npm run build
npm run dev
```

After configuring the existing Cloudflare account, D1 binding and environment variables:

```bash
npm run deploy
```

No migration command is needed for this update.
