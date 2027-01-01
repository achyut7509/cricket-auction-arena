import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("Set DATABASE_URL to the PostgreSQL connection string before initializing the schema.");
}

const migrationPath = fileURLToPath(new URL("../postgres/migrations/0001_initial.sql", import.meta.url));
const migration = await readFile(migrationPath, "utf8");
const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });

try {
  await pool.query(migration);
  console.log("PostgreSQL schema is ready.");
} finally {
  await pool.end();
}
