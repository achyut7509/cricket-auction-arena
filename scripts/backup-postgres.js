import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("Set DATABASE_URL to the PostgreSQL database to back up.");
}

const fullBackup = process.argv.includes("--full");
const databaseUrl = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(databaseUrl.protocol)) {
  throw new Error("DATABASE_URL must use the postgres or postgresql protocol.");
}

function findPgDump() {
  const configuredPath = process.env.PG_DUMP_PATH;
  if (configuredPath) {
    if (!existsSync(configuredPath)) throw new Error("PG_DUMP_PATH does not point to a pg_dump executable.");
    return configuredPath;
  }

  const command = process.platform === "win32" ? "where.exe" : "which";
  const lookup = spawnSync(command, ["pg_dump"], { encoding: "utf8", windowsHide: true });
  if (lookup.status === 0) return lookup.stdout.trim().split(/\r?\n/)[0];

  if (process.platform === "win32") {
    const installRoot = join(process.env.ProgramFiles || "C:\\Program Files", "PostgreSQL");
    if (existsSync(installRoot)) {
      const versions = readdirSync(installRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
      for (const version of versions) {
        const candidate = join(installRoot, version, "bin", "pg_dump.exe");
        if (existsSync(candidate)) return candidate;
      }
    }
  }

  throw new Error("pg_dump was not found. Add PostgreSQL command-line tools to PATH or set PG_DUMP_PATH.");
}

const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, ""));
if (!databaseName) throw new Error("DATABASE_URL must include a database name.");

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupDirectory = resolve(".backups");
mkdirSync(backupDirectory, { recursive: true });
const backupPath = join(
  backupDirectory,
  fullBackup ? `postgres-${timestamp}.dump` : `postgres-schema-${timestamp}.sql`,
);
const args = [
  "--no-owner",
  "--no-acl",
  "--host", databaseUrl.hostname,
  "--port", databaseUrl.port || "5432",
  "--username", decodeURIComponent(databaseUrl.username),
  "--dbname", databaseName,
  "--file", backupPath,
];
if (!fullBackup) args.push("--schema-only");
else args.push("--format=custom");

const environment = {
  ...process.env,
  PGPASSWORD: decodeURIComponent(databaseUrl.password),
};
const sslMode = databaseUrl.searchParams.get("sslmode");
if (sslMode) environment.PGSSLMODE = sslMode;
const channelBinding = databaseUrl.searchParams.get("channel_binding");
if (channelBinding) environment.PGCHANNELBINDING = channelBinding;

const result = spawnSync(findPgDump(), args, {
  env: environment,
  stdio: "inherit",
  windowsHide: true,
});
if (result.error) throw result.error;
if (result.status !== 0) {
  throw new Error(`pg_dump exited with status ${result.status}.`);
}

console.log(`PostgreSQL ${fullBackup ? "full" : "schema"} backup saved to ${backupPath}.`);
