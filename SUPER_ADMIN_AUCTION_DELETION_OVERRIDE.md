# Global Super Admin auction deletion override

## Changes

- `src/lib/db.server.js`: added `isGlobalSuperAdminAccount(userId)`, which re-reads the authenticated account from D1 and verifies the reserved username, reserved account email, and `GLOBAL_SUPER_ADMIN` role. The function does not trust frontend role state or a caller-supplied email.
- `src/lib/server-fns.js`: `deleteAuction` now authenticates first, verifies the canonical Super Admin identity directly against D1, and authorizes that identity before evaluating creator ownership. Non-admin users are evaluated as ordinary users and retain completed-auction creator-only deletion. The global auction list and deletion-audit endpoints also use the authoritative identity check. Deletion continues to close the room, broadcast a terminal event, stop its Durable Object alarm, and batch-delete auction-scoped records while retaining the deletion audit.
- `src/routes/_authed/rooms.jsx`: removed the frontend creator/status blockers for the Global Super Admin while retaining both restrictions for ordinary creators.
- `src/hooks/useRoomState.js` and `src/server.js`: participant-facing deletion notification and socket close reason now say `This auction has been deleted by the Super Admin.`
- `tests/super-admin-deletion.test.js`: added coverage for all lifecycle states and visibility values, ordinary-user denials, server identity verification, and frontend guard regression.

## Authorization policy

1. `requireUser` authenticates the session.
2. The server resolves the authenticated user ID against D1 and verifies the reserved Super Admin username, reserved account email, and role.
3. A verified Super Admin is authorized without checking auction creator, visibility, or status.
4. Everyone else must be the original creator and the auction must be completed.

## Verification

- `node --check src/lib/db.server.js`: passed.
- `node --check src/lib/server-fns.js`: passed.
- `node --check src/server.js`: passed.
- `npm test`: 73 passed, 0 failed.
- ZIP integrity: verified after packaging.
- Production build / browser E2E / live Cloudflare deletion: not run in this environment. Runtime Node is v22.16.0 while package.json requires >=22.19.0, and project dependencies are not installed.

No database migration is required.
