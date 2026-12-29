# Cricket Auction Arena — correction report

## Implemented changes

### Dashboard and Squad Book
- Removed the Matches, Won/Lost, historical Purse Spent, and Recent Activity dashboard sections.
- Dashboard analytics are scoped to `AuctionParticipant` rows belonging to the authenticated user.
- Live auction cards show only that user's team, purse, squad capacity, slots, highest purchase, and current lot bid.
- Completed auctions are rendered in a separate section.
- Squad Book now lists each participating live auction separately and shows actual `TeamSquad` purchases and prices.
- Removed the previous response that exposed every participant team's purse details to the dashboard client.

### Pool validation
- Added `src/lib/auction-calculations.js` as a shared calculation module.
- Pool requirement is calculated as `(max bidders × squad capacity) + reserve players`.
- The create form shows required squad players, reserve players, total required pool, eligible players, and shortage.
- The backend rejects room creation before writing a room or pool records when eligible players are below the required pool.
- No player records are invented to fill a shortage.

### Purse and squad calculations
- Shared helper functions calculate purse totals, spent balance, remaining balance, squad capacity, remaining slots, and average purchase.
- Maximum affordable bid reserves the configured minimum player price for every squad slot remaining after the current purchase.
- Server-side bid checks continue to verify participant membership, squad capacity, auction status, and affordability.
- D1 atomic compare-and-swap bid insertion remains the authoritative concurrency guard.

### Bid increments
- Added host-selectable multiplier/tier and fixed increment modes.
- Multiplier mode uses the stored base increment and configured multiplier list.
- Fixed mode uses its own fixed increment and does not mix with multiplier settings.
- Suggested bid cards show each increment amount and the resulting bid amount.
- Flexible custom bids use the separately configured minimum custom increment.
- Server validation now validates normal bids against the actual configured tier values rather than treating every amount as a generic multiple of one tier.
- New increment settings are included in the public room snapshot so room clients use the same configuration.

## Files changed
- `src/routes/_authed/dashboard.jsx`
- `src/routes/_authed/create-auction.jsx`
- `src/components/auction/BidConsole.jsx`
- `src/lib/server-fns.js`
- `src/lib/bid-rules.js`
- `src/lib/auction-calculations.js` (new)
- `tests/bid-rules.test.js`

## Database migrations
No SQL migration was added. This project stores auction entities in the existing D1 entity `data` JSON payload, and the increment settings are saved as additional fields in the existing auction-room record. Existing records remain readable through backward-compatible defaults.

## Verification
- `npm test`: 37 tests passed.
- `node --check` passed for `src/lib/server-fns.js`, `src/lib/bid-rules.js`, and `src/lib/auction-calculations.js`.
- The build could not be run in this environment because dependency installation (`npm ci`) timed out. The package declares Node `>=22.19.0`, while this environment has Node `22.16.0`. A successful production build and browser/D1 integration test have therefore not been verified here.

## Run locally
Use Node.js 22.19 or newer.

```bash
npm ci
npm test
npm run dev
```

## Deploy
Configure the Cloudflare D1 binding and required Worker secrets using the existing `wrangler.jsonc` and `.env.example`, then run:

```bash
npm ci
npm test
npm run build
npm run deploy
```

No database reset is required. Do not run the initial schema scripts against an existing production database unless you have reviewed the current migration state and backup.
