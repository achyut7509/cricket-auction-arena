import { getLotEndAfterBid, isInsideFinalBidWindow } from "@/lib/bid-rules";
import { env } from 'cloudflare:workers';
import { postgresDatabase } from "@/lib/postgres.server";
import { passwordHash } from "@/lib/password-hash";
import { getUniqueActiveBidders } from "@/lib/auction-participants";

const TABLES = ['AuctionBid','AuctionDeletionAudit','AuctionEvent','AuctionParticipant','AuctionPlayerPool','AuctionPlayerSnapshot','AuctionPurseTransaction','AuctionResult','AuctionRoom','AuctionSetting','ImportHistory','Match','MatchDelivery','MatchPlayerPerformance','PlatformConfig','PlayerMaster','PointsTable','ScoringConfiguration','TeamSquad','TournamentLeaderboardSnapshot','User'];
const HOST_USERNAME = 'host@123';
const HOST_EMAIL = 'host@local.invalid';
const HOST_PASSWORD = env.SUPER_ADMIN_PASSWORD || env.HOST_ADMIN_PASSWORD || ''; 
const tableName = (name) => {
  if (!TABLES.includes(name)) throw new Error(`Unknown entity: ${name}`);
  return `entity_${name.toLowerCase()}`;
};
const db = () => postgresDatabase(env);
const entityTableNames = new Set(TABLES.map(tableName));
// Migrations create the tables offline; runtime only validates generated table names.
function ensureEntityTable(_database, table) {
  if (!entityTableNames.has(table)) throw new Error(`Unknown entity table: ${table}`);
}
const parse = (row) => row ? ({ id: row.id, ...(typeof row.data === 'string' ? JSON.parse(row.data) : row.data), created_date: row.created_date, updated_date: row.updated_date }) : null;
const json = (value) => JSON.stringify(value ?? {});

async function reconcileAuctionRoomParticipants(database, client, roomId) {
  const roomRow = await database.prepare("SELECT * FROM entity_auctionroom WHERE id=? FOR UPDATE")
    .bind(String(roomId))
    .first(client);
  if (!roomRow) return { ok: false, error: "Room not found." };
  const room = parse(roomRow);
  const maxBidders = Math.max(1, Number(room.max_bidders) || 10);
  const bidderRows = await database.prepare(`
    SELECT * FROM entity_auctionparticipant
    WHERE json_extract(data, '$.room_id') = ?
      AND COALESCE(data ->> 'leave_status', '') <> 'left'
      AND COALESCE(data ->> 'is_spectator', 'false') <> 'true'
      AND COALESCE(data ->> 'participant_role', 'bidder') <> 'spectator'
    ORDER BY created_date ASC, id ASC
    FOR UPDATE
  `).bind(String(roomId)).all(client);
  const activeBidders = (bidderRows.results || []).map(parse);
  const capacityApplies = ["WAITING", "READY"].includes(room.status);
  const bidders = getUniqueActiveBidders(
    activeBidders,
    capacityApplies ? maxBidders : Number.POSITIVE_INFINITY,
  );

  if (!capacityApplies) {
    return { ok: true, room, bidders, maxBidders, excessBidders: [], repaired: false };
  }

  const keptIds = new Set(bidders.map((participant) => participant.id));
  const excessBidders = activeBidders.filter((participant) => !keptIds.has(participant.id));
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  for (const participant of excessBidders) {
    const updated = {
      ...participant,
      leave_status: "left",
      left_at: now,
      connection_status: "disconnected",
      is_spectator: true,
      participant_role: "spectator",
      capacity_reconciled_at: now,
    };
    delete updated.id;
    delete updated.created_date;
    delete updated.updated_date;
    await database.prepare("UPDATE entity_auctionparticipant SET data=?, updated_date=? WHERE id=?")
      .bind(json(updated), nowIso, String(participant.id))
      .run(client);
  }

  const spectatorRow = await database.prepare(`
    SELECT COUNT(DISTINCT COALESCE(NULLIF(data ->> 'user_id', ''), id)) AS count
    FROM entity_auctionparticipant
    WHERE json_extract(data, '$.room_id') = ?
      AND COALESCE(data ->> 'leave_status', '') <> 'left'
      AND (
        COALESCE(data ->> 'is_spectator', 'false') = 'true'
        OR data ->> 'participant_role' = 'spectator'
      )
  `).bind(String(roomId)).first(client);
  const spectatorCount = Number(spectatorRow?.count || 0);
  const expectedStatus = bidders.length >= 2 ? "READY" : "WAITING";
  const repaired = excessBidders.length > 0
    || Number(room.bidder_count || 0) !== bidders.length
    || Number(room.spectator_count || 0) !== spectatorCount
    || Number(room.participant_count || 0) !== bidders.length + spectatorCount
    || room.status !== expectedStatus;
  const nextRoom = {
    ...room,
    bidder_count: bidders.length,
    spectator_count: spectatorCount,
    participant_count: bidders.length + spectatorCount,
    status: expectedStatus,
  };
  const roomData = { ...nextRoom };
  delete roomData.id;
  delete roomData.created_date;
  delete roomData.updated_date;
  await database.prepare("UPDATE entity_auctionroom SET data=?, updated_date=? WHERE id=?")
    .bind(json(roomData), nowIso, String(roomId))
    .run(client);

  return { ok: true, room: nextRoom, bidders, maxBidders, excessBidders, repaired };
}

function whereSql(query = {}) {
  const clauses = [], values = [];
  for (const [key, condition] of Object.entries(query)) {
    if (key === '$or' && Array.isArray(condition)) {
      const ors = condition.map((part) => { const nested = whereSql(part); values.push(...nested.values); return `(${nested.sql || '1=1'})`; });
      clauses.push(`(${ors.join(' OR ')})`); continue;
    }
    if (!/^[a-zA-Z_][\w]*$/.test(key)) throw new Error('Invalid filter field');
    const path = `data ->> '${key}'`;
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      for (const [op, value] of Object.entries(condition)) {
        if (op === '$in') { if (!value.length) clauses.push('1=0'); else { clauses.push(`${path} IN (${value.map(() => '?').join(',')})`); values.push(...value); } }
        else if (op === '$ne') { clauses.push(`${path} != ?`); values.push(value); }
        else if (op === '$gt' || op === '$gte' || op === '$lt' || op === '$lte') { const comparePath = typeof value === 'number' ? `NULLIF(${path}, '')::numeric` : path; clauses.push(`${comparePath} ${({$gt:'>',$gte:'>=',$lt:'<',$lte:'<='})[op]} ?`); values.push(value); }
        else if (op === '$exists') clauses.push(value ? `${path} IS NOT NULL` : `${path} IS NULL`);
      }
    } else { const comparePath = typeof condition === 'number' ? `NULLIF(${path}, '')::numeric` : path; clauses.push(`${comparePath} = ?`); values.push(condition); }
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
      async filter(query = {}, options = {}) { await ensureEntityTable(D, table); const w=whereSql(query); const sort=String(options.sort||'').trim(); let order='created_date DESC'; if(sort){const desc=sort.startsWith('-');const field=sort.replace(/^-/, '');if(!/^[a-zA-Z_][\w]*$/.test(field))throw new Error('Invalid sort field');const column=field==='created_date'||field==='updated_date'?field:`data->'${field}'`;order=`${column} ${desc?'DESC':'ASC'}`;} const limit=Math.max(1,Math.min(Number(options.limit)||100,10000)); const offset=Math.max(0,Number(options.offset)||0); const sql=`SELECT * FROM ${table} ${w.sql?`WHERE ${w.sql}`:''} ORDER BY ${order} LIMIT ? OFFSET ?`; const result=await D.prepare(sql).bind(...w.values,limit,offset).all(); return { items:(result.results||[]).map(parse), count:(result.results||[]).length }; },
      async list(options={}) { return (await this.filter({},options)).items; },
      async count(query={}) { await ensureEntityTable(D, table); const w=whereSql(query); const row=await D.prepare(`SELECT COUNT(*) AS n FROM ${table} ${w.sql?`WHERE ${w.sql}`:''}`).bind(...w.values).first(); return row?.n||0; },
      async update(id, patch) { await ensureEntityTable(D, table); const old=await this.get(id); if(!old) throw new Error(`${name} record not found`); const merged={...old,...patch}; delete merged.id; delete merged.created_date; const now=new Date().toISOString(); await D.prepare(`UPDATE ${table} SET data=?,updated_date=? WHERE id=?`).bind(json(merged),now,String(id)).run(); return {id,...merged,created_date:old.created_date,updated_date:now}; },
      // Atomic compare-and-swap: the version check happens inside the PostgreSQL UPDATE.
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
        const finalWindowValue = Number(old.countdown_extension_seconds ?? 15);
        const finalWindowSeconds = Number.isFinite(finalWindowValue) ? Math.min(600, Math.max(0, finalWindowValue)) : 15;
        const extendFinalWindow = isInsideFinalBidWindow(previousDeadline, acceptanceNow, finalWindowSeconds);
        const merged = {
          ...old,
          ...patch,
          // Keep the original countdown running; only late bids receive a buffer.
          lot_ends_at: getLotEndAfterBid(previousDeadline, acceptanceNow, finalWindowSeconds),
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
            AND COALESCE(CAST(json_extract(data, '$.lot_ends_at') AS INTEGER),0)>?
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
        // Keep bid-history winner transitions in the same PostgreSQL transaction as the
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
      async delete(id) { await ensureEntityTable(D, table); await D.prepare(`DELETE FROM ${table} WHERE id=?`).bind(String(id)).run(); return {id}; },
      async deleteMany(query={}) { await ensureEntityTable(D, table); const w=whereSql(query); await D.prepare(`DELETE FROM ${table} ${w.sql?`WHERE ${w.sql}`:''}`).bind(...w.values).run(); return {success:true}; },
      async bulkCreate(rows=[]) { await ensureEntityTable(D, table); const out=[]; const now=new Date().toISOString(); for(let i=0;i<rows.length;i+=80){const chunk=rows.slice(i,i+80); const statements=chunk.map(row=>{const id=row.id||crypto.randomUUID();const payload={...row};delete payload.id;out.push({id,...payload,created_date:now,updated_date:now});return D.prepare(`INSERT INTO ${table}(id,data,created_date,updated_date) VALUES(?,?,?,?)`).bind(id,json(payload),now,now);});if(statements.length)await D.batch(statements);} return out; },
      async bulkUpdate(rows=[]) { await ensureEntityTable(D, table); const out=[]; const statements=[]; for(const row of rows){const {id,...patch}=row;const old=await this.get(id);if(!old)continue;const merged={...old,...patch};delete merged.id;delete merged.created_date;const now=new Date().toISOString();out.push({id,...merged,created_date:old.created_date,updated_date:now});statements.push(D.prepare(`UPDATE ${table} SET data=?,updated_date=? WHERE id=?`).bind(json(merged),now,String(id)));}for(let i=0;i<statements.length;i+=80)await D.batch(statements.slice(i,i+80));return out; },
    };
  }
  api.AuctionParticipant.reconcileAuctionRoom = async (roomId) =>
    D.transaction((client) => reconcileAuctionRoomParticipants(D, client, roomId));
  api.AuctionParticipant.joinAuctionRoom = async (roomId, userId, participantData) =>
    D.transaction(async (client) => {
      const reconciliation = await reconcileAuctionRoomParticipants(D, client, roomId);
      if (!reconciliation.ok) return reconciliation;
      const room = reconciliation.room;
      if (room.status === "DELETED" || room.deletion_status === "deleted") {
        return { ok: false, error: "This auction has been deleted." };
      }
      if (participantData.participant_role !== "spectator" && !["WAITING", "READY"].includes(room.status)) {
        return { ok: false, error: "This auction has already started." };
      }

      const maxBidders = reconciliation.maxBidders;
      const canonicalBidders = reconciliation.bidders;
      const excessBidders = reconciliation.excessBidders || [];
      const bidderCountWasStale = reconciliation.repaired;
      const now = Date.now();
      const nowIso = new Date(now).toISOString();

      const userRows = await D.prepare(`
        SELECT * FROM entity_auctionparticipant
        WHERE json_extract(data, '$.room_id') = ?
          AND json_extract(data, '$.user_id') = ?
        ORDER BY created_date ASC, id ASC
        FOR UPDATE
      `).bind(String(roomId), String(userId)).all(client);
      const existingRows = (userRows.results || []).map(parse);
      const existingActive = existingRows.find((participant) => participant.leave_status !== "left");
      const wasDemoted = excessBidders.some((participant) => String(participant.user_id) === String(userId));
      let joinedParticipant = null;
      let rejoined = false;
      let full = false;
      let bidderCount = canonicalBidders.length;

      if (existingActive) {
        joinedParticipant = {
          ...existingActive,
          connection_status: "connected",
          leave_status: "",
          reconnected_at: now,
        };
        const updated = { ...joinedParticipant };
        delete updated.id;
        delete updated.created_date;
        delete updated.updated_date;
        await D.prepare("UPDATE entity_auctionparticipant SET data=?, updated_date=? WHERE id=?")
          .bind(json(updated), nowIso, String(existingActive.id))
          .run(client);
        rejoined = true;
      } else {
        const previousParticipant = existingRows[0];
        const isPreviousSpectator = previousParticipant
          && (previousParticipant.is_spectator || previousParticipant.participant_role === "spectator");
        const wantsBidder = participantData.participant_role !== "spectator";

        if (wantsBidder && (wasDemoted || bidderCount >= maxBidders)) {
          full = true;
        } else if (previousParticipant) {
          joinedParticipant = {
            ...previousParticipant,
            connection_status: "connected",
            leave_status: "",
            reconnected_at: now,
          };
          const updated = { ...joinedParticipant };
          delete updated.id;
          delete updated.created_date;
          delete updated.updated_date;
          await D.prepare("UPDATE entity_auctionparticipant SET data=?, updated_date=? WHERE id=?")
            .bind(json(updated), nowIso, String(previousParticipant.id))
            .run(client);
          if (!isPreviousSpectator) {
            canonicalBidders.push(joinedParticipant);
            bidderCount += 1;
          }
          rejoined = true;
        } else if (wantsBidder && bidderCount >= maxBidders) {
          full = true;
        } else {
          const id = participantData.id || crypto.randomUUID();
          const payload = { ...participantData };
          delete payload.id;
          await D.prepare("INSERT INTO entity_auctionparticipant(id,data,created_date,updated_date) VALUES(?,?,?,?)")
            .bind(id, json(payload), nowIso, nowIso)
            .run(client);
          joinedParticipant = { id, ...payload, created_date: nowIso, updated_date: nowIso };
          if (wantsBidder) {
            canonicalBidders.push(joinedParticipant);
            bidderCount += 1;
          }
        }
      }

      const spectatorRow = await D.prepare(`
        SELECT COUNT(DISTINCT COALESCE(NULLIF(data ->> 'user_id', ''), id)) AS count
        FROM entity_auctionparticipant
        WHERE json_extract(data, '$.room_id') = ?
          AND COALESCE(data ->> 'leave_status', '') <> 'left'
          AND (
            COALESCE(data ->> 'is_spectator', 'false') = 'true'
            OR data ->> 'participant_role' = 'spectator'
          )
      `).bind(String(roomId)).first(client);
      const spectatorCount = Number(spectatorRow?.count || 0);
      const actualBidderCount = canonicalBidders.length;
      const repaired = excessBidders.length > 0
        || bidderCountWasStale
        || Number(room.spectator_count || 0) !== spectatorCount
        || Number(room.participant_count || 0) !== actualBidderCount + spectatorCount;
      const nextRoom = {
        ...room,
        bidder_count: actualBidderCount,
        spectator_count: spectatorCount,
        participant_count: actualBidderCount + spectatorCount,
        status: ["WAITING", "READY"].includes(room.status)
          ? (actualBidderCount >= 2 ? "READY" : "WAITING")
          : room.status,
        lot_seq: Number(room.lot_seq || 0) + (joinedParticipant && !rejoined ? 1 : 0),
      };
      const roomData = { ...nextRoom };
      delete roomData.id;
      delete roomData.created_date;
      delete roomData.updated_date;
      await D.prepare("UPDATE entity_auctionroom SET data=?, updated_date=? WHERE id=?")
        .bind(json(roomData), nowIso, String(roomId))
        .run(client);

      if (full) {
        return {
          ok: false,
          error: `This room is full (${actualBidderCount}/${maxBidders} bidders).`,
          repaired,
          bidderCount: actualBidderCount,
          maxBidders,
        };
      }
      return {
        ok: true,
        roomCode: room.room_code,
        participantId: joinedParticipant.id,
        participant: joinedParticipant,
        rejoined,
        repaired,
        bidderCount: actualBidderCount,
        maxBidders,
      };
    });
  return { entities: api, asServiceRole: { entities: api } };
}

/** Authoritative Global Super Admin check. The caller ID comes from a valid server session;
 * role, username and reserved account email are re-read from PostgreSQL and never trusted from UI state. */
export async function isGlobalSuperAdminAccount(userId) {
  if (!userId) return false;
  const row = await db().prepare(
    'SELECT id FROM users WHERE id=? AND lower(username)=? AND role=? LIMIT 1'
  ).bind(String(userId), HOST_USERNAME, 'GLOBAL_SUPER_ADMIN').first();
  return Boolean(row);
}

export async function getCurrentUser(request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i,'') || request.headers.get('cookie')?.match(/(?:^|;\s*)arena_session=([^;]+)/)?.[1];
  if (!token) return null;
  const row = await db().prepare('SELECT u.id,u.email,u.username,u.display_name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(await sha256(decodeURIComponent(token)),Date.now()).first();
  return row ? {id:row.id,email:row.email,username:row.username,full_name:row.display_name,role:row.role === 'GLOBAL_SUPER_ADMIN' && String(row.username || '').toLowerCase() === HOST_USERNAME ? 'GLOBAL_SUPER_ADMIN' : row.role === 'GLOBAL_SUPER_ADMIN' ? 'user' : row.role} : null;
}
export async function sha256(value) { const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)); return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
export async function createSession(userId) { const token=crypto.randomUUID()+crypto.randomUUID(); await db().prepare('INSERT INTO sessions(id,token_hash,user_id,expires_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),await sha256(token),userId,Date.now()+30*24*60*60*1000).run(); return token; }
export async function registerUser(email,password,displayName='') {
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
    if(error?.code === '23505' && ['users_email_unique_idx', 'users_username_unique_idx'].includes(error.constraint)) {
      throw new Error('This email is already registered. Sign in with that account instead.');
    }
    throw error;
  }

  return {user,token};
}
export async function loginUser(identifier,password) {
  const normalized=identifier.trim().toLowerCase();
  let u;
  if(normalized===HOST_USERNAME) {
    const findHost=()=>db().prepare('SELECT * FROM users WHERE username=? OR email=? LIMIT 1').bind(HOST_USERNAME,HOST_EMAIL).first();
    u=await findHost();
    if(!u && HOST_PASSWORD && password===HOST_PASSWORD) {
      const salt=crypto.randomUUID();
      const hash=await passwordHash(HOST_PASSWORD,salt);
      try {
        await db().prepare('INSERT INTO users(id,username,email,display_name,role,password_hash,salt,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),HOST_USERNAME,HOST_EMAIL,'Global Super Admin','GLOBAL_SUPER_ADMIN',hash,salt,Date.now()).run();
      } catch(error) {
        u=await findHost();
        if(!u) throw error;
      }
      if(!u) u=await findHost();
    }
    if (!u && !HOST_PASSWORD) {
      throw new Error('Global Super Admin bootstrap is not configured. Set SUPER_ADMIN_PASSWORD in the Worker environment.');
    }
    if(u && String(u.username || '').toLowerCase()===HOST_USERNAME && u.role!=='GLOBAL_SUPER_ADMIN') { await db().prepare('UPDATE users SET role=? WHERE id=?').bind('GLOBAL_SUPER_ADMIN',u.id).run(); u.role='GLOBAL_SUPER_ADMIN'; }
    if(!u || String(u.username || '').toLowerCase()!==HOST_USERNAME || u.role!=='GLOBAL_SUPER_ADMIN' || await passwordHash(password,u.salt)!==u.password_hash) throw new Error('Incorrect email or password');
  } else {
    u=await db().prepare('SELECT * FROM users WHERE email=? OR username=? LIMIT 1').bind(normalized,normalized).first();
    if(!u || await passwordHash(password,u.salt)!==u.password_hash) throw new Error('Incorrect email or password');
  }
  return {user:{id:u.id,email:u.email,full_name:u.display_name,role:u.role},token:await createSession(u.id)};
}
export async function revokeSession(request) { const token=request.headers.get('authorization')?.replace(/^Bearer\s+/i,'')||request.headers.get('cookie')?.match(/(?:^|;\s*)arena_session=([^;]+)/)?.[1]; if(token) await db().prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(decodeURIComponent(token))).run(); }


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
  // One authenticated dashboard socket receives invalidation-only events across rooms.
  // No private room metadata or participant information is broadcast globally.
  try {
    const adminStub = env.ROOMS.get(env.ROOMS.idFromName('GLOBAL_ADMIN_DASHBOARD'));
    await adminStub.fetch('https://room-realtime/broadcast', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'admin-auction-updated', roomCode: String(roomCode).toUpperCase(), eventType: payload.type || 'room-updated' }),
    });
  } catch { /* Dashboard uses a bounded fallback refresh while the hub reconnects. */ }
  return true;
}

// Permanently remove one auction (active or completed) and every auction-scoped entity in
// a single PostgreSQL transaction. Global PlayerMaster and PlayerTournamentStats are omitted.
export async function permanentlyDeleteCompletedAuction(roomId, audit) {
  const D = db();
  const tables = [
    'entity_auctionbid', 'entity_auctionevent', 'entity_auctionparticipant',
    'entity_auctionplayerpool', 'entity_auctionplayersnapshot',
    'entity_auctionpursetransaction', 'entity_auctionresult', 'entity_auctionsetting',
    'entity_matchdelivery', 'entity_matchplayerperformance', 'entity_match',
    'entity_pointstable', 'entity_teamsquad',
  ];
  const matchRows = await D.prepare("SELECT id FROM entity_match WHERE json_extract(data, '$.room_id') = ?").bind(String(roomId)).all();
  const matchIds = (matchRows.results || []).map((row) => row.id);
  const statements = tables.map((table) => D.prepare(
    `DELETE FROM ${table} WHERE json_extract(data, '$.room_id') = ? OR json_extract(data, '$.auction_id') = ?`,
  ).bind(String(roomId), String(roomId)));
  if (matchIds.length) {
    const marks = matchIds.map(() => '?').join(',');
    statements.push(D.prepare(`DELETE FROM entity_matchdelivery WHERE json_extract(data, '$.match_id') IN (${marks})`).bind(...matchIds));
    statements.push(D.prepare(`DELETE FROM entity_matchplayerperformance WHERE json_extract(data, '$.match_id') IN (${marks})`).bind(...matchIds));
    statements.push(D.prepare(`DELETE FROM entity_pointstable WHERE json_extract(data, '$.match_id') IN (${marks})`).bind(...matchIds));
  }
  const auditId = crypto.randomUUID();
  const now = new Date().toISOString();
  statements.push(D.prepare('INSERT INTO entity_auctiondeletionaudit(id,data,created_date,updated_date) VALUES(?,?,?,?)').bind(auditId, JSON.stringify(audit || {}), now, now));
  statements.push(D.prepare('DELETE FROM entity_auctionroom WHERE id = ?').bind(String(roomId)));
  await D.batch(statements);
  return { success: true };
}

export async function countRegisteredUsers() { const row = await db().prepare('SELECT COUNT(*) AS total FROM users').first(); return Number(row?.total || 0); }
