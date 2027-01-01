import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
const roleName = process.env.APP_DB_USER;
const rolePassword = process.env.APP_DB_PASSWORD;

if (!connectionString) {
  throw new Error("Set DATABASE_URL to an owner connection for the target PostgreSQL database.");
}
if (!roleName || !/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(roleName)) {
  throw new Error("Set APP_DB_USER to a PostgreSQL role name containing only letters, digits, or underscores.");
}
if (!rolePassword || rolePassword.length < 24) {
  throw new Error("Set APP_DB_PASSWORD to a unique password of at least 24 characters.");
}
if (!process.argv.includes("--apply")) {
  throw new Error("This creates a restricted PostgreSQL role. Re-run with --apply to confirm.");
}

const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const { rows: [quoted] } = await client.query(
    `SELECT quote_ident($1) AS role_name,
            quote_literal($2) AS role_password,
            quote_ident(current_database()) AS database_name,
            quote_ident(current_user) AS owner_name,
            current_user = $1 AS same_as_owner`,
    [roleName, rolePassword],
  );
  if (quoted.same_as_owner) {
    throw new Error("APP_DB_USER must be distinct from the database owner.");
  }

  const existing = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [roleName]);
  if (existing.rowCount) {
    throw new Error("APP_DB_USER already exists. Inspect that role's privileges before reusing it.");
  }

  await client.query(
    `CREATE ROLE ${quoted.role_name}
     WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
     PASSWORD ${quoted.role_password}`,
  );
  await client.query(`GRANT CONNECT ON DATABASE ${quoted.database_name} TO ${quoted.role_name}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${quoted.role_name}`);
  await client.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoted.role_name}`,
  );
  await client.query(
    `GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${quoted.role_name}`,
  );
  await client.query(
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoted.owner_name} IN SCHEMA public
     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoted.role_name}`,
  );
  await client.query(
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${quoted.owner_name} IN SCHEMA public
     GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${quoted.role_name}`,
  );
  await client.query("COMMIT");
  console.log(`Created restricted application role "${roleName}" for the current database.`);
} catch (error) {
  try {
    await client.query("ROLLBACK");
  } catch (rollbackError) {
    throw new AggregateError([error, rollbackError], "Role provisioning failed and rollback also failed.");
  }
  throw error;
} finally {
  client.release();
  await pool.end();
}
