# Dashboard, timer and shared bidder-hold corrections

## Dashboard
- Replaced the dashboard tiles for Matches, Won/Lost and all-time Purse Spent with Completed Auctions, Live Auctions and Live Purse Spent.
- Completed counts include completed auction rooms the signed-in user hosted or joined.
- Live purse spent is calculated only from non-spectator teams in that user's live, paused or held rooms.
- The live auction monitor continues to show the player on block, current bid, leading team, countdown, total spend, sold count and per-team purse/squad details.

## Bid timer
- The host-configured open timer (5–120 seconds; e.g. 60, 80 or 100) is used for each newly opened player lot.
- An accepted bid with more than 15 seconds remaining preserves the exact existing deadline.
- An accepted bid with 15 seconds or less remaining adds exactly 15 seconds to the existing deadline. Repeated valid late bids each add another 15 seconds.
- The D1 atomic bid update is authoritative and normalizes legacy epoch-second deadlines before checking expiry, so the client cannot restart or shorten the timer.

## Bidder holds
- The host selects 0–3 shared holds during auction creation.
- Each hold pauses the current player auction for exactly 15 seconds and then resumes the remaining countdown automatically.
- Holds are shared across all participating teams for the current player. For example, with a limit of 3, Team A, Team B and Team D can each use one hold; a fourth request is rejected.
- The shared counter resets when the next player lot opens. The room compare-and-swap prevents simultaneous requests from exceeding the configured limit.

## Verification
- `node --test tests/*.test.js`: 31 tests passed.
- JavaScript server modules passed `node --check`.
- A production Vite build could not be run in this environment because dependency installation did not finish before the command timeout. The package requires Node.js >=22.19.0; the available runtime is Node.js 22.16.0.
