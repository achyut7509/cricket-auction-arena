# Cricket Auction Arena — repair notes (2026-12-29)

## Scope of this repair

This is a source-level repair of the uploaded project. It is not a claim that the Cloudflare Worker or production D1 database has been changed.

## Changes made

- `src/lib/server-fns.js`
  - `finalizeAuction` now re-reads the Global Super Admin role from D1 using the authenticated session user ID before authorizing cross-owner force-end.
  - Assigned-host and original-creator authorization remains available.
  - Force-end metadata now records `force_end` rather than the stale `validated_completion` mode and no longer describes termination as being after minimum-squad validation.
  - Unsold players are shuffled with Worker crypto before each new round, while the source set remains restricted to rows whose persisted status is `unsold`.
  - Second-and-later round sold counts are no longer reset on every additional round.
- `src/lib/auction-calculations.js`
  - The shared completion policy no longer returns `blocked_incomplete_squads`; incomplete squads cannot prevent final completion.
  - When no available players or active lot remain, outstanding unsold players are offered as another round, including after earlier unsold rounds.
- `src/routes/_authed/room.$code.jsx`
  - Added a main-pool/unsold-round exhaustion summary showing pool counts and each bidder team's expenditure and remaining purse.
  - The first unsold-round action is labelled `START UNSOLD PLAYER AUCTION`.
- `src/server.js`
  - Bumped the build identifier to `2026-12-29-global-admin-force-end-unsold-r2` so a future deployment can be distinguished from the uploaded source's prior build.
- Tests updated to reflect the force-end authorization and the no-minimum-squad completion policy.

## Verification performed

- `npm test`: 75 tests passed, 0 failed.
- `node --check src/lib/auction-calculations.js`: passed.
- `node --check src/lib/server-fns.js`: passed.
- `node --check src/server.js`: passed.

## Not verified / deployment blockers

- The production site could not be reached from this execution environment; the version endpoint could not be fetched. Therefore the deployed build ID, production D1 role row, production authorization, database policies, and realtime behavior remain unverified.
- Dependency installation timed out. The environment runs Node `22.16.0`, while this project's `package.json` and current Wrangler dependencies require Node `>=22.19.0`. Consequently `vite build`, ESLint, and Playwright browser tests were not run.
- The existing tests are primarily unit and source-regression tests. They do not substitute for authenticated D1 integration tests or multi-browser production tests.
- The requested separate `END CURRENT ROUND` operation and full persisted lifecycle enum (`DRAFT`, `READY`, `LIVE`, `PAUSED`, `MAIN_POOL_EXHAUSTED`, `UNSOLD_ROUND_READY`, `UNSOLD_ROUND_LIVE`, `UNSOLD_ROUND_PAUSED`, `COMPLETED`, `CANCELLED`) were not added in this repair. Existing legacy statuses remain in place.

## Required deployment verification

Deploy this source using Node >=22.19.0 and the configured Cloudflare Worker/D1 environment, then query `/api/version` and confirm the build is `2026-12-29-global-admin-force-end-unsold-r2`. After deployment, test with the actual `host@123` Super Admin session and with non-admin bidder accounts. Do not run D1 migrations or delete production records without reviewing the target database and taking a backup.
