import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const PAGE_SIZE = 100;
const WRANGLER_PATH = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("Set DATABASE_URL to the target PostgreSQL connection string.");
}
if (!process.argv.includes("--apply")) {
  throw new Error("This imports remote D1 data into PostgreSQL. Re-run with --apply to confirm the write.");
}

function readD1(sql) {
  const output = execFileSync(process.execPath, [
    WRANGLER_PATH,
    "d1",
    "execute",
    "cricket-auction-db",
    "--remote",
    "--command",
    sql,
    "--json",
  ], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  const response = JSON.parse(output);
  if (!Array.isArray(response) || response.some((result) => !result.success)) {
    throw new Error("Wrangler did not return a successful D1 query result.");
  }
  return response.flatMap((result) => result.results || []);
}

const tables = readD1(
  "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY name",
).map((row) => row.name);

if (!tables.length || tables.some((table) => !/^(users|sessions|entity_[a-z0-9_]+)$/.test(table))) {
  throw new Error("D1 returned no application tables or contains a table outside the supported users, sessions, and entity_* schema.");
}

const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });
let total = 0;

try {
  await pool.query("SELECT 1");
  for (const table of tables) {
    if (table.startsWith("entity_")) {
      await pool.query(
        `CREATE TABLE IF NOT EXISTS "${table}" (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_date TEXT NOT NULL,
          updated_date TEXT NOT NULL
        )`,
      );
      await pool.query(`CREATE INDEX IF NOT EXISTS "${table}_created_idx" ON "${table}"(created_date)`);
    }

    let offset = 0;
    let tableTotal = 0;
    const sourceCount = Number(readD1(`SELECT COUNT(*) AS count FROM "${table}"`)[0]?.count || 0);
    while (true) {
      const rows = readD1(`SELECT * FROM "${table}" ORDER BY rowid LIMIT ${PAGE_SIZE} OFFSET ${offset}`);
      if (!rows.length) break;

      const columns = Object.keys(rows[0]);
      if (columns.some((column) => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column))) {
        throw new Error(`Unsupported column name found in D1 table ${table}.`);
      }
      const quotedColumns = columns.map((column) => `"${column}"`).join(", ");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const row of rows) {
          const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
          const updateColumns = columns.filter((column) => column !== "id");
          const conflict = updateColumns.length
            ? `DO UPDATE SET ${updateColumns.map((column) => `"${column}"=EXCLUDED."${column}"`).join(", ")}`
            : "DO NOTHING";
          const values = columns.map((column) => {
            const value = row[column];
            if (column === "data" && typeof value === "string") {
              return JSON.stringify(JSON.parse(value));
            }
            return value;
          });
          await client.query(
            `INSERT INTO "${table}" (${quotedColumns}) VALUES (${placeholders}) ON CONFLICT (id) ${conflict}`,
            values,
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], `Import batch for ${table} failed and rollback also failed.`);
        }
        throw error;
      } finally {
        client.release();
      }

      const importedIds = rows.map((row) => row.id);
      const verified = await pool.query(
        `SELECT id FROM "${table}" WHERE id = ANY($1::text[])`,
        [importedIds],
      );
      if (verified.rowCount !== importedIds.length) {
        throw new Error(`PostgreSQL is missing one or more imported IDs from ${table}.`);
      }

      offset += rows.length;
      tableTotal += rows.length;
    }
    total += tableTotal;
    const destinationCount = Number((await pool.query(`SELECT COUNT(*) AS count FROM "${table}"`)).rows[0].count);
    console.log(`${table}: D1=${sourceCount}; PostgreSQL=${destinationCount}; imported IDs verified=${tableTotal}`);
  }

  await pool.query(
    `UPDATE users
     SET username = lower(email)
     WHERE username IS NULL OR trim(username) = ''`,
  );
  await pool.query(
    `UPDATE users SET role = 'GLOBAL_SUPER_ADMIN' WHERE lower(username) = 'host@123'`,
  );
  console.log(`D1-to-PostgreSQL import complete: ${total} rows across ${tables.length} tables.`);
} finally {
  await pool.end();
}
