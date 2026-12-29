# AuctionPro build repair — TanStack Start server/client boundary

## Root cause
Client-reachable modules statically imported `src/lib/db.server.js`. TanStack Start's import-protection plugin correctly rejected this because the database module imports the Cloudflare Workers environment and must never enter the browser bundle.

The affected paths included:
- `src/lib/server-fns.js` → `src/lib/db.server.js`
- `src/lib/auth-middleware.js` → `src/lib/db.server.js`
- `src/lib/local-api.js` → `src/lib/db.server.js`

## Changes
1. Removed the static database import from `server-fns.js`. Database operations are reached through a `createServerOnlyFn` bridge that dynamically loads the database module only on the server.
2. Changed `auth-middleware.js` so database imports happen only inside `.server(...)` middleware callbacks. The client middleware still only reads the access token and forwards the Authorization header.
3. Changed `local-api.js` so each `createServerFn` handler dynamically imports only the database functions it needs. The client-facing module no longer statically imports the database implementation.
4. Kept `src/lib/db.server.js` unchanged; its D1 implementation and existing business logic are preserved.

## Verification
- `node --check` passed for all three modified JavaScript modules.
- A production `npm run build` could not be completed in this environment: dependency installation timed out, leaving Vite unavailable. The uploaded project declares Node `>=22.19.0`; this environment has Node `22.16.0`.
- Run the commands below in the deployment environment using Node 22.19 or newer:
  - `npm ci`
  - `npm run build`
  - `npm test`

## Deployment notes
No database migration or environment-variable change is part of this repair. Do not remove or rename `db.server.js`; it remains a server-only module.
