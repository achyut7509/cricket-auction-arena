# Auction bidding and room controls

## Open bid increments

The configured `base_bid_increment` is the single source of truth for the open auction.

- Before the first bid, quick bids are base price, base price + one increment, and base price + two increments.
- After a bid, quick bids are current high bid + one, + two, and + three increments.
- Typed and custom bids must be at least the next minimum and move from the current high bid (or initial base price) in exact multiples of the configured increment.
- The Worker validates every bid; client-side checks are only for usability.
- The affordability ceiling reserves the lowest base price for every remaining squad slot after the player currently being auctioned.

## Timer behavior

- The auction creator configures the extension added by a late bid.
- When 15 seconds or less remain, an accepted bid sets the deadline to server acceptance time + 15 seconds. Rejected bids do not change the deadline.
- Earlier bids never shorten the current deadline; the configured reset timer can extend it when needed.

## Bidder holds

The creator configures the number of holds each bidder receives and the duration of each hold. A bidder can use a hold while a lot is live. It pauses the room timer for everyone and resumes automatically after the configured duration. The creator/host can release the hold sooner.

## Auctioner controls and unsold round

The host/creator can pause, resume, and end the auction. Ending is explicit; finishing the first pass does not automatically complete the room. When auto-nomination is enabled and at least one team still needs players, the app automatically reopens the unsold players for one second-chance round after the first pool is exhausted. With auto-nomination disabled, the host can start the unsold round manually. Ending the auction marks every remaining non-sold player as unsold and records the result.

## Persistence

The added room and participant properties are stored in the existing entity JSON data records in D1. No SQL migration is required for these fields.

## Verification limits

The Worker JavaScript passed `node --check`; all JS/JSX files passed a TypeScript syntax parse; and the Node unit tests passed. A full Vite production build and live Cloudflare D1 / multi-user browser test were not run in this environment.
