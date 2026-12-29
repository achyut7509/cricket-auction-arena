# Global Super Admin — Application-wide control

## Identity and authentication
- Reserved login identifier: `host@123`.
- Immutable database role: `GLOBAL_SUPER_ADMIN`.
- The reserved identity is bound to the bootstrap database row (`username=host@123`, `email=host@local.invalid`); registration cannot claim the reserved identifier.
- Existing legacy bootstrap rows are promoted in place at schema initialization. The role is read from the authenticated D1 user row on every server request.
- Fresh databases must set `SUPER_ADMIN_PASSWORD` in the Cloudflare Worker environment before first bootstrap. Existing installations continue using the password hash already stored for the reserved account. Do not use a weak/default password in production.

## Global dashboard
- `/admin/rooms` is the dedicated Global Super Admin control center.
- It reads the complete auction collection, independent of creator, visibility and lifecycle state, and shows registered-user and auction totals.
- Search, visibility/status filters, sorting and pagination operate on database-backed records.
- A single authenticated `/api/admin/live` WebSocket receives invalidation-only events through the existing Durable Object namespace. Dashboard refresh falls back to a bounded 15-second refresh only while the socket is disconnected.
- Private room contents are not included in the global event; the event only triggers a server-authorized refresh.

## Authorization
- Global listing, audit history and global deletion require `GLOBAL_SUPER_ADMIN` on the authenticated D1 user record.
- The private-room WebSocket and room-detail server functions grant global access only to `GLOBAL_SUPER_ADMIN`; ordinary admins and users do not inherit private-room visibility.
- Ordinary users retain their existing invitation and participant access. Creators retain only their existing completed-auction self-delete permission.
- The legacy `host` role and ordinary `admin` role do not receive global deletion privileges.

## Administrative termination and audit
- The room is first persisted as `DELETED`, immediately blocking new bids.
- The existing per-room Durable Object receives `auction-terminated`, clears its alarm, notifies connected clients and closes their sockets.
- The room and auction-scoped entities are then removed in the existing D1 batch. Global player master data is retained.
- The audit record preserves administrator identity, role, auction ID/name, previous status/visibility, reason and timestamp.

## Deployment
1. Set `SUPER_ADMIN_PASSWORD` as a Worker secret/environment variable for a fresh database bootstrap.
2. Apply `migrations/0008_global_super_admin_role.sql` to the production D1 database (the runtime bootstrap also performs the idempotent promotion).
3. Deploy the updated Worker and frontend together so `/api/admin/live` and the dashboard client are both available.
4. Verify with one Super Admin and at least two ordinary accounts, including a private-room invitation test.

## Verification status
- Node unit tests: see the implementation report generated with this archive.
- Production build, browser E2E, remote D1 migration and live Durable Object delivery require Node >=22.19, dependencies and the production Cloudflare environment; they are not claimed as verified by local unit tests.
