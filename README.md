# Cricket Auction Arena — Base44-free edition

A self-hostable React 19 + TanStack Start cricket auction application. Base44 SDK, Base44 Vite plugin, Base44 authentication, Base44 entities, Base44 AI gateway, and Base44 deployment hooks have been removed from the runtime.

## Architecture

- UI: React 19, TanStack Start, Vite
- Backend: TanStack Start server functions
- Database: PostgreSQL via Cloudflare Hyperdrive
- Local development database: PostgreSQL configured through Wrangler's local Hyperdrive emulator
- Authentication: application-owned email/password accounts and database-backed sessions
- Deployment: Cloudflare Workers + Hyperdrive + PostgreSQL

Entity records use a PostgreSQL `JSONB` document to preserve existing fields. Authentication and session records have dedicated PostgreSQL columns.

## Requirements

- Node.js 22.19 or newer (required by the resolved Wrangler/Cloudflare toolchain)
- npm
- Cloudflare account only for hosted deployment

## Run locally (Windows PowerShell)

```powershell
npm install
```

Copy `.env.example` to the ignored `.env` file and set `DATABASE_URL` to the target database. Set `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` to the PostgreSQL database the local app should use; these can be different if you want an isolated local database. `DATABASE_URL` is used by the schema and migration scripts; Wrangler uses the Hyperdrive variable for local runtime connections.

```powershell
npm run db:init
npm run dev
```

Open the local URL printed by Vite.

## Migrate Cloudflare D1 to PostgreSQL

1. Authenticate Wrangler (`npx wrangler login`) and set `DATABASE_URL` to the target PostgreSQL URL in your local environment. Initialize its schema with `npm run db:init`.
2. Confirm that `wrangler.jsonc` points at the intended Cloudflare D1 database and that PostgreSQL is the intended destination.
3. Run the explicit import command:

   ```powershell
   npm run db:migrate:d1 -- --apply
   ```

Stop writes to the source application while importing. The importer reads application tables (`users`, `sessions`, and `entity_*`) from remote D1 and upserts records by `id` in PostgreSQL. It does not delete D1 data or clear PostgreSQL tables. Back up the destination first; duplicate unique values or incompatible schema will stop the import and report an error.

## Host login

The dedicated Host account is provisioned automatically on first successful login:

- Username: `host@123`
- On a fresh database, set `SUPER_ADMIN_PASSWORD` in the local Worker secrets (`.dev.vars`) before first login. For a deployed Worker, set it with `wrangler secret put SUPER_ADMIN_PASSWORD`.

The password is hashed into the user record at bootstrap. Migrated users keep their existing hash and must sign in with their existing password; changing the environment secret does not reset an existing account.

To reset the password of an existing `host@123` account, set `DATABASE_URL` to the same PostgreSQL database used by the deployed Worker and set `SUPER_ADMIN_PASSWORD` in your ignored `.env` file. Then run `npm run db:reset:super-admin -- --apply`. This updates only the exact `host@123` user and requires the explicit `--apply` flag.

The Host is sent directly to `/admin/players`. Player database operations are authorized by server-side role checks. Participants have no access to Host player-management server functions.

## Additional administrator

Create an account through `/register`. The first registered account is a normal user. Promote an account to administrator in local development with:

```powershell
psql $env:DATABASE_URL -c "UPDATE users SET role='admin' WHERE email='your-email@example.com'"
```

For hosted deployment, run the statement against the PostgreSQL database configured by Hyperdrive.

## Deploy to Cloudflare

1. Create a Hyperdrive configuration for PostgreSQL in the Cloudflare dashboard, then replace the local/generated `HYPERDRIVE` ID in `wrangler.jsonc` with its ID. Keep the connection string in Hyperdrive; do not commit it.
2. Apply the PostgreSQL schema from a trusted local shell with `DATABASE_URL` set:

   ```powershell
   npm run db:init
   ```

3. Authenticate Wrangler and deploy:

   ```powershell
   npx wrangler login
   npm run deploy
   ```

The existing D1 binding remains configured only as the source for the one-time import; application reads and writes use Hyperdrive/PostgreSQL. Durable Objects remain enabled for live-auction realtime events. Hyperdrive must point to a network-accessible PostgreSQL endpoint; a developer machine's `localhost` URL is only reachable when running locally. The Cloudflare free plan has request, storage, and compute quotas; it is not unlimited.

## Data model

The PostgreSQL migration creates JSONB-backed collections for the central PlayerMaster database, auction rooms, player pools, participants, bids, results, matches, platform settings, and application authentication.
Auction pools are built exclusively from Host-imported or Host-created player records. The application does not fetch external player data or generate a player pool automatically.

## Live auction roles and bidding

- Room members can join as a bidder or spectator.
- Bidder and spectator roles are stored in the auction participant record and enforced by server functions.
- Spectators receive live room snapshots but cannot place open or sealed bids.
- Room state is refreshed once per second by the live room client and reconstructed from persisted PostgreSQL state after reconnect.
- Auction rooms support configurable base increments, allowed multipliers, All-In bidding, bid timers and countdown extensions.
- Maximum affordable bids reserve purse for remaining mandatory squad slots before accepting a bid.

## Security notes

- New accounts are saved in PostgreSQL together with a login session, so registration signs the user in immediately. Passwords are PBKDF2-SHA-256 hashes with per-user salts and 100,000 iterations (the Cloudflare Workers Web Crypto limit).
- The default Host account is provisioned on its first login if it does not already exist. Existing accounts are not overwritten.
- Existing passwords hashed with 210,000 iterations cannot be verified by this Worker; those accounts must be reset or recreated after a safe data backup.
- Sessions are stored as SHA-256 token hashes in PostgreSQL and expire after 30 days.
- Admin-only write operations are checked on the server.
- Configure HTTPS on production; session cookies are marked Secure when served over HTTPS.
- Social login, MFA, email OTP, and email-based password reset were Base44-hosted services and are not silently simulated. They are disabled in this standalone edition until an independent provider is configured.

## Important migration note

Existing Base44-hosted data is not automatically copied. Export the entity data from the old Base44 app as JSON/CSV and import player/stat CSVs using the application's admin import workflow. Auction rooms, active sessions, bids, and match history require a structured export/import if they must be retained.

## Global Super Admin

The reserved `host@123` account receives the `GLOBAL_SUPER_ADMIN` role and the application-wide auction control center at `/admin/rooms`. See `GLOBAL_SUPER_ADMIN_IMPLEMENTATION_REPORT.md` and `SUPER_ADMIN_GLOBAL_ROOM_CONTROL.md` for authorization, private-room access, audit, termination and deployment details. Fresh databases must configure the `SUPER_ADMIN_PASSWORD` Worker secret before the first bootstrap login; existing accounts retain their stored password hash.
