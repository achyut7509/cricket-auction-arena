import { Pool } from "pg";

const connectionString = process.env.APP_DATABASE_URL;
if (!connectionString) {
  throw new Error("Set APP_DATABASE_URL to the restricted local application role connection.");
}

const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000, query_timeout: 10_000 });

try {
  const { rows: [database] } = await pool.query(`
    SELECT current_database() AS database_name,
           current_user AS role_name,
           inet_server_port() AS port,
           role.rolsuper,
           role.rolcreatedb,
           role.rolcreaterole,
           role.rolreplication,
           role.rolbypassrls,
           to_regclass('public.users') IS NOT NULL AS users_table_exists,
           to_regclass('public.sessions') IS NOT NULL AS sessions_table_exists
    FROM pg_roles AS role
    WHERE role.rolname = current_user
  `);

  if (!database) throw new Error("The PostgreSQL connection role could not be identified.");
  if (database.database_name !== "cricket-auction-arena") {
    throw new Error(`Connected to unexpected database "${database.database_name}".`);
  }
  if (Number(database.port) !== 5433) {
    throw new Error(`Connected on unexpected PostgreSQL port ${database.port}; expected 5433.`);
  }
  if (database.rolsuper || database.rolcreatedb || database.rolcreaterole
      || database.rolreplication || database.rolbypassrls) {
    throw new Error("The application connection role has elevated PostgreSQL privileges.");
  }
  if (!database.users_table_exists || !database.sessions_table_exists) {
    throw new Error("PostgreSQL schema is incomplete. Run npm run db:init with the owner connection.");
  }

  console.log(`PostgreSQL check passed: database=${database.database_name}, port=${database.port}, role=${database.role_name}.`);
} finally {
  await pool.end();
}
