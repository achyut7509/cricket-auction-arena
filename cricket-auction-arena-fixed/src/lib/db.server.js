import { env } from 'cloudflare:workers';

const TABLES = ['AuctionBid','AuctionDeletionAudit','AuctionEvent','AuctionParticipant','AuctionPlayerPool','AuctionPlayerSnapshot','AuctionPurseTransaction','AuctionResult','AuctionRoom','AuctionSetting','ImportHistory','Match','MatchDelivery','MatchPlayerPerformance','PlatformConfig','PlayerMaster','PointsTable','TeamSquad','User'];
const HOST_USERNAME = 'host@123';
const HOST_EMAIL = 'host@local.invalid';
const HOST_PASSWORD = 'host@123456';
const PASSWORD_HASH_ITERATIONS = 100000;
const tableName = (name) => {
  if (!TABLES.includes(name)) throw new Error(`Unknown entity: ${name}`);
  return `entity_${name.toLowerCase()}`;
};
const db = () => { if (!env.DB) throw new Error('D1 binding DB is missing. Run npm run db:init or configure Cloudflare D1.'); return env.DB; };
const parse = (row) => row ? ({ id: row.id, ...JSON.parse(row.data), created_date: row.created_date, updated_date: row.updated_date }) : null;
const json = (value) => JSON.stringify(value ?? {});

function whereSql(query = {}) {
  const clauses = [], values = [];
  for (const [key, condition] of Object.entries(query)) {
    if (key === '$or' && Array.isArray(condition)) {
      const ors = condition.map((part) => { const nested = whereSql(part); values.push(...nested.values); return `(${nested.sql || '1=1'})`; });
      clauses.push(`(${ors.join(' OR ')})`); continue;
    }
    if (!/^[a-zA-Z_][\w]*$/.test(key)) throw new Error('Invalid filter field');
    const path = `json_extract(data, '$.${key}')`;
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      for (const [op, value] of Object.entries(condition)) {
        if (op === '$in') { if (!value.length) clauses.push('1=0'); else { clauses.push(`${path} IN (${value.map(() => '?').join(',')})`); values.push(...value); } }
        else if (op === '$ne') { clauses.push(`${path} != ?`); values.push(value); }
        else if (op === '$gt' || op === '$gte' || op === '$lt' || op === '$lte') { clauses.push(`${path} ${({$gt:'>',$gte:'>=',$lt:'<',$lte:'<='})[op]} ?`); values.push(value); }
        else if (op === '$exists') clauses.push(value ? `${path} IS NOT NULL` : `${path} IS NULL`);
      }
    } else { clauses.push(`${path} = ?`); values.push(condition); }
  }
  return { sql: clauses.join(' AND '), values };
}

export function entityStore() {
  const D = db();
  const api = {};
  for (const name of TABLES) {
    const table = tableName(name);
    api[name] = {
      async create(data) { const id = data.id || crypto.randomUUID(); const now = new Date().toISOString(); const payload = { ...data }; delete payload.id; await D.prepare(`INSERT INTO ${table}(id,data,created_date,updated_date) VALUES(?,?,?,?)`).bind(id,json(payload),now,now).run(); return { id, ...payload, created_date: now, updated_date: now }; },
      async get(id) { return parse(await D.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(String(id)).first()); },
      async filter(query = {}, options = {}) { const w=whereSql(query); const sort=String(options.sort||'').trim(); let order='created_date DESC'; if(sort){const desc=sort.startsWith('-');const field=sort.replace(/^-/, '');if(!/^[a-zA-Z_][\w]*$/.test(field))throw new Error('Invalid sort field');const column=field==='created_date'||field==='updated_date'?field:`json_extract(data,'$.${field}')`;order=`${column} ${desc?'DESC':'ASC'}`;} const limit=Math.max(1,Math.min(Number(options.limit)||100,10000)); const offset=Math.max(0,Number(options.offset)||0); const sql=`SELECT * FROM ${table} ${w.sql?`WHERE ${w.sql}`:''} ORDER BY ${order} LIMIT ? OFFSET ?`; const result=await D.prepare(sql).bind(...w.values,limit,offset).all(); return { items:(result.results||[]).map(parse), count:(result.results||[]).length }; },
      async list(options={}) { return (await this.filter({},options)).items; },
      async count(query={}) { const w=whereSql(query); const row=await D.prepare(`SELECT COUNT(*) AS n FROM ${table} ${w.sql?`WHERE ${w.sql}`:''}`).bind(...w.values).first(); return row?.n||0; },
      async update(id, patch) { const old=await this.get(id); if(!old) throw new Error(`${name} record not found`); const merged={...old,...patch}; delete merged.id; delete merged.created_date; const now=new Date().toISOString(); await D.prepare(`UPDATE ${table} SET data=?,updated_date=? WHERE id=?`).bind(json(merged),now,String(id)).run(); return {id,...merged,created_date:old.created_date,updated_date:now}; },
      async delete(id) { await D.prepare(`DELETE FROM ${table} WHERE id=?`).bind(String(id)).run(); return {id}; },
      async deleteMany(query={}) { const w=whereSql(query); await D.prepare(`DELETE FROM ${table} ${w.sql?`WHERE ${w.sql}`:''}`).bind(...w.values).run(); return {success:true}; },
      async bulkCreate(rows=[]) { const out=[]; const now=new Date().toISOString(); for(let i=0;i<rows.length;i+=80){const chunk=rows.slice(i,i+80); const statements=chunk.map(row=>{const id=row.id||crypto.randomUUID();const payload={...row};delete payload.id;out.push({id,...payload,created_date:now,updated_date:now});return D.prepare(`INSERT INTO ${table}(id,data,created_date,updated_date) VALUES(?,?,?,?)`).bind(id,json(payload),now,now);});if(statements.length)await D.batch(statements);} return out; },
      async bulkUpdate(rows=[]) { const out=[]; const statements=[]; for(const row of rows){const {id,...patch}=row;const old=await this.get(id);if(!old)continue;const merged={...old,...patch};delete merged.id;delete merged.created_date;const now=new Date().toISOString();out.push({id,...merged,created_date:old.created_date,updated_date:now});statements.push(D.prepare(`UPDATE ${table} SET data=?,updated_date=? WHERE id=?`).bind(json(merged),now,String(id)));}for(let i=0;i<statements.length;i+=80)await D.batch(statements.slice(i,i+80));return out; },
    };
  }
  return { entities: api, asServiceRole: { entities: api } };
}

export async function getCurrentUser(request) {
  const authorization = request.headers.get('authorization');
  const cookie = request.headers.get('cookie') || '';
  const rawToken = authorization?.replace(/^Bearer\s+/i, '')
    || cookie.match(/(?:^|;\s*)arena_session=([^;]+)/)?.[1];
  if (!rawToken) return null;

  let token;
  try {
    token = decodeURIComponent(rawToken);
  } catch {
    return null;
  }

  const row = await db().prepare(`
    SELECT u.id, u.username, u.email, u.display_name, u.role
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
    LIMIT 1
  `).bind(await sha256(token), Date.now()).first();

  return row ? {
    id: row.id,
    username: row.username,
    email: row.email,
    full_name: row.display_name,
    role: row.role
  } : null;
}

export async function sha256(value) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return [...new Uint8Array(bytes)]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
}

export async function createSession(userId) {
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;

  await db().prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (?, ?, ?)
  `).bind(await sha256(token), userId, expiresAt).run();

  return token;
}

function normalizeIdentifier(value) {
  return String(value || '').trim().toLowerCase();
}

export async function registerUser(email, password, displayName = '') {
  const normalizedEmail = normalizeIdentifier(email);
  if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
    throw new Error('Enter a valid email address.');
  }
  if (normalizedEmail === HOST_EMAIL || normalizedEmail === HOST_USERNAME) {
    throw new Error('This email address is reserved.');
  }
  if (typeof password !== 'string' || password.length < 10) {
    throw new Error('Password must contain at least 10 characters.');
  }

  const database = db();
  const existing = await database.prepare(`
    SELECT id FROM users
    WHERE lower(email) = ? OR lower(username) = ?
    LIMIT 1
  `).bind(normalizedEmail, normalizedEmail).first();

  if (existing) {
    throw new Error('This email or username is already registered. Sign in instead.');
  }

  const id = crypto.randomUUID();
  const username = normalizedEmail;
  const name = String(displayName || normalizedEmail.split('@')[0]).trim().slice(0, 100);
  const salt = crypto.randomUUID();
  const hash = await passwordHash(password, salt);
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const tokenHash = await sha256(token);
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;

  try {
    // Create the account and its first session atomically.
    await database.batch([
      database.prepare(`
        INSERT INTO users
          (id, username, email, display_name, role, password_hash, salt, created_at)
        VALUES (?, ?, ?, ?, 'user', ?, ?, ?)
      `).bind(id, username, normalizedEmail, name, hash, salt, Date.now()),
      database.prepare(`
        INSERT INTO sessions (token_hash, user_id, expires_at)
        VALUES (?, ?, ?)
      `).bind(tokenHash, id, expiresAt)
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/UNIQUE constraint failed:\s*users\.(email|username)/i.test(message)) {
      throw new Error('This email or username is already registered. Sign in instead.');
    }
    throw error;
  }

  return {
    user: { id, username, email: normalizedEmail, full_name: name, role: 'user' },
    token
  };
}

export async function loginUser(identifier, password) {
  const normalized = normalizeIdentifier(identifier);
  if (!normalized || typeof password !== 'string' || !password) {
    throw new Error('Enter your username/email and password.');
  }

  const database = db();
  let user = await database.prepare(`
    SELECT * FROM users
    WHERE lower(username) = ? OR lower(email) = ?
    LIMIT 1
  `).bind(normalized, normalized).first();

  // Initialize the configured host account on its first valid login.
  if (!user && normalized === HOST_USERNAME && password === HOST_PASSWORD) {
    const id = crypto.randomUUID();
    const salt = crypto.randomUUID();
    const hash = await passwordHash(HOST_PASSWORD, salt);

    try {
      await database.prepare(`
        INSERT INTO users
          (id, username, email, display_name, role, password_hash, salt, created_at)
        VALUES (?, ?, ?, 'Host', 'host', ?, ?, ?)
      `).bind(id, HOST_USERNAME, HOST_EMAIL, hash, salt, Date.now()).run();
    } catch (error) {
      // Another simultaneous first login may have created the host already.
      user = await database.prepare(`
        SELECT * FROM users
        WHERE lower(username) = ? OR lower(email) = ?
        LIMIT 1
      `).bind(HOST_USERNAME, HOST_EMAIL).first();
      if (!user) throw error;
    }

    if (!user) {
      user = await database.prepare(`
        SELECT * FROM users
        WHERE lower(username) = ? OR lower(email) = ?
        LIMIT 1
      `).bind(HOST_USERNAME, HOST_EMAIL).first();
    }
  }

  if (!user) {
    throw new Error('Incorrect username/email or password.');
  }

  // Never accept a plaintext password_hash. Upgrade a legacy plaintext host
  // value only when it exactly matches the configured bootstrap password.
  let validPassword = false;
  if (user.password_hash === password && user.role === 'host'
      && normalized === HOST_USERNAME && password === HOST_PASSWORD) {
    validPassword = true;
    const salt = crypto.randomUUID();
    const hash = await passwordHash(password, salt);
    await database.prepare(`
      UPDATE users SET password_hash = ?, salt = ?, username = ?
      WHERE id = ?
    `).bind(hash, salt, HOST_USERNAME, user.id).run();
    user = { ...user, password_hash: hash, salt, username: HOST_USERNAME };
  } else if (user.salt && user.password_hash) {
    validPassword = (await passwordHash(password, user.salt)) === user.password_hash;
  }

  if (!validPassword) {
    throw new Error('Incorrect username/email or password.');
  }

  // Ensure a legacy host record is represented by the configured host identity.
  if (normalized === HOST_USERNAME && user.role !== 'host') {
    throw new Error('The configured host username is assigned to a non-host account. Correct the account role before signing in.');
  }

  const token = await createSession(user.id);
  return {
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      full_name: user.display_name,
      role: user.role
    },
    token
  };
}

async function passwordHash(password, salt) {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: new TextEncoder().encode(salt),
    iterations: PASSWORD_HASH_ITERATIONS,
    hash: 'SHA-256'
  }, material, 256);

  return [...new Uint8Array(bits)]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
}

export async function revokeSession(request) {
  const authorization = request.headers.get('authorization');
  const cookie = request.headers.get('cookie') || '';
  const rawToken = authorization?.replace(/^Bearer\s+/i, '')
    || cookie.match(/(?:^|;\s*)arena_session=([^;]+)/)?.[1];
  if (!rawToken) return;

  let token;
  try {
    token = decodeURIComponent(rawToken);
  } catch {
    return;
  }

  await db().prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(await sha256(token)).run();
}
