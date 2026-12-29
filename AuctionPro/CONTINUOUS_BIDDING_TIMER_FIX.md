# Continuous bidding and timer correction

## Bidding
- The open-bid console now displays three large, continuously recalculated bid cards. With base bid 5 and increment 5, the first options are 5 / 10 / 15; after 5 is accepted they become 10 / 15 / 20.
- The custom amount field is shown directly below the cards. A non-conforming amount is rounded upward to the next legal step and the corrected value is shown before submission.
- Server-side bid processing rechecks the latest room state. If two bidders click from the same stale screen snapshot, the losing request retries against the latest high bid and advances the amount to the next valid increment, subject to the bidder's maximum affordable bid.
- Room updates now use an atomic D1 compare-and-swap on `lot_seq`; this replaces the prior read-then-write pseudo-lock that could accept competing updates from the same old version.
- Active bidders refresh room state every second; spectators retain a five-second refresh interval.

## Timer
- The lot keeps its original deadline for bids placed while more than 15 seconds remain. Early bids no longer reset or extend the clock.
- A valid bid received with 15 seconds or less remaining adds the configured `countdown_extension_seconds` to the existing deadline. With the default setting of 15 seconds, a bid at 10 seconds remaining moves the deadline out by 15 seconds.
- The same rule applies repeatedly: another accepted bid only adds time when the newly extended countdown again reaches its final 15 seconds.

## Deployment
Replace the complete project files in GitHub and deploy the Worker. No D1 schema migration is required; the atomic update uses the existing entity `data` JSON and `lot_seq` field.

## Verification
- `node --check` passed for server-side JavaScript files.
- TypeScript JSX parser checks passed for changed React files.
- 14 unit tests passed, including initial bid cards, dynamic bid options, custom bid rounding, and timer extension rules.
- A production Vite build and live multi-account Cloudflare D1 test were not run in this environment.
