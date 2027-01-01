import { AsyncLocalStorage } from "node:async_hooks";
import { Client } from "pg";

const databases = new Map();
const requestContext = new AsyncLocalStorage();

function createClient(connectionString) {
  return new Client({ connectionString, connectionTimeoutMillis: 10_000 });
}

function replaceQuestionMarks(sql) {
  let index = 0;
  let inString = false;
  let output = "";

  for (let position = 0; position < sql.length; position += 1) {
    const character = sql[position];
    if (character === "'" && sql[position + 1] === "'" && inString) {
      output += "''";
      position += 1;
    } else if (character === "'") {
      inString = !inString;
      output += character;
    } else if (character === "?" && !inString) {
      index += 1;
      output += `$${index}`;
    } else {
      output += character;
    }
  }

  return output;
}

export function toPostgresSql(sql) {
  const jsonExtracted = sql.replace(
    /json_extract\s*\(\s*([\w.]+)\s*,\s*'\$\.([a-zA-Z_]\w*)'\s*\)/gi,
    "($1 ->> '$2')",
  );
  const jsonUpdated = jsonExtracted.replace(
    /json_set\s*\(\s*([\w.]+)\s*,\s*'\$\.([a-zA-Z_]\w*)'\s*,\s*'([^']*)'\s*\)/gi,
    (_match, column, key, value) =>
      `jsonb_set(${column}, '{${key}}', '${JSON.stringify(value)}'::jsonb)`,
  );

  return replaceQuestionMarks(jsonUpdated).replace(/CAST\((.*?)\s+AS INTEGER\)/gi, "CAST($1 AS BIGINT)");
}

class BoundStatement {
  constructor(database, sql, values = []) {
    this.database = database;
    this.sql = toPostgresSql(sql);
    this.values = values;
  }

  bind(...values) {
    return new BoundStatement(this.database, this.sql, values);
  }

  async all(client) {
    const result = await this.database.query(this.sql, this.values, client);
    return { results: result.rows, success: true, meta: { changes: result.rowCount } };
  }

  async first(client) {
    const result = await this.database.query(this.sql, this.values, client);
    return result.rows[0] || null;
  }

  async run(client) {
    const result = await this.database.query(this.sql, this.values, client);
    return { success: true, meta: { changes: result.rowCount } };
  }
}

class PostgresDatabase {
  constructor(connectionString) {
    this.connectionString = connectionString;
  }

  prepare(sql) {
    return new BoundStatement(this, sql);
  }

  async withRequest(callback) {
    const context = { database: this, client: null, clientPromise: null };
    return requestContext.run(context, async () => {
      try {
        return await callback();
      } finally {
        if (context.client) {
          const client = context.client;
          context.client = null;
          await client.end();
        }
      }
    });
  }

  async requestClient(context) {
    if (context.client) return context.client;
    if (!context.clientPromise) {
      context.clientPromise = (async () => {
        const client = createClient(this.connectionString);
        await client.connect();
        context.client = client;
        return client;
      })();
    }
    return context.clientPromise;
  }

  async query(sql, values, activeClient) {
    if (activeClient) return activeClient.query(sql, values);
    const context = requestContext.getStore();
    if (context?.database === this) {
      return (await this.requestClient(context)).query(sql, values);
    }
    const client = createClient(this.connectionString);
    await client.connect();
    try {
      return await client.query(sql, values);
    } finally {
      await client.end();
    }
  }

  async batch(statements) {
    const context = requestContext.getStore();
    const ownsClient = context?.database !== this;
    const client = ownsClient ? createClient(this.connectionString) : await this.requestClient(context);
    try {
      if (ownsClient) await client.connect();
      await client.query("BEGIN");
      const results = [];
      for (const statement of statements) {
        results.push(await statement.run(client));
      }
      await client.query("COMMIT");
      return results;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "PostgreSQL batch failed and its rollback also failed.");
      }
      throw error;
    } finally {
      if (ownsClient) await client.end();
    }
  }

  async transaction(callback) {
    const context = requestContext.getStore();
    const ownsClient = context?.database !== this;
    const client = ownsClient ? createClient(this.connectionString) : await this.requestClient(context);

    try {
      if (ownsClient) await client.connect();
      await client.query("BEGIN");
      const result = await callback(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "PostgreSQL transaction failed and its rollback also failed.");
      }
      throw error;
    } finally {
      if (ownsClient) await client.end();
    }
  }
}

export function postgresDatabase(workerEnv) {
  const connectionString = workerEnv?.HYPERDRIVE?.connectionString;
  if (!connectionString) {
    throw new Error("Hyperdrive binding HYPERDRIVE is missing. Configure a PostgreSQL Hyperdrive connection.");
  }

  let database = databases.get(connectionString);
  if (!database) {
    database = new PostgresDatabase(connectionString);
    databases.set(connectionString, database);
  }
  return database;
}

export function withPostgresRequest(workerEnv, callback) {
  return postgresDatabase(workerEnv).withRequest(callback);
}
