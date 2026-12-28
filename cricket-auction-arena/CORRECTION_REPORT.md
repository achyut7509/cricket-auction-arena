# Correction report: build 2026-12-28-squadbook-timer-holds-r6

## Root causes
| Issue | Cause |
|---|---|
| Live site shows old behaviour | The uploaded project failed `npm run build` (a plain export in `server-fns.js` pulled the server-only database module into the browser bundle), so it could not be deployed. The live dashboard (five old tiles, green accent) does not match this source. |
| Timer jumps to 15s on a 48/72/89s bid | Not present in the uploaded source's bid write; attributed to the older live build (not inspected). |
| Bid at a displayed "15s" added time | The clock rounds up, so "15s" meant 14.x seconds, and the server compared milliseconds. |
| Squad Book showed old data | It totalled every participation record of the user, including deleted auctions. |
| Screens out of step | Join, leave, skip and end sent no real-time message. Some writes replaced the whole record. |
| Possible double completion | "End auction" had no compare-and-swap. |

## Changes
**Backend**
- Timer: one rule (`getLotEndAfterBid`), used by the atomic bid write. 15s or more on the clock: unchanged. 14s or less: +15s.
- HOLD: stores status, start, expiry, player, team, user, used and remaining on the auction record. One resume function serves the alarm, page reads and the host.
- End, skip, pause and resume use compare-and-swap. Partial updates write only their own fields.
- HOLD refused for a full squad or an unaffordable next bid. Delete-auction crash (`creatorId`) fixed.
- Lot lifecycle moved to `auction-lifecycle.server.js`. No new API endpoints.

**Frontend**
- Dashboard: Completed and Live tiles; per-auction cards with base price, purchased players and squad progress.
- Squad Book: one auction at a time (My squad / All teams), on the dashboard and in the room.
- Create auction: Maximum holds per player is a 0 to 3 list, default 0.

**Database**: no schema change and no new migration.

## Modified files
- `src/components/auction/SquadBook.jsx` (new)
- `src/hooks/useRoomState.js`
- `src/lib/auction-lifecycle.server.js` (new)
- `src/lib/bid-rules.js`
- `src/lib/db.server.js`
- `src/lib/server-fns.js`
- `src/routes/_authed/create-auction.jsx`
- `src/routes/_authed/dashboard.jsx`
- `src/routes/_authed/room.$code.jsx`
- `src/server.js`
- `tests/bid-rules.test.js`

## Run locally (Node 22.19 or later)
    npm ci
    npm run db:init
    npm run dev          # http://localhost:5173

## Deploy
    npm ci
    npx wrangler login
    npm run deploy
Optional indexes from the earlier round (safe to repeat):

    npx wrangler d1 execute cricket-auction-db --remote --file=migrations/0008_dashboard_auction_indexes.sql

Then open `/api/version`; it must show the build id above. If Cloudflare deploys from a Git repository, push these files there instead.

## Test results (local Cloudflare runtime, three users, three auctions)
- Build passes; unit tests 33/33; live browser checks 33/33.
- Timer: starts 60/80/100s; bids at 89, 72, 48, 30, 16, 15 unchanged; 14, 10, 5, 1 add 15s; reload unchanged; sale recorded once.
- HOLD: simultaneous press counts once; teams A, B, D; fourth blocked; 0 disables; reload keeps expiry; resumes with all browsers closed; resets next player.
- Dashboard: two live auctions independent; Squad Book isolation; completed count; two simultaneous End clicks give one completion.

## Remaining issues and limits
- Not deployed or tested on your Cloudflare account. No load test.
- The auction-ending step in the test set squad sizes directly in the database to meet your minimum-squad rule.
- Delete auction fix was not clicked through.
- Sealed bidding was not exercised.
- If the server fails midway through recording a sale, the lot can stay "settling" (existing behaviour).
- The dashboard refreshes every 2s while you have a live auction, which adds D1 reads.
- The host can still release a hold early with "Release hold" (existing control).
- "Recent activity" still lists past events.
- Lint reports `WebSocketPair` as undefined; it is a Cloudflare built-in.

## Unrelated functionality
No pages were redesigned. Outside the four requests, only the fixes listed above were made.
