import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("Set DATABASE_URL to the PostgreSQL connection string before initializing the schema.");
}

const migrationDirectory = fileURLToPath(new URL("../postgres/migrations/", import.meta.url));
const migrations = (await readdir(migrationDirectory))
  .filter((name) => /^\d+_.+\.sql$/.test(name))
  .sort();
if (!migrations.length) {
  throw new Error("No PostgreSQL migrations were found.");
}

const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });

try {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  for (const migrationName of migrations) {
    const alreadyApplied = await pool.query(
      "SELECT 1 FROM schema_migrations WHERE version = $1",
      [migrationName],
    );
    if (alreadyApplied.rowCount) continue;

    const migration = await readFile(new URL(`../postgres/migrations/${migrationName}`, import.meta.url), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(migration);
      await client.query("INSERT INTO schema_migrations(version) VALUES($1)", [migrationName]);
      await client.query("COMMIT");
      console.log(`Applied PostgreSQL migration ${migrationName}.`);
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], `Migration ${migrationName} failed and rollback also failed.`);
      }
      throw error;
    } finally {
      client.release();
    }
  }
  console.log("PostgreSQL schema is ready.");
} finally {
  await pool.end();
}
