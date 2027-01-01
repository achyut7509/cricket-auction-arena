import { createStartHandler, defaultStreamHandler } from '@tanstack/react-start/server';
import { entityStore, getCurrentUser } from './lib/db.server.js';
import { postgresDatabase, withPostgresRequest } from './lib/postgres.server.js';
import { settleExpiredRoom } from './lib/server-fns.js';

// TanStack Start's current API expects a handler option. Passing a callback
// that returns defaultStreamHandler itself causes SSR to return no Response.
const handler = createStartHandler({ handler: defaultStreamHandler });

// Bump this identifier for every production repair so the deployed Worker can
// be distinguished from stale Cloudflare deployments and cached frontend builds.
export const AUCTION_BUILD_ID = '2027-01-01-bidder-capacity-r1';

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
}

function realtimeRoomState(room) {
    if (!room) return null;
    const fields = [
        'id', 'room_code', 'status', 'auction_type', 'current_lot_status', 'current_lot_key',
        'current_lot_name', 'current_lot_base', 'current_high_bid', 'current_high_bidder_id',
        'current_high_bidder_name', 'bid_count', 'lot_ends_at', 'hold_ends_at', 'paused_remaining',
        'auction_version', 'lot_seq', 'sold_count', 'unsold_count', 'pool_size', 'event_sequence',
        'last_bid_extended_at', 'timer_extension_count', 'base_bid_increment', 'minimum_custom_bid_increment', 'bid_increment', 'custom_bidding_enabled', 'unsold_round_started', 'auction_round', 'first_round_sold_count', 'second_round_sold_count', 'unsold_round_total',
        'last_sold_name', 'last_sold_price', 'last_sold_to',
        'ended_at', 'leadership_deadline_at', 'leadership_finalized_at', 'tournament_started_at',
        'tournament_expected_matches', 'tournament_status', 'match_format', 'tournament_format', 'matches_played',
    ];
    return Object.fromEntries(fields.filter((key) => room[key] !== undefined).map((key) => [key, room[key]]));
}

export default {
    async fetch(request, workerEnv, ctx) {
        const run = async () => {
        const url = new URL(request.url);
        if (url.pathname === '/api/version') {
            return json({
                app: 'Cricket Auction Arena',
                build: AUCTION_BUILD_ID,
                worker: AUCTION_BUILD_ID,
                timestamp: '2027-01-01',
            });
        }
        if (url.pathname === '/api/admin/live') {
            if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ ok: false, error: 'WebSocket upgrade required.' }, 426);
            const user = await getCurrentUser(request);
            if (!user || user.role !== 'GLOBAL_SUPER_ADMIN') return json({ ok: false, error: 'Global Super Admin access required.' }, user ? 403 : 401);
            if (!workerEnv.ROOMS) return json({ ok: false, error: 'Live admin dashboard is not configured.' }, 503);
            const stub = workerEnv.ROOMS.get(workerEnv.ROOMS.idFromName('GLOBAL_ADMIN_DASHBOARD'));
            return stub.fetch(request);
        }
        const match = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,12})\/live$/i);
        if (match) {
            if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
                return json({ ok: false, error: 'WebSocket upgrade required.' }, 426);
            }
            const user = await getCurrentUser(request);
            if (!user) return json({ ok: false, error: 'Sign in to join this live auction.' }, 401);
            if (!workerEnv.ROOMS || !workerEnv.HYPERDRIVE) return json({ ok: false, error: 'Live auction service is not configured.' }, 503);

            const roomCode = match[1].toUpperCase();
            const database = postgresDatabase(workerEnv);
            const roomRow = await database.prepare(
                `SELECT id, data FROM entity_auctionroom WHERE upper(json_extract(data, '$.room_code')) = ? LIMIT 1`,
            ).bind(roomCode).first();
            if (!roomRow) return json({ ok: false, error: 'Auction room not found.' }, 404);
            const room = typeof roomRow.data === 'string' ? JSON.parse(roomRow.data || '{}') : roomRow.data || {};
            if (room.status === 'DELETED' || room.deletion_status === 'deleted') {
                return json({ ok: false, error: 'This auction is no longer available.' }, 410);
            }

            const isController = user.role === 'GLOBAL_SUPER_ADMIN'
                || room.host_user_id === user.id || room.created_by === user.id;
            const participant = await database.prepare(
                `SELECT id, data FROM entity_auctionparticipant WHERE json_extract(data, '$.room_id') = ? AND json_extract(data, '$.user_id') = ? LIMIT 1`,
            ).bind(roomRow.id, user.id).first();
            if (room.visibility === 'private' && !isController && !participant) {
                return json({ ok: false, error: 'You are not a member of this private auction.' }, 403);
            }

            const stub = workerEnv.ROOMS.get(workerEnv.ROOMS.idFromName(roomCode));
            // Forward the original Upgrade request intact; authorization was
            // already checked above and the Durable Object only broadcasts room events.
            return stub.fetch(request);
        }
        return handler(request);
        };
        return workerEnv.HYPERDRIVE ? withPostgresRequest(workerEnv, run) : run();
    },
};

/**
 * One SQLite-backed Durable Object per auction room. WebSocket hibernation keeps
 * idle spectator connections inexpensive; bid events are small invalidation/state
 * messages, so spectators do not poll D1 for every bid.
 */
export class RoomRealtimeDurableObject {
    constructor(state, env) {
        this.state = state;
        this.env = env;
    }

    async fetch(request) {
        const run = async () => {
        const url = new URL(request.url);
        if (url.pathname === '/broadcast' && request.method === 'POST') {
            const payload = await request.json();
            if (payload.room?.room_code) await this.state.storage.put('roomCode', String(payload.room.room_code).toUpperCase());
            const room = payload.room;
            if (room?.status === 'AUCTION_HELD' && Number(room.hold_ends_at) > 0) {
                await this.state.storage.setAlarm(Number(room.hold_ends_at));
            } else if (room?.status === 'AUCTION_LIVE' && ['live', 'sealed'].includes(room.current_lot_status) && Number(room.lot_ends_at) > 0) {
                const rawDeadline = Number(room.lot_ends_at);
                await this.state.storage.setAlarm(rawDeadline < 1_000_000_000_000 ? rawDeadline * 1000 : rawDeadline);
            } else if (room && (room.status !== 'AUCTION_LIVE' || !['live', 'sealed'].includes(room.current_lot_status))) {
                await this.state.storage.deleteAlarm();
            }
            if (['auction-terminated', 'room-deleted'].includes(payload.type)) await this.state.storage.deleteAlarm();
            const message = JSON.stringify(payload);
            let delivered = 0;
            for (const socket of this.state.getWebSockets()) {
                try {
                    socket.send(message);
                    delivered += 1;
                    if (['auction-terminated', 'room-deleted'].includes(payload.type)) socket.close(4001, payload.type === 'auction-terminated' ? 'Auction deleted by Super Admin' : 'Auction deleted');
                } catch {
                    try { socket.close(1011, 'Broadcast failed'); } catch { /* already closed */ }
                }
            }
            return json({ ok: true, delivered });
        }

        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            return json({ ok: false, error: 'WebSocket upgrade required.' }, 426);
        }
        const pair = new WebSocketPair();
        const client = pair[0];
        const server = pair[1];
        const roomMatch = url.pathname.match(/\/rooms\/([A-Z0-9]{4,12})\/live$/i);
        const roomCode = roomMatch?.[1]?.toUpperCase() || '';
        this.state.acceptWebSocket(server);
        server.serializeAttachment({ connectedAt: Date.now() });
        if (roomCode && this.env.HYPERDRIVE) {
            await this.state.storage.put('roomCode', roomCode);
            const row = await postgresDatabase(this.env).prepare(`SELECT data FROM entity_auctionroom WHERE upper(json_extract(data, '$.room_code'))=? LIMIT 1`).bind(roomCode).first();
            if (row) {
                const room = typeof row.data === 'string' ? JSON.parse(row.data || '{}') : row.data || {};
                const rawDeadline = Number(room.lot_ends_at || 0);
                const deadline = rawDeadline > 0 && rawDeadline < 1_000_000_000_000 ? rawDeadline * 1000 : rawDeadline;
                if (room.status === 'AUCTION_HELD' && Number(room.hold_ends_at || 0) > Date.now()) {
                    await this.state.storage.setAlarm(Number(room.hold_ends_at));
                } else if (room.status === 'AUCTION_LIVE' && ['live', 'sealed'].includes(room.current_lot_status) && deadline > Date.now()) {
                    await this.state.storage.setAlarm(deadline);
                } else if (room.status === 'AUCTION_LIVE' && ['live', 'sealed'].includes(room.current_lot_status) && deadline > 0 && deadline <= Date.now()) {
                    // Do not rely on a connected browser to settle an expired lot.
                    // Re-arm the alarm so the server completes settlement after
                    // reconnects, tab closures, or missed client events.
                    await this.state.storage.setAlarm(Date.now() + 100);
                    server.send(JSON.stringify({ type: 'lot_expired', serverNow: Date.now(), room: { room_code: roomCode, status: room.status, current_lot_status: room.current_lot_status, lot_ends_at: deadline } }));
                }
            }
        }
        server.send(JSON.stringify({ type: 'connected', serverNow: Date.now() }));
        return new Response(null, { status: 101, webSocket: client });
        };
        return this.env.HYPERDRIVE ? withPostgresRequest(this.env, run) : run();
    }

    async alarm() {
        if (!this.env.HYPERDRIVE) return;
        return withPostgresRequest(this.env, async () => {
        const roomCode = await this.state.storage.get('roomCode');
        if (!roomCode || !this.env.HYPERDRIVE) return;
        const database = postgresDatabase(this.env);
        const row = await database.prepare(`SELECT id, data FROM entity_auctionroom WHERE upper(json_extract(data, '$.room_code'))=? LIMIT 1`).bind(roomCode).first();
        if (!row) return;
        const room = typeof row.data === 'string' ? JSON.parse(row.data || '{}') : row.data || {};
        const now = Date.now();

        // Legacy rooms may contain epoch seconds. Normalize before comparing
        // deadlines or scheduling the Durable Object alarm.
        const rawLotDeadline = Number(room.lot_ends_at || 0);
        if (rawLotDeadline > 0 && rawLotDeadline < 1_000_000_000_000) {
            room.lot_ends_at = rawLotDeadline * 1000;
        }

        // Bidder holds are server-timed too. Resume the frozen lot even if the
        // host's browser is closed, then broadcast the authoritative new deadline.
        if (room.status === 'AUCTION_HELD') {
            const holdEndsAt = Number(room.hold_ends_at || 0);
            if (holdEndsAt > now) {
                await this.state.storage.setAlarm(holdEndsAt);
                return;
            }
            const resumed = {
                ...room,
                status: 'AUCTION_LIVE',
                lot_ends_at: now + Math.max(1000, Number(room.paused_remaining || 1000)),
                paused_remaining: 0,
                hold_ends_at: 0,
                active_hold_by: '',
                lot_seq: Number(room.lot_seq || 0) + 1,
                auction_version: Number(room.auction_version || 0) + 1,
            };
            const update = await database.prepare(`UPDATE entity_auctionroom SET data=?,updated_date=?
                WHERE id=? AND json_extract(data, '$.status')='AUCTION_HELD'
                AND COALESCE(CAST(json_extract(data, '$.hold_ends_at') AS INTEGER),0)=?`)
                .bind(JSON.stringify(resumed), new Date(now).toISOString(), row.id, holdEndsAt).run();
            if (Number(update?.meta?.changes || 0) !== 1) return;
            await this.state.storage.setAlarm(resumed.lot_ends_at);
            const payload = JSON.stringify({
                type: 'room_changed', refresh: true, serverNow: now,
                room: {
                    room_code: roomCode, status: resumed.status, current_lot_status: resumed.current_lot_status,
                    current_lot_key: resumed.current_lot_key, current_lot_name: resumed.current_lot_name,
                    current_lot_base: resumed.current_lot_base, current_high_bid: resumed.current_high_bid,
                    current_high_bidder_id: resumed.current_high_bidder_id, current_high_bidder_name: resumed.current_high_bidder_name,
                    lot_ends_at: resumed.lot_ends_at, hold_ends_at: 0, paused_remaining: 0,
                    auction_version: resumed.auction_version, lot_seq: resumed.lot_seq,
                },
            });
            for (const socket of this.state.getWebSockets()) { try { socket.send(payload); } catch { /* socket closed */ } }
            return;
        }

        if (room.status !== 'AUCTION_LIVE' || !['live', 'sealed'].includes(room.current_lot_status)) return;
        const rawDeadline = Number(room.lot_ends_at || 0);
        const deadline = rawDeadline > 0 && rawDeadline < 1_000_000_000_000 ? rawDeadline * 1000 : rawDeadline;
        if (!deadline) return;
        if (deadline > now) {
            await this.state.storage.setAlarm(deadline);
            return;
        }
        // Settlement is performed server-side by the Durable Object alarm, not
        // delegated solely to an open browser. PostgreSQL's lot-sequence CAS makes this
        // safe if a connected client also attempts settlement at the same moment.
        let result;
        try {
            result = await settleExpiredRoom(
                entityStore(database).asServiceRole,
                roomCode,
                'durable-object',
                'Auctioneer',
                false,
            );
        } catch (error) {
            // Retry shortly on transient database failures; the persisted deadline still
            // rejects every late bid while the settlement retry is pending.
            await this.state.storage.setAlarm(Date.now() + 1000);
            return;
        }

        const latestRow = await database.prepare(`SELECT data FROM entity_auctionroom WHERE upper(json_extract(data, '$.room_code'))=? LIMIT 1`).bind(roomCode).first();
        const latestRoom = latestRow
            ? (typeof latestRow.data === 'string' ? JSON.parse(latestRow.data || '{}') : latestRow.data || {})
            : result?.room;
        if (latestRoom?.status === 'AUCTION_LIVE' && ['live', 'sealed'].includes(latestRoom.current_lot_status) && Number(latestRoom.lot_ends_at) > Date.now()) {
            await this.state.storage.setAlarm(Number(latestRoom.lot_ends_at));
        } else if (latestRoom?.status === 'AUCTION_LIVE' && ['live', 'sealed'].includes(latestRoom.current_lot_status) && Number(latestRoom.lot_ends_at) > 0) {
            // Retry a still-open but already-expired lot if another state writer won the CAS.
            await this.state.storage.setAlarm(Date.now() + 1000);
        } else if (latestRoom?.status === 'AUCTION_HELD' && Number(latestRoom.hold_ends_at) > Date.now()) {
            await this.state.storage.setAlarm(Number(latestRoom.hold_ends_at));
        } else {
            await this.state.storage.deleteAlarm();
        }
        const event = JSON.stringify({
            type: 'room_changed', refresh: true, serverNow: Date.now(),
            room: realtimeRoomState(latestRoom),
            settlement: result?.ok ? { soldTo: result.soldTo, price: result.price } : null,
        });
        for (const socket of this.state.getWebSockets()) {
            try { socket.send(event); } catch { try { socket.close(1011, 'Lot settlement notification failed'); } catch { /* closed */ } }
        }
        });
    }

    async webSocketMessage(socket, message) {
        if (message === 'ping') {
            try { socket.send(JSON.stringify({ type: 'pong', serverNow: Date.now() })); } catch { /* socket closed */ }
        }
    }

    async webSocketClose(socket) {
        try { socket.close(); } catch { /* already closed */ }
    }

    async webSocketError(socket) {
        try { socket.close(1011, 'WebSocket error'); } catch { /* already closed */ }
    }
}
