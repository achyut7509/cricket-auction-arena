# Cricket Auction Arena — Local PostgreSQL

A self-hostable React 19 + TanStack Start cricket auction application. Base44 SDK, Base44 Vite plugin, Base44 authentication, Base44 entities, Base44 AI gateway, and Base44 deployment hooks have been removed from the runtime.

## Architecture

- UI: React 19, TanStack Start, Vite
- Backend: TanStack Start server functions
- Primary database: PostgreSQL on the owner's Windows machine
- Local development: direct PostgreSQL connection through Wrangler's local Hyperdrive emulator
- Production: Cloudflare Workers → Hyperdrive → Workers VPC TCP service → Cloudflare Tunnel → Windows PostgreSQL
- Authentication: application-owned email/password accounts and database-backed sessions
- Deployment: Cloudflare Workers + Hyperdrive + Workers VPC (beta)

Entity records use a PostgreSQL `JSONB` document to preserve existing fields. Authentication and session records have dedicated PostgreSQL columns.
Relationships between entity records remain in their existing JSON fields; this schema does not invent relational foreign keys that were not present in the D1 model.

## Requirements

- Node.js 22.19 or newer (required by the resolved Wrangler/Cloudflare toolchain)
- npm
- PostgreSQL on Windows, listening on local port `5433`
- Cloudflare account and a continuously running `cloudflared` tunnel for production

## Run locally (Windows PowerShell)

```powershell
npm install
Copy-Item .env.example .env
Copy-Item .dev.vars.example .dev.vars
notepad .env
notepad .dev.vars
```

Edit these files locally; never commit them or paste their contents into chat. Set `DATABASE_URL` to the local owner connection and use a URL-safe generated password for `APP_DB_PASSWORD`. `APP_DATABASE_URL` and `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` must use the restricted application role, not the PostgreSQL owner. `DATABASE_URL` is used by migrations, backups, and import scripts; Wrangler uses the `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` variable for application queries. For local first-login bootstrap, put the same `SUPER_ADMIN_PASSWORD` in `.dev.vars`; the `.env` copy is used by the reset script.

```powershell
npm run db:backup:schema
npm run db:init
npm run db:role:provision -- --apply
npm run db:check
npm run dev
```

Open the local URL printed by Vite.

`db:check` verifies the restricted app role connects to `cricket-auction-arena` on port `5433`, that the core auth tables exist, and that the role has no elevated PostgreSQL attributes.
`db:backup:schema` writes an ignored SQL schema dump under `.backups`. Use `npm run db:backup:full` for a full custom-format data backup. The scripts use `pg_dump` from `PATH` or a standard Windows PostgreSQL installation; set `PG_DUMP_PATH` if it is installed elsewhere. Restore a full custom-format backup through pgAdmin into a separate empty database first; do not select options that drop existing objects.

## Migrate Cloudflare D1 to PostgreSQL

1. Stop application writes to D1. Back up the local PostgreSQL database with `npm run db:backup:full`.
2. Authenticate Wrangler (`npx wrangler login`) and set `DATABASE_URL` to the local PostgreSQL owner connection in `.env`.
3. Initialize the PostgreSQL schema and import D1:

   ```powershell
   npm run db:init
   npm run db:migrate:d1 -- --apply
   ```

The importer reads every non-system D1 table and supports `users`, `sessions`, and `entity_*`. It upserts by ID, reports source/destination counts, verifies imported IDs, and does not delete source records or clear PostgreSQL tables. Unsupported tables or incompatible schemas stop the import instead of being silently skipped. Resolve any reported unsupported table before cutover.

After import, reset the reserved Host password if needed and provision the restricted app role:

```powershell
npm run db:reset:super-admin -- --apply
npm run db:role:provision -- --apply
```

Keep the D1 binding until counts and IDs are verified. It is not used by application runtime; it exists only for this one-time source import.

## Host login

The dedicated Host account is provisioned automatically on first successful login:

- Username: `host@123`
- On a fresh database, set `SUPER_ADMIN_PASSWORD` in the local Worker secrets (`.dev.vars`) before first login. For a deployed Worker, set it with `wrangler secret put SUPER_ADMIN_PASSWORD`.

The password is hashed into the PostgreSQL user record at bootstrap. Migrated users keep their existing hash and must sign in with their existing password; changing the environment secret does not reset an existing account.

To reset the password of an existing `host@123` account, set `DATABASE_URL` to the local PostgreSQL database used by Hyperdrive and set `SUPER_ADMIN_PASSWORD` in your ignored `.env` file. Then run `npm run db:reset:super-admin -- --apply`. This updates only the exact `host@123` user and requires the explicit `--apply` flag. For a fresh production database, set the Worker secret with `npx wrangler secret put SUPER_ADMIN_PASSWORD` and bootstrap once by signing in with that exact password.

The Host is sent directly to `/admin/players`. Player database operations are authorized by server-side role checks. Participants have no access to Host player-management server functions.

## Additional administrator

Create an account through `/register`. The first registered account is a normal user. Promote an account to administrator in local development with:

```powershell
psql $env:DATABASE_URL -c "UPDATE users SET role='admin' WHERE email='your-email@example.com'"
```

For hosted deployment, run the statement against the PostgreSQL database configured by Hyperdrive.

## Production: Windows PostgreSQL through Workers VPC

Workers VPC is currently beta. Cloudflare's documented route for a private PostgreSQL server is Hyperdrive → TCP VPC Service → remotely managed Tunnel → PostgreSQL. The Windows computer must remain powered on and connected for production to work. This is a single-host design without database failover.

1. Back up the database, enable PostgreSQL TLS, and create the restricted `APP_DB_USER` role. Keep PostgreSQL listening on its local interface at port `5433`; do not create router port-forwarding or public firewall rules.
2. In the Cloudflare dashboard, create a remotely managed Tunnel under **Workers VPC → Tunnels**. Install the current Windows `cloudflared` package on the PostgreSQL computer and run the dashboard-generated service-install command in an elevated PowerShell window. Keep its tunnel token private. Verify the service starts automatically and is connected. Workers VPC requires Cloudflare Tunnel `2025.7.0` or later and outbound QUIC on UDP port `7844`.
3. Upload the PostgreSQL CA certificate and create a TCP VPC Service. For a database bound to localhost on the same PC as `cloudflared`, the installed Wrangler version supports:

   ```powershell
   npx wrangler cert upload certificate-authority --ca-cert .\postgres-ca.crt --name cricket-postgres-ca
   npx wrangler vpc service create cricket-postgres `
     --type tcp `
     --tcp-port 5433 `
     --app-protocol postgresql `
     --tunnel-id <TUNNEL_ID> `
     --hostname localhost `
     --cert-verification-mode verify_ca `
     --certificate-authority <CA_CERTIFICATE_ID>
   ```

   Save the returned VPC Service ID. Do not disable certificate verification in production.
4. In the Cloudflare dashboard, update the existing Hyperdrive configuration to use the VPC Service as its origin, database `cricket-auction-arena`, and the restricted app role credentials with PostgreSQL TLS required. This avoids placing the database password in shell history. Keep the existing `HYPERDRIVE` binding name; its `wrangler.jsonc` ID must reference that updated Hyperdrive config. The configured Hyperdrive origin currently points to a hosted database and must be changed before production uses local PostgreSQL.
5. From a trusted local terminal, initialize/import the database, run the super-admin reset if needed, set the `SUPER_ADMIN_PASSWORD` Worker secret, then authenticate and deploy:

   ```powershell
   npx wrangler login
   npm run deploy
   ```

6. Confirm the tunnel service is running, verify the Worker can authenticate against the PostgreSQL database, and exercise login, room creation, bidding, settlement, and match/scoring flows before treating the cutover as complete.

Do not deploy the Worker to the local PostgreSQL origin until the VPC Service, TLS verification, and Hyperdrive origin are configured and tested. Durable Objects remain in use for WebSockets and scheduled auction alarms; persistent application records and authentication remain in PostgreSQL.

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
