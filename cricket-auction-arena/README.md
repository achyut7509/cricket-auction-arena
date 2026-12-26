# Cricket Auction Arena — Base44-free edition

A self-hostable React 19 + TanStack Start cricket auction application. Base44 SDK, Base44 Vite plugin, Base44 authentication, Base44 entities, Base44 AI gateway, and Base44 deployment hooks have been removed from the runtime.

## Architecture

- UI: React 19, TanStack Start, Vite
- Backend: TanStack Start server functions
- Database: Cloudflare D1 (SQLite-compatible)
- Local development database: Wrangler's local D1 SQLite database
- Authentication: application-owned email/password accounts and database-backed sessions
- Deployment: Cloudflare Workers + D1

The D1 database uses a JSON document per entity row to preserve the existing entity fields and avoid destructive schema assumptions. Entity data is indexed by entity id and timestamps. The migration creates the existing entity collections.

## Requirements

- Node.js 22.19 or newer (required by the resolved Wrangler/Cloudflare toolchain)
- npm
- Cloudflare account only for hosted deployment

## Run locally (Windows PowerShell)

```powershell
npm install
npm run db:init
npm run dev
```

Open the local URL printed by Vite. The Wrangler Cloudflare Vite plugin uses a local SQLite-backed D1 database; no Base44 login or cloud service is needed for local development. Local database files are stored under `.wrangler/state` and are ignored by Git.

## Host login

The dedicated Host account is provisioned automatically on first successful login:

- Username: `host@123`
- Password: `host@123456`

The Host is sent directly to `/admin/players`. Player database operations are authorized by server-side role checks. Participants have no access to Host player-management server functions.

## Additional administrator

Create an account through `/register`. The first registered account is a normal user. Promote an account to administrator in local development with:

```powershell
npx wrangler d1 execute cricket-auction-db --local --command "UPDATE users SET role='admin' WHERE email='your-email@example.com'"
```

For hosted deployment, use the same command with `--remote` after applying the remote migration.

## Deploy to Cloudflare

1. Create a D1 database:

   ```powershell
   npx wrangler d1 create cricket-auction-db
   ```

2. Copy the returned `database_id` into `wrangler.jsonc` (replace the placeholder).
3. Apply the schema remotely:

   ```powershell
   npm run db:init:remote
   ```

4. Authenticate Wrangler and deploy:

   ```powershell
   npx wrangler login
   npm run deploy
   ```

The deployed Worker uses the same D1 binding and schema as local development. If the app reports `D1_ERROR: no such table: users`, confirm that `database_id` in `wrangler.jsonc` is the real ID returned by `wrangler d1 create`, then run `npm run db:init:remote` from this project folder. This command now also applies `0005_auth_tables_repair.sql`, which safely creates the authentication tables if they are missing. After it succeeds, deploy again with `npm run deploy`.

If the app reports `Pbkdf2 failed: iteration counts above 100000 are not supported`, this release changes new password hashes to the Cloudflare-supported maximum of 100,000 iterations. Since a database missing the `users` table cannot contain the app's existing user records, the Host account will be provisioned on its first successful login after the schema migration. Existing accounts in a different/older database that already contain 210,000-iteration hashes cannot be verified by this Worker; do not simply change the iteration count on those stored hashes. Migrate/reset those accounts from an environment that can verify the old hashes, or use a clean D1 database.

The Cloudflare free plan has request, storage, and compute quotas; it is not unlimited. Load-test expected bidder/spectator concurrency before a public event.

## Data model

The migration creates collections for the central PlayerMaster database, auction rooms, player pools, participants, bids, results, matches, platform settings, and application authentication.
Auction pools are built exclusively from Host-imported or Host-created player records. The application does not fetch external player data or generate a player pool automatically.

## Live auction roles and bidding

- Room members can join as a bidder or spectator.
- Bidder and spectator roles are stored in the auction participant record and enforced by server functions.
- Spectators receive live room snapshots but cannot place open or sealed bids.
- Room state is refreshed once per second by the live room client and reconstructed from persisted D1 state after reconnect.
- Auction rooms support configurable base increments, allowed multipliers, All-In bidding, bid timers and countdown extensions.
- Maximum affordable bids reserve purse for remaining mandatory squad slots before accepting a bid.

## Security notes

- Passwords are PBKDF2-SHA-256 hashes with per-user salts and 100,000 iterations (the Cloudflare Workers Web Crypto limit used by this app).
- Sessions are stored as SHA-256 token hashes and expire after 30 days.
- Admin-only write operations are checked on the server.
- Configure HTTPS on production; session cookies are marked Secure when served over HTTPS.
- Social login, MFA, email OTP, and email-based password reset were Base44-hosted services and are not silently simulated. They are disabled in this standalone edition until an independent provider is configured.

## Important migration note

Existing Base44-hosted data is not automatically copied. Export the entity data from the old Base44 app as JSON/CSV and import player/stat CSVs using the application's admin import workflow. Auction rooms, active sessions, bids, and match history require a structured export/import if they must be retained.
