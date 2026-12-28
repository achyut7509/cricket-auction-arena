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
// Runtime D1 schema bootstrap. CREATE TABLE IF NOT EXISTS is safe to retry and
// makes deployments resilient when a migration was missed. Names come only
// from the fixed TABLES allow-list above; never interpolate user input.
let schemaReady;
async function ensureColumn(D, table, column, definition) {
  const info = await D.prepare(`PRAGMA table_info(${table})`).all();
  const found = (info.results || []).some((c) => c.name === column);
  if (!found) {
    try {
      await D.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
    } catch (error) {
      // Another Worker isolate may have added the same column concurrently.
      const message = error instanceof Error ? error.message : String(error);
      if (!/duplicate column name/i.test(message)) throw error;
    }
  }
}
async function ensureDatabaseSchema(D) {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    await D.prepare(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT,
      email TEXT,
      display_name TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      password_hash TEXT,
      salt TEXT,
      created_at INTEGER
    )`).run();
    await ensureColumn(D, 'users', 'username', 'TEXT');
    await ensureColumn(D, 'users', 'email', 'TEXT');
    await ensureColumn(D, 'users', 'display_name', 'TEXT');
    await ensureColumn(D, 'users', 'role', "TEXT NOT NULL DEFAULT 'user'");
    await ensureColumn(D, 'users', 'password_hash', 'TEXT');
    await ensureColumn(D, 'users', 'salt', 'TEXT');
    await ensureColumn(D, 'users', 'created_at', 'INTEGER');
    await D.prepare(`UPDATE users SET username=lower(email) WHERE username IS NULL OR trim(username)=''`).run();
    await D.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique_idx ON users(username) WHERE username IS NOT NULL`).run();
    await D.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx ON users(email) WHERE email IS NOT NULL`).run();

    await D.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`).run();
    await ensureColumn(D, 'sessions', 'id', 'TEXT');
    await ensureColumn(D, 'sessions', 'token_hash', 'TEXT');
    await ensureColumn(D, 'sessions', 'user_id', 'TEXT');
    await ensureColumn(D, 'sessions', 'expires_at', 'INTEGER');
    await D.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_unique_idx ON sessions(token_hash) WHERE token_hash IS NOT NULL`).run();
    await D.prepare(`CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at)`).run();

    for (const name of TABLES) {
      const table = tableName(name);
      await D.prepare(`CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        created_date TEXT NOT NULL,
        updated_date TEXT NOT NULL
      )`).run();
      await D.prepare(`CREATE INDEX IF NOT EXISTS ${table}_created_idx ON ${table}(created_date)`).run();
    }
    await D.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS entity_auctionbid_idempotency_unique_idx
      ON entity_auctionbid(json_extract(data, '$.room_id'), json_extract(data, '$.idempotency_key'))
      WHERE json_extract(data, '$.idempotency_key') IS NOT NULL AND json_extract(data, '$.idempotency_key') != ''`).run();
  })().catch((error) => { schemaReady = undefined; throw error; });
  return schemaReady;
}

const entitySchemaReady = new Map();
async function ensureEntityTable(D, table) {
  if (!entitySchemaReady.has(table)) {
    const pending = (async () => {
      await D.prepare(`CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '{}',
        created_date TEXT NOT NULL,
        updated_date TEXT NOT NULL
      )`).run();
      await D.prepare(`CREATE INDEX IF NOT EXISTS ${table}_created_idx ON ${table}(created_date)`).run();
      if (table === 'entity_auctionbid') {
        await D.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS entity_auctionbid_idempotency_unique_idx
          ON entity_auctionbid(json_extract(data, '$.room_id'), json_extract(data, '$.idempotency_key'))
          WHERE json_extract(data, '$.idempotency_key') IS NOT NULL AND json_extract(data, '$.idempotency_key') != ''`).run();
      }
    })().catch((error) => { entitySchemaReady.delete(table); throw error; });
    entitySchemaReady.set(table, pending);
  }
  return entitySchemaReady.get(table);
}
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

export function entityStore(database = null) {
  const D = database || db();
  const api = {};
  for (const name of TABLES) {
    const table = tableName(name);
    api[name] = {
      async create(data) { await ensureEntityTable(D, table); const id = data.id || crypto.randomUUID(); const now = new Date().toISOString(); const payload = { ...data }; delete payload.id; await D.prepare(`INSERT INTO ${table}(id,data,created_date,updated_date) VALUES(?,?,?,?)`).bind(id,json(payload),now,now).run(); return { id, ...payload, created_date: now, updated_date: now }; },
      async get(id) { await ensureEntityTable(D, table); return parse(await D.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(String(id)).first()); },
      async filter(query = {}, options = {}) { await ensureEntityTable(D, table); const w=whereSql(query); const sort=String(options.sort||'').trim(); let order='created_date DESC'; if(sort){const desc=sort.startsWith('-');const field=sort.replace(/^-/, '');if(!/^[a-zA-Z_][\w]*$/.test(field))throw new Error('Invalid sort field');const column=field==='created_date'||field==='updated_date'?field:`json_extract(data,'$.${field}')`;order=`${column} ${desc?'DESC':'ASC'}`;} const limit=Math.max(1,Math.min(Number(options.limit)||100,10000)); const offset=Math.max(0,Number(options.offset)||0); const sql=`SELECT * FROM ${table} ${w.sql?`WHERE ${w.sql}`:''} ORDER BY ${order} LIMIT ? OFFSET ?`; const result=await D.prepare(sql).bind(...w.values,limit,offset).all(); return { items:(result.results||[]).map(parse), count:(result.results||[]).length }; },
      async list(options={}) { return (await this.filter({},options)).items; },
      async count(query={}) { await ensureEntityTable(D, table); const w=whereSql(query); const row=await D.prepare(`SELECT COUNT(*) AS n FROM ${table} ${w.sql?`WHERE ${w.sql}`:''}`).bind(...w.values).first(); return row?.n||0; },
      // Writes only the patched fields, inside one statement, so it can never
      // roll back a bid, HOLD or deadline committed by a concurrent request.
      async update(id, patch) {
        await ensureEntityTable(D, table);
        const entries = Object.entries(patch || {}).filter(([key, value]) => key !== 'id' && key !== 'created_date' && value !== undefined);
        if (entries.some(([key]) => !/^[a-zA-Z_][\w]*$/.test(key))) throw new Error('Invalid update field');
        let expression = 'data';
        const values = [];
        // D1 limits the number of arguments per SQL function, so nest in chunks.
        for (let i = 0; i < entries.length; i += 12) {
          const chunk = entries.slice(i, i + 12);
          expression = `json_set(${expression}, ${chunk.map(([key]) => `'$.${key}', json(?)`).join(', ')})`;
          values.push(...chunk.map(([, value]) => json(value)));
        }
        const result = await D.prepare(`UPDATE ${table} SET data=${expression},updated_date=? WHERE id=?`)
          .bind(...values, new Date().toISOString(), String(id)).run();
        if (Number(result?.meta?.changes || 0) !== 1) throw new Error(`${name} record not found`);
        return this.get(id);
      },
      // Atomic compare-and-swap: the version check happens inside the D1 UPDATE.
      async compareAndSwap(id, field, expectedValue, patch) {
        await ensureEntityTable(D, table);
        if (!/^[a-zA-Z_][\w]*$/.test(field)) throw new Error('Invalid compare-and-swap field');
        const old = await this.get(id);
        if (!old) return null;
        const merged = { ...old, ...patch };
        delete merged.id; delete merged.created_date;
        const now = new Date().toISOString();
        const result = await D.prepare(`UPDATE ${table} SET data=?,updated_date=? WHERE id=? AND COALESCE(CAST(json_extract(data, '$.${field}') AS INTEGER),0)=?`)
          .bind(json(merged), now, String(id), Number(expectedValue) || 0).run();
        if (Number(result?.meta?.changes || 0) !== 1) return null;
        return { id, ...merged, created_date: old.created_date, updated_date: now };
      },
      async atomicPlaceBid(roomId, expectedLotSeq, patch, bid) {
        if (name !== 'AuctionRoom') throw new Error('Atomic bid writes are only available on AuctionRoom');
        await ensureEntityTable(D, 'entity_auctionroom');
        await ensureEntityTable(D, 'entity_auctionbid');
        const old = await this.get(roomId);
        if (!old) return null;
        const acceptanceNow = Date.now();
        const storedDeadline = Number(old.lot_ends_at || 0);
        const previousDeadline = storedDeadline > 0 && storedDeadline < 1_000_000_000_000 ? storedDeadline * 1000 : storedDeadline;
        const remainingAtAcceptance = previousDeadline - acceptanceNow;
        const extendFinalWindow = remainingAtAcceptance > 0 && remainingAtAcceptance < 15_000;
        const merged = {
          ...old,
          ...patch,
          // The D1 transaction owns the authoritative extension decision. A bid
          // above 15s preserves the original deadline; a valid bid in the final
          // strictly below 15 seconds adds exactly 15 seconds to the existing deadline.
          lot_ends_at: extendFinalWindow ? previousDeadline + 15_000 : previousDeadline,
          last_bid_extended_at: extendFinalWindow ? acceptanceNow : Number(old.last_bid_extended_at || 0),
          timer_extension_count: Number(old.timer_extension_count || 0) + (extendFinalWindow ? 1 : 0),
          lot_seq: Number(expectedLotSeq) + 1,
          auction_version: Number(old.auction_version || 0) + 1,
        };
        delete merged.id; delete merged.created_date;
        const nowIso = new Date().toISOString();
        const nowMs = Date.now();
        const bidId = bid.id || crypto.randomUUID();
        const bidPayload = { ...bid }; delete bidPayload.id;
        const update = D.prepare(`UPDATE entity_auctionroom SET data=?,updated_date=?
          WHERE id=?
            AND COALESCE(CAST(json_extract(data, '$.lot_seq') AS INTEGER),0)=?
            AND COALESCE(CAST(json_extract(data, '$.auction_version') AS INTEGER),0)=?
            AND json_extract(data, '$.status')='AUCTION_LIVE'
            AND json_extract(data, '$.current_lot_status')='live'
            AND CASE WHEN COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0)<1000000000000 THEN COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0)*1000 ELSE COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0) END>?
            AND NOT EXISTS (
              SELECT 1 FROM entity_auctionbid b
              WHERE json_extract(b.data, '$.room_id')=?
                AND json_extract(b.data, '$.idempotency_key')=?
            )`)
          .bind(json(merged), nowIso, String(roomId), Number(expectedLotSeq) || 0, Number(old.auction_version || 0), nowMs, String(roomId), String(bid.idempotency_key));
        const insert = D.prepare(`INSERT INTO entity_auctionbid(id,data,created_date,updated_date)
          SELECT ?,?,?,?
          WHERE EXISTS (
            SELECT 1 FROM entity_auctionroom
            WHERE id=? AND json_extract(data, '$.last_bid_idempotency_key')=?
              AND COALESCE(CAST(json_extract(data, '$.lot_seq') AS INTEGER),0)=?
          )
          AND NOT EXISTS (
            SELECT 1 FROM entity_auctionbid
            WHERE json_extract(data, '$.room_id')=?
              AND json_extract(data, '$.idempotency_key')=?
          )`)
          .bind(bidId, json(bidPayload), nowIso, nowIso, String(roomId), String(bid.idempotency_key), Number(expectedLotSeq) + 1, String(roomId), String(bid.idempotency_key));
        // Keep bid-history winner transitions inside the same D1 batch as the
        // room CAS and new bid insert. Concurrent requests can never mark a newer
        // winning bid as outbid after a later request has already committed.
        const markPreviousOutbid = D.prepare(`UPDATE entity_auctionbid
          SET data=json_set(data, '$.status', 'outbid'), updated_date=?
          WHERE json_extract(data, '$.room_id')=?
            AND json_extract(data, '$.player_key')=?
            AND json_extract(data, '$.status')='winning'
            AND json_extract(data, '$.idempotency_key')<>?
            AND EXISTS (
              SELECT 1 FROM entity_auctionroom
              WHERE id=? AND json_extract(data, '$.last_bid_idempotency_key')=?
                AND COALESCE(CAST(json_extract(data, '$.lot_seq') AS INTEGER),0)=?
            )`)
          .bind(nowIso, String(roomId), String(bid.player_key), String(bid.idempotency_key), String(roomId), String(bid.idempotency_key), Number(expectedLotSeq) + 1);
        const results = await D.batch([update, insert, markPreviousOutbid]);
        const roomChanges = Number(results?.[0]?.meta?.changes || 0);
        const bidChanges = Number(results?.[1]?.meta?.changes || 0);
        if (roomChanges !== 1 || bidChanges !== 1) return null;
        return { id: String(roomId), ...merged, created_date: old.created_date, updated_date: nowIso };
      },
      async atomicStartBidderHold(roomId, expectedLotSeq, expectedAuctionVersion, patch) {
        if (name !== 'AuctionRoom') throw new Error('Atomic bidder holds are only available on AuctionRoom');
        await ensureEntityTable(D, 'entity_auctionroom');
        const old = await this.get(roomId);
        if (!old) return null;
        const now = Date.now();
        const rawDeadline = Number(old.lot_ends_at || 0);
        const deadline = rawDeadline > 0 && rawDeadline < 1_000_000_000_000 ? rawDeadline * 1000 : rawDeadline;
        const merged = {
          ...old,
          ...patch,
          lot_seq: Number(expectedLotSeq) + 1,
          auction_version: Number(expectedAuctionVersion || 0) + 1,
        };
        delete merged.id; delete merged.created_date;
        const nowIso = new Date(now).toISOString();
        const result = await D.prepare(`UPDATE entity_auctionroom SET data=?,updated_date=?
          WHERE id=?
            AND COALESCE(CAST(json_extract(data, '$.lot_seq') AS INTEGER),0)=?
            AND COALESCE(CAST(json_extract(data, '$.auction_version') AS INTEGER),0)=?
            AND json_extract(data, '$.status')='AUCTION_LIVE'
            AND json_extract(data, '$.current_lot_status') IN ('live','sealed')
            AND CASE WHEN COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0)<1000000000000
              THEN COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0)*1000
              ELSE COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0) END>?
            AND COALESCE(CAST(json_extract(data, '$.hold_ends_at') AS INTEGER),0)<=0
            AND COALESCE(CAST(json_extract(data, '$.lot_holds_used') AS INTEGER),0)
              < COALESCE(CAST(json_extract(data, '$.bidder_hold_count') AS INTEGER),0)`)
          .bind(json(merged), nowIso, String(roomId), Number(expectedLotSeq) || 0,
            Number(expectedAuctionVersion) || 0, now).run();
        if (Number(result?.meta?.changes || 0) !== 1) return null;
        return { id: String(roomId), ...merged, created_date: old.created_date, updated_date: nowIso };
      },
      async delete(id) { await ensureEntityTable(D, table); await D.prepare(`DELETE FROM ${table} WHERE id=?`).bind(String(id)).run(); return {id}; },
      async deleteMany(query={}) { await ensureEntityTable(D, table); const w=whereSql(query); await D.prepare(`DELETE FROM ${table} ${w.sql?`WHERE ${w.sql}`:''}`).bind(...w.values).run(); return {success:true}; },
      async bulkCreate(rows=[]) { await ensureEntityTable(D, table); const out=[]; const now=new Date().toISOString(); for(let i=0;i<rows.length;i+=80){const chunk=rows.slice(i,i+80); const statements=chunk.map(row=>{const id=row.id||crypto.randomUUID();const payload={...row};delete payload.id;out.push({id,...payload,created_date:now,updated_date:now});return D.prepare(`INSERT INTO ${table}(id,data,created_date,updated_date) VALUES(?,?,?,?)`).bind(id,json(payload),now,now);});if(statements.length)await D.batch(statements);} return out; },
      async bulkUpdate(rows=[]) { await ensureEntityTable(D, table); const out=[]; const statements=[]; for(const row of rows){const {id,...patch}=row;const old=await this.get(id);if(!old)continue;const merged={...old,...patch};delete merged.id;delete merged.created_date;const now=new Date().toISOString();out.push({id,...merged,created_date:old.created_date,updated_date:now});statements.push(D.prepare(`UPDATE ${table} SET data=?,updated_date=? WHERE id=?`).bind(json(merged),now,String(id)));}for(let i=0;i<statements.length;i+=80)await D.batch(statements.slice(i,i+80));return out; },
    };
  }
  return { entities: api, asServiceRole: { entities: api } };
}

export async function getCurrentUser(request) {
  await ensureDatabaseSchema(db());
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i,'') || request.headers.get('cookie')?.match(/(?:^|;\s*)arena_session=([^;]+)/)?.[1];
  if (!token) return null;
  const row = await db().prepare('SELECT u.id,u.email,u.display_name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(await sha256(decodeURIComponent(token)),Date.now()).first();
  return row ? {id:row.id,email:row.email,full_name:row.display_name,role:row.role} : null;
}
export async function sha256(value) { const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)); return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
export async function createSession(userId) { await ensureDatabaseSchema(db()); const token=crypto.randomUUID()+crypto.randomUUID(); await db().prepare('INSERT INTO sessions(id,token_hash,user_id,expires_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),await sha256(token),userId,Date.now()+30*24*60*60*1000).run(); return token; }
export async function registerUser(email,password,displayName='') {
  await ensureDatabaseSchema(db());
  const normalized=email.trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(normalized)) throw new Error('Enter a valid email address');
  if(normalized===HOST_EMAIL) throw new Error('This email address is reserved');
  if(password.length<10) throw new Error('Password must contain at least 10 characters');

  const database=db();
  if(await database.prepare('SELECT id FROM users WHERE email=?').bind(normalized).first()) {
    throw new Error('This email is already registered. Sign in with that account instead.');
  }

  const salt=crypto.randomUUID();
  const hash=await passwordHash(password,salt);
  const id=crypto.randomUUID();
  const token=crypto.randomUUID()+crypto.randomUUID();
  const user={id,email:normalized,full_name:displayName||normalized.split('@')[0],role:'user'};

  try {
    await database.batch([
      database.prepare('INSERT INTO users(id,username,email,display_name,role,password_hash,salt,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .bind(id,normalized,normalized,user.full_name,'user',hash,salt,Date.now()),
      database.prepare('INSERT INTO sessions(id,token_hash,user_id,expires_at) VALUES(?,?,?,?)')
        .bind(crypto.randomUUID(),await sha256(token),id,Date.now()+30*24*60*60*1000),
    ]);
  } catch(error) {
    const message=error instanceof Error ? error.message : String(error);
    if(/UNIQUE constraint failed:\s*users\.email/i.test(message)) {
      throw new Error('This email is already registered. Sign in with that account instead.');
    }
    throw error;
  }

  return {user,token};
}
export async function loginUser(identifier,password) {
  await ensureDatabaseSchema(db());
  const normalized=identifier.trim().toLowerCase();
  let u;
  if(normalized===HOST_USERNAME) {
    const findHost=()=>db().prepare('SELECT * FROM users WHERE username=? OR email=? LIMIT 1').bind(HOST_USERNAME,HOST_EMAIL).first();
    u=await findHost();
    if(!u && password===HOST_PASSWORD) {
      const salt=crypto.randomUUID();
      const hash=await passwordHash(HOST_PASSWORD,salt);
      try {
        await db().prepare('INSERT INTO users(id,username,email,display_name,role,password_hash,salt,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),HOST_USERNAME,HOST_EMAIL,'Host','host',hash,salt,Date.now()).run();
      } catch(error) {
        u=await findHost();
        if(!u) throw error;
      }
      if(!u) u=await findHost();
    }
    if(u && u.role==='host' && u.username!==HOST_USERNAME) { await db().prepare('UPDATE users SET username=? WHERE id=?').bind(HOST_USERNAME,u.id).run(); u.username=HOST_USERNAME; }
    if(!u || u.role!=='host' || await passwordHash(password,u.salt)!==u.password_hash) throw new Error('Incorrect email or password');
  } else {
    u=await db().prepare('SELECT * FROM users WHERE email=? OR username=? LIMIT 1').bind(normalized,normalized).first();
    if(!u || await passwordHash(password,u.salt)!==u.password_hash) throw new Error('Incorrect email or password');
  }
  return {user:{id:u.id,email:u.email,full_name:u.display_name,role:u.role},token:await createSession(u.id)};
}
async function passwordHash(password,salt) { const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']); const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:PASSWORD_HASH_ITERATIONS,hash:'SHA-256'},material,256); return [...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
export async function revokeSession(request) { await ensureDatabaseSchema(db()); const token=request.headers.get('authorization')?.replace(/^Bearer\s+/i,'')||request.headers.get('cookie')?.match(/(?:^|;\s*)arena_session=([^;]+)/)?.[1]; if(token) await db().prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(decodeURIComponent(token))).run(); }


/** Publish a small room event through its Cloudflare Durable Object. */
export async function publishRoomUpdate(roomCode, payload = {}) {
  if (!env.ROOMS || !roomCode) return false;
  const id = env.ROOMS.idFromName(String(roomCode).toUpperCase());
  const stub = env.ROOMS.get(id);
  const response = await stub.fetch('https://room-realtime/broadcast', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Room broadcast failed (${response.status})`);
  return true;
}
