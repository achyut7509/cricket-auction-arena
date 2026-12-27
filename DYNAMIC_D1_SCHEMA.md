# Dynamic Cloudflare D1 schema fallback

The Worker now runs an idempotent schema bootstrap before authentication and entity operations.
It creates missing allow-listed `entity_*` tables with `CREATE TABLE IF NOT EXISTS`, adds missing
authentication columns after inspecting `PRAGMA table_info`, and backfills blank usernames from
email. Existing rows and tables are preserved.

This is a resilience fallback, not a replacement for migrations: keep `0007_dynamic_entity_schema.sql`
in the repository and apply migrations to the production D1 database. Runtime DDL requires the Worker
D1 binding to have permission to execute schema statements. If your deployment policy restricts runtime
DDL, apply the migration once from the D1 Console instead.

The entity table names are generated only from the fixed allow-list in `db.server.js`; user input is
never used as a SQL identifier. Database selection is still the configured D1 binding `DB`; this code
does not create a new Cloudflare D1 database resource or switch databases automatically.

## What is created automatically

- `users` and `sessions` base tables/columns are checked when auth operations run.
- Each allow-listed `entity_*` table is created lazily the first time that entity is read or written.
- This covers the application's entity allow-list, including `entity_auctionparticipant` and `entity_playermaster`.
- All CRUD, list/filter/count, update/delete, and bulk operations call the table guard before querying D1.

## Important Cloudflare limitation

A Worker cannot provision a brand-new Cloudflare D1 database resource or change the binding target at runtime.
The D1 database must exist and be attached to the Worker as `DB` in `wrangler.jsonc` / Cloudflare settings.
The fallback creates missing tables and compatible columns inside that already-bound database.
