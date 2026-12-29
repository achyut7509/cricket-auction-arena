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

## Follow-up Cloudflare request-lifecycle repair (2026-12-30)

A subsequent runtime warning reported that a promise created by a request was being resolved after that request ended. The root cause found in `src/lib/db.server.js` was module-global caching of in-flight D1 schema-initialization promises (`schemaReady` and `entitySchemaReady`). Cloudflare Workers can reuse module instances across requests, while D1 operations are tied to the request that started them. A later request could therefore reuse a promise whose originating request had already ended.

The repair removes cross-request promise caching. Database/schema readiness is now cached only as completed boolean/Set markers after all DDL awaits have succeeded. DDL uses `IF NOT EXISTS`; the existing duplicate-column handling remains in place to tolerate concurrent first-use initialization. Failed initialization does not mark the schema as ready, so a later request can retry.

Validation performed: `node --check src/lib/db.server.js` passed. A full Worker build and live Cloudflare request-lifecycle test have not been run in this environment. Do not enable `handle_cross_request_promise_resolution` as a substitute for this code fix.
