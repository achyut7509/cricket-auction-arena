import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { passwordHash } from "../src/lib/password-hash.js";

const connectionString = process.env.DATABASE_URL;
const password = process.env.SUPER_ADMIN_PASSWORD;

if (!connectionString) {
  throw new Error("Set DATABASE_URL to the PostgreSQL database used by the deployed Worker.");
}
if (!password) {
  throw new Error("Set SUPER_ADMIN_PASSWORD to the new password for the existing host account.");
}
if (!process.argv.includes("--apply")) {
  throw new Error("This resets the production super-admin password. Re-run with --apply to confirm.");
}

const salt = randomUUID();
const hash = await passwordHash(password, salt);
const pool = new Pool({ connectionString, connectionTimeoutMillis: 10_000 });

try {
  const result = await pool.query(
    `UPDATE users
     SET password_hash = $1, salt = $2, role = 'GLOBAL_SUPER_ADMIN'
     WHERE username = 'host@123'
     RETURNING id`,
    [hash, salt],
  );
  if (result.rowCount !== 1) {
    throw new Error("No exact host@123 user was found. Bootstrap it with the Worker secret first.");
  }
  console.log("The host@123 password hash was updated.");
} finally {
  await pool.end();
}
