# Build fix and verification (build 2026-12-28-build-fix-timer-holds-r5)

## Why earlier corrections did not appear
`npm run build` failed: `server-fns.js` exported a plain function (`settleExpiredRoom`), which kept the
server-only `db.server` import in the browser bundle. `npm run deploy` stops at a failed build.
The lot lifecycle now lives in `src/lib/auction-lifecycle.server.js`.

## Other fixes
- Screens did not update when teams joined/left, or when a lot was skipped or the auction ended.
- Partial record updates rewrote the whole record and could undo a concurrent bid or HOLD.
- Pause/resume now use compare-and-swap, so a bid at the same moment is not lost.
- HOLD is refused for a full squad or a team that cannot afford the next bid.
- Deleting an auction threw `creatorId is not defined`.
- Dashboard: removed "Best team" (match wins); lobby leavers are not counted as completed.

## Verified locally (vite dev, local D1 and Durable Object, three browser users)
80s start; bids at 72/48/30/16s keep the deadline; bid at 9s adds 15s; refresh; simultaneous HOLD and
late bids; 3 holds then blocked; reset on next player; pause/resume; completed count; purse spent after a sale.
`npm run build` passes; `npm test` 32/32. Not deployed to Cloudflare.

## Deploy
Node 22.19 or later: `npm ci`, then `npm run deploy`. `/api/version` must show the build id above.
