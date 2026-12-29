# Auction squad validation and editable timer configuration

## Changes

- Squad configuration accepts whole-number minimum and maximum sizes from 1 through 15. The server `createRoom` validator explicitly uses `.min(1)` for `squadSize`, `minSquadSize`, and `maxSquadSize`; the minimum squad size must not be forced to 5.
- The create-auction page validates the same 1–15 range and rejects a minimum greater than the maximum with a clear message.
- Initial open-bid timer is editable and accepts 1–600 seconds.
- Reset-after-accepted-bid timer is editable and accepts 1–600 seconds.
- Final-window reset is editable for open and sealed auction setups and accepts 0–600 seconds. Zero disables the final-window override.
- The server-side initial-deadline and accepted-bid deadline calculations now support the same timer range, rather than silently capping values at 120 seconds.
- Timer values are persisted in the room fields `bid_timer_seconds`, `reset_timer_seconds`, and `countdown_extension_seconds` and are used by the live auction timer logic.

## Example

With initial timer 180s, reset-after-bid 120s, and final-window reset 65s:

- A newly nominated player starts at 180s.
- A valid bid made with more than 65s remaining resets the clock to 120s.
- A valid bid made with 65s or less remaining resets the clock to 65s.
- A rejected bid does not reset the timer.

## Verification

- `npm test`: 48 tests passed, 0 failed.
- Added regression coverage for 180-second initial timer and 180/65-second reset behavior.
- Full Vite production build and browser/Cloudflare D1 end-to-end checks were not run because dependencies are not installed in this workspace and the available Node.js version is 22.16.0, below the package requirement of >=22.19.0.

## Deployment note for the reported `minSquadSize >= 5` error

The source in this archive already had a server-side minimum of 1, not 5. If the deployed site still returns a Zod error with `minimum: 5`, it is serving an older Worker/build or another deployment target. Deploy this updated archive to the same Cloudflare project/environment as the live site, then hard-refresh the page. Confirm the new Worker deployment is active before retrying room creation.
