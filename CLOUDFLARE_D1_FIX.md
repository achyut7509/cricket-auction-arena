# Cloudflare D1 authentication and persistence repair

## Root cause fixed

The deployed `users` table requires `username`, but the original registration and host initialization INSERT statements omitted that column. Both INSERT statements now explicitly populate it.

The login server function now accepts the `identifier` field sent by the frontend, and authentication looks up accounts by either username or email.

## What changed

- `src/lib/db.server.js`
  - Registration writes `username` and all required account columns.
  - Host bootstrap writes `username = host@123`.
  - Login looks up username or email.
  - Session creation and lookup use the `sessions(token_hash, user_id, expires_at)` schema.
  - Password hashing remains PBKDF2-SHA-256 with 100,000 iterations.
  - A legacy plaintext host hash is upgraded to a PBKDF2 hash on successful default-host login.
- `src/lib/local-api.server.js`
  - Login validator now accepts `identifier`, matching the browser client.
  - Generic entity writes allow host/admin roles; direct writes to the User entity are blocked.
- `src/lib/local-api.js`
  - Generic entity writes allow host/admin roles; direct writes to the User entity are blocked.
- `migrations/0001_initial.sql`
  - Fresh installations now create `users.username TEXT NOT NULL UNIQUE`.
- `migrations/0005_auth_tables_repair.sql`
  - Adds the authentication tables for fresh databases without dropping existing tables.
- `migrations/0006_username_backfill.sql`
  - Backfills blank usernames from email on databases where the username column already exists.
- `package.json`
  - Includes the new migrations in local and remote database initialization scripts.

## Cloudflare D1 deployment steps

1. Keep the existing D1 database and Worker binding. Do not delete or recreate the database.
2. Deploy the updated project files to the same GitHub repository and ensure Cloudflare builds from the folder containing this `wrangler.jsonc`.
3. In the Cloudflare D1 console, select `cricket-auction-db`.
4. Run the following read-only checks first:

```sql
SELECT name, sql
FROM sqlite_master
WHERE type = 'table' AND name IN ('users', 'sessions');

PRAGMA table_info(users);
PRAGMA table_info(sessions);
```

5. The reported error means the deployed `users` table already has a required `username` column. Run `migrations/0006_username_backfill.sql` in the D1 console:

```sql
UPDATE users
SET username = lower(email)
WHERE username IS NULL OR trim(username) = '';
```

6. Confirm the host row without selecting password hashes:

```sql
SELECT id, username, email, role
FROM users
WHERE lower(username) = 'host@123'
   OR lower(email) = 'host@local.invalid';
```

7. Deploy the Worker after the source update. Test host sign-in using `host@123` / `host@123456`, then create a normal account.

## Important notes

- New user usernames are set to their normalized email address because the registration screen currently asks for email, not a separate username.
- The default host account is created at first successful host login if it does not already exist.
- The default host password is a bootstrap credential. Change it before making the application public; a shared default password is not suitable for production.
- The ZIP does not contain access to your live Cloudflare D1 instance. Local SQL/schema checks cannot prove that the remote database has been migrated or that the Worker has deployed the new code.
- Player imports and auction records use the project's D1-backed JSON entity tables (`entity_playermaster`, `entity_auctionroom`, `entity_auctionbid`, and related tables). Their CRUD methods continue to persist through the `DB` binding.
