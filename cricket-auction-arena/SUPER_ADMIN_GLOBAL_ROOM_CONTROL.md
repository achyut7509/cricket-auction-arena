# Super Admin — Global Auction Room Control

## Account
- Super Admin username: `host@123`
- The account is created/validated by the existing host login bootstrap in `src/lib/db.server.js` and receives the `host` role.
- Sign in with the host account and open **Admin → Rooms** (`/admin/rooms`).

## Permissions
- Host-role Super Admin and platform admins can list every non-deleted room, regardless of public/private visibility or creator.
- Super Admin can permanently delete waiting, ready, live, paused, held, completed, and cancelled auctions.
- Active-room deletion broadcasts a room update to connected clients before the room and its auction-scoped records are removed.
- Deletion audit records preserve the actor, role, reason, prior status, and prior visibility.
- Global player master data and player tournament statistics are not removed with a room.
- Ordinary users retain creator-only deletion of completed auctions; they cannot delete active rooms or another user's room.

## Verification
- Regression tests cover host deletion across public/private visibility and all supported lifecycle states.
- `npm test`: 51 tests passed.
- Production build could not be verified in this environment: the installed Node runtime is v22.16.0, below the project's declared Node >=22.19.0 requirement, and dependency installation did not complete.
