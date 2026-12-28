// Server-only auction lot lifecycle (open, settle, broadcast).
// Kept out of server-fns.js: a plain exported function there stays in the browser
// bundle together with its db.server import, which makes `vite build` fail.
import { getInitialOpenBidDeadline } from "./bid-rules.js";
import { publishRoomUpdate } from "./db.server.js";

export const DEFAULTS = {
    bidTimerSeconds: 60,
    resetTimerSeconds: 10,
    sealedDurationSeconds: 30,
    minPlayerPrice: 20,
};
export async function loadRoom(db, roomCodeValue) {
    const rooms = await db.entities.AuctionRoom.filter({ room_code: String(roomCodeValue).toUpperCase() }, { limit: 1 });
    const room = rooms.items?.[0] || rooms[0];
    if (!room) return null;
    return room;
}

export function publicRoomState(room) {
    if (!room) return null;
    const fields = [
        "id", "room_code", "status", "auction_type", "current_lot_status", "current_lot_key",
        "current_lot_name", "current_lot_base", "current_high_bid", "current_high_bidder_id",
        "current_high_bidder_name", "bid_count", "lot_ends_at", "hold_ends_at", "paused_remaining",
        "auction_version", "lot_seq", "sold_count", "unsold_count", "pool_size", "event_sequence",
        "last_bid_extended_at", "timer_extension_count", "lot_holds_used", "lot_holds_remaining", "hold_started_at", "hold_status", "hold_player_key", "bidder_hold_count", "bidder_hold_seconds", "active_hold_by", "base_bid_increment", "minimum_custom_bid_increment", "bid_increment", "custom_bidding_enabled", "lot_started_at", "timer_state", "recent_bids",
        "unsold_round_started", "last_sold_name", "last_sold_price", "last_sold_to",
    ];
    return Object.fromEntries(fields.filter((key) => room[key] !== undefined).map((key) => [key, room[key]]));
}

// Tell every connected screen to re-read the room after a change.
export async function notifyRoom(db, room) {
    const latest = await db.entities.AuctionRoom.get(room.id);
    if (!latest) return;
    await publishRoomUpdate(latest.room_code, { type: "room_changed", refresh: true, room: publicRoomState(latest), serverNow: Date.now() }).catch(() => {});
}

export const NO_HOLD = {
    hold_status: "none", hold_started_at: 0, hold_ends_at: 0, hold_player_key: "",
    active_hold_by: "", active_hold_participant_id: "", active_hold_user_id: "",
};

/** The only way a HOLD ends: restore exactly the time that was left when it began.
 * Returns null when another request already did it (compare-and-swap).
 */
export async function resumeFromHold(db, room, actorName = "System") {
    const resumed = await casRoom(db, room, {
        ...NO_HOLD,
        status: "AUCTION_LIVE",
        lot_ends_at: Date.now() + Math.max(1, Number(room.paused_remaining || 1)),
        paused_remaining: 0,
        timer_state: "running",
    });
    if (resumed) await logEvent(db, room.id, "bidder_hold_ended", "Bidder hold ended; auction resumed", actorName);
    return resumed ? db.entities.AuctionRoom.get(room.id) : null;
}

export async function logEvent(db, roomId, event_type, message, actor_name = "") {
    const room = await db.entities.AuctionRoom.get(roomId);
    const sequence = Number(room?.event_sequence || room?.auction_version || 0) + 1;
    const version = Number(room?.auction_version || 0) + 1;
    await db.entities.AuctionRoom.update(roomId, {
        event_sequence: sequence,
        auction_version: version,
        last_event_at: Date.now(),
    });
    return db.entities.AuctionEvent.create({
        room_id: roomId,
        event_type,
        message,
        actor_name,
        event_id: crypto.randomUUID(),
        event_sequence: sequence,
        auction_version: version,
        server_timestamp: Date.now(),
    });
}

export async function casRoom(db, room, patch) {
    const expectedSeq = Number(room.lot_seq || 0);
    const updated = await db.entities.AuctionRoom.compareAndSwap(room.id, 'lot_seq', expectedSeq, {
        ...patch,
        lot_seq: expectedSeq + 1,
        auction_version: Number(room.auction_version || 0) + 1,
    });
    if (!updated) return null;
    if (patch.settle_token && updated.settle_token !== patch.settle_token) return null;
    return updated;
}

export async function nextAvailableLot(db, room, excludeKey) {
    const rows = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "available" },
        { sort: "nomination_order", limit: 25 },
    );
    const items = rows.items || rows;
    return items.find((p) => p.player_key !== excludeKey) || null;
}

export async function reactivateUnsoldPlayers(db, room, actorName = "Auctioneer", shouldBroadcast = true) {
    if (room.unsold_round_started) return { ok: false, reason: "already_started" };
    const availablePage = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "available" }, { limit: 1 },
    );
    if ((availablePage.items || availablePage).length) return { ok: false, reason: "available_remaining" };
    const page = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "unsold" },
        { sort: "nomination_order", limit: 5000 },
    );
    const unsold = page.items || page;
    if (!unsold.length) return { ok: false, reason: "none" };
    const updates = unsold.map((player, index) => ({
        id: player.id,
        status: "available",
        nomination_order: index + 1,
        queue_status: "queued",
    }));
    for (let i = 0; i < updates.length; i += 100) {
        await db.entities.AuctionPlayerPool.bulkUpdate(updates.slice(i, i + 100));
    }
    await db.entities.AuctionRoom.update(room.id, {
        unsold_round_started: true,
        unsold_count: 0,
        unsold_round_started_at: Date.now(),
        auction_version: Number(room.auction_version || 0) + 1,
    });
    const fresh = await db.entities.AuctionRoom.get(room.id);
    const first = await nextAvailableLot(db, fresh, "");
    if (first) await openLot(db, fresh, first, shouldBroadcast);
    await logEvent(db, room.id, "unsold_round_started", `Second-chance auction started with ${unsold.length} unsold players`, actorName);
    return { ok: true, count: unsold.length };
}

export async function openLot(db, room, player, shouldBroadcast = true) {
    // Every open-bid lot begins with the host-configured duration. The 15-second
    // anti-sniping extension is applied only after an accepted bid below 15 seconds.
    const serverNow = Date.now();
    const deadline = room.auction_type === "sealed"
        ? serverNow + (room.sealed_duration_seconds || DEFAULTS.sealedDurationSeconds) * 1000
        : getInitialOpenBidDeadline(serverNow, room.bid_timer_seconds || DEFAULTS.bidTimerSeconds);
    const patch = {
        lot_started_at: serverNow,
        timer_state: "running",
        current_lot_key: player.player_key,
        current_lot_name: player.full_name,
        current_lot_base: player.base_price,
        current_lot_status: room.auction_type === "sealed" ? "sealed" : "live",
        current_high_bid: 0,
        current_high_bidder_id: "",
        current_high_bidder_name: "",
        bid_count: 0,
        sealed_bid_count: 0,
        recent_bids: [],
        settle_token: "",
        last_bid_extended_at: 0,
        timer_extension_count: 0,
        ...NO_HOLD,
        lot_holds_used: 0,
        lot_holds_remaining: Math.min(3, Math.max(0, Number(room.bidder_hold_count || 0))),
        lot_ends_at: deadline,
    };
    const updated = await casRoom(db, room, patch);
    if (updated) {
        await db.entities.AuctionPlayerPool.update(player.id, { status: "nominated" });
        if (shouldBroadcast) await publishRoomUpdate(room.room_code, { type: "lot_changed", refresh: true, room: publicRoomState(updated), serverNow: Date.now() }).catch(() => {});
    }
    return updated;
}

export async function settleExpiredRoom(db, roomCodeValue, actorId = "system", actorName = "Auctioneer", shouldBroadcast = true) {
        const room = await loadRoom(db, roomCodeValue);
        if (!room) return { ok: false, error: "Room not found." };
        if (room.status !== "AUCTION_LIVE") return { ok: false, reason: "not_live" };
        if (!["live", "sealed"].includes(room.current_lot_status)) return { ok: false, reason: "not_open" };
        if (Date.now() < (room.lot_ends_at || 0)) return { ok: false, reason: "still_open" };

        const token = `${actorId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const locked = await casRoom(db, room, { current_lot_status: "settling", settle_token: token });
        if (!locked) return { ok: false, reason: "race" };

        const playerKey = room.current_lot_key;
        let winner = null;
        let price = 0;

        if (room.auction_type === "sealed") {
            const bidPage = await db.entities.AuctionBid.filter(
                { room_id: room.id, player_key: playerKey, sealed: true },
                { sort: "created_date", limit: 30 },
            );
            const sealedBids = (bidPage.items || bidPage).slice();
            sealedBids.sort((a, b) => (b.bid_amount - a.bid_amount) || (new Date(a.created_date) - new Date(b.created_date)));
            const participantsPage = await db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 20 });
            const byId = new Map((participantsPage.items || participantsPage).map((p) => [p.id, p]));
            for (const bid of sealedBids) {
                const p = byId.get(bid.bidder_id);
                if (!p) continue;
                if ((p.players_count || 0) >= room.squad_size) continue;
                if ((p.purse_remaining || 0) < bid.bid_amount) continue;
                winner = p;
                price = bid.bid_amount;
                break;
            }
            const reveal = sealedBids.map((b) => ({ id: b.id, amount: b.bid_amount, team: b.team_name, won: winner ? b.bidder_id === winner.id : false }));
            await db.entities.AuctionRoom.update(room.id, { recent_bids: reveal });
            for (const b of sealedBids) {
                await db.entities.AuctionBid.update(b.id, { status: winner && b.bidder_id === winner.id ? "winning" : "lost" });
            }
        } else if (room.current_high_bidder_id && (room.current_high_bid || 0) > 0) {
            const p = await db.entities.AuctionParticipant.get(room.current_high_bidder_id);
            if (p?.room_id === room.id && (p.players_count || 0) < room.squad_size && (p.purse_remaining || 0) >= room.current_high_bid) {
                winner = p;
                price = room.current_high_bid;
            }
        }

        const patch = {
            current_lot_status: "settled",
            settle_token: "",
            current_high_bidder_id: "",
            current_high_bidder_name: "",
        };

        if (winner) {
            const remaining = winner.purse_remaining - price;
            await db.entities.AuctionParticipant.update(winner.id, {
                purse_remaining: remaining,
                purse_spent: (winner.purse_spent || 0) + price,
                players_count: (winner.players_count || 0) + 1,
                highest_purchase: Math.max(winner.highest_purchase || 0, price),
                lowest_purchase: winner.lowest_purchase ? Math.min(winner.lowest_purchase, price) : price,
            });
            const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id, player_key: playerKey }, { limit: 1 });
            const poolRow = (poolPage.items || poolPage)[0];
            await db.entities.TeamSquad.create({
                room_id: room.id,
                participant_id: winner.id,
                user_id: winner.user_id,
                team_name: winner.team_name,
                player_key: playerKey,
                player_name: room.current_lot_name,
                playing_role: poolRow?.playing_role || "",
                nationality: poolRow?.nationality || "",
                purchase_price: price,
                performance_score: 0,
                batting_order: (winner.players_count || 0) + 1,
                is_captain: false,
                is_keeper: false,
            });
            await db.entities.AuctionPlayerSnapshot.create({
                room_id: room.id,
                player_key: playerKey,
                player_name: room.current_lot_name,
                base_price: room.current_lot_base,
                sold_price: price,
                winning_participant_id: winner.id,
                winning_team_name: winner.team_name,
                snapshot: poolRow ? { ...poolRow } : {},
            });
            await db.entities.AuctionPurseTransaction.create({
                room_id: room.id,
                participant_id: winner.id,
                player_key: playerKey,
                transaction_type: "purchase",
                amount: price,
                purse_before: winner.purse_remaining,
                purse_after: remaining,
            });
            if (poolRow) {
                await db.entities.AuctionPlayerPool.update(poolRow.id, {
                    status: "sold", sold_to: winner.id, sold_to_team: winner.team_name, sold_price: price,
                });
            }
            Object.assign(patch, {
                last_sold_key: playerKey, last_sold_name: room.current_lot_name,
                last_sold_price: price, last_sold_to: winner.team_name,
                sold_count: (room.sold_count || 0) + 1,
            });
            await logEvent(db, room.id, "player_sold", `${room.current_lot_name} sold to ${winner.team_name} for ${price}`, winner.team_name);
        } else {
            const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id, player_key: playerKey }, { limit: 1 });
            const poolRow = (poolPage.items || poolPage)[0];
            if (poolRow) await db.entities.AuctionPlayerPool.update(poolRow.id, { status: "unsold" });
            patch.unsold_count = (room.unsold_count || 0) + 1;
            patch.unsold_total_count = (room.unsold_total_count || room.unsold_count || 0) + 1;
            await logEvent(db, room.id, "player_unsold", `${room.current_lot_name} went unsold`, "Auctioneer");
        }

        await db.entities.AuctionRoom.update(room.id, { ...patch, lot_seq: (locked.lot_seq || 0) + 1 });
        const settled = await db.entities.AuctionRoom.get(room.id);
        if (shouldBroadcast) {
            await publishRoomUpdate(room.room_code, { type: 'lot_settled', refresh: true, room: publicRoomState(settled), serverNow: Date.now() }).catch(() => {});
        }

        // auto-nominate the next lot while teams still need players
        if (settled.auto_nominate && settled.status === "AUCTION_LIVE") {
            const participantsPage = await db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 20 });
            const teams = participantsPage.items || participantsPage;
            const stillBuying = teams.some((t) =>
                !t.is_spectator
                && t.participant_role !== "spectator"
                && (t.players_count || 0) < room.squad_size,
            );
            if (stillBuying) {
                const next = await nextAvailableLot(db, settled, playerKey);
                if (next) {
                    await openLot(db, settled, next, shouldBroadcast);
                } else if (!settled.unsold_round_started && Number(settled.unsold_count || 0) > 0) {
                    await reactivateUnsoldPlayers(db, settled, actorName, shouldBroadcast);
                }
            }
        }
        const finalRoom = await db.entities.AuctionRoom.get(room.id);
        return { ok: true, soldTo: winner?.team_name || null, price, room: finalRoom };

}

