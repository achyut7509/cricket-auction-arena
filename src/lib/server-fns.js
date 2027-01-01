import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { getNextMinimumBid, getRoomBidValidation, isFinalRequiredSlot, getInitialOpenBidDeadline, getRoomBidIncrement, normalizeEpochMilliseconds } from "@/lib/bid-rules";
import { createServerOnlyFn } from "@tanstack/react-start";

// Keep database implementation out of the browser graph. These server-only
// bridges are invoked exclusively from createServerFn handlers below.
const dbServer = createServerOnlyFn(async () => import("@/lib/db.server"));
const publishRoomUpdate = async (...args) => (await dbServer()).publishRoomUpdate(...args);
const permanentlyDeleteCompletedAuction = async (...args) => (await dbServer()).permanentlyDeleteCompletedAuction(...args);
const countRegisteredUsers = async (...args) => (await dbServer()).countRegisteredUsers(...args);
const isGlobalSuperAdminAccount = async (...args) => (await dbServer()).isGlobalSuperAdminAccount(...args);
import { calculatePoolRequirement, calculateTeamPurse, calculateMaximumAffordableBid, calculateBidderHoldState, createBidderHoldPatch, getLeadershipDeadline, canDeleteAuction, canForceEndAuction, canEndAuction, summarizeSquadCompletion } from "@/lib/auction-calculations";
import { getUniqueActiveBidders } from "@/lib/auction-participants";
import { selectRandomAvailablePlayer } from "@/lib/auction-player-selection";
import {
    BIDDER_RATING_CALCULATION_VERSION,
    DEFAULT_BIDDER_SCORING_WEIGHTS,
    buildBidderLeaderboard,
    isValidBidderScoringWeights,
} from "@/lib/fantasy-leaderboard";

const codeArg = z.object({ roomCode: z.string().min(4).max(12) });
const DEFAULTS = {
    bidTimerSeconds: 60,
    sealedDurationSeconds: 30,
    minPlayerPrice: 20,
};
function roomCode(length = 8) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    const bytes = new Uint32Array(length);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
    return out;
}
function priceTier(score) {
    if (score >= 90) return "Elite";
    if (score >= 75) return "Premium";
    if (score >= 60) return "Strong";
    if (score >= 40) return "Standard";
    return "Development";
}

async function loadRoom(db, roomCodeValue) {
    const rooms = await db.entities.AuctionRoom.filter({ room_code: String(roomCodeValue).toUpperCase() }, { limit: 1 });
    const room = rooms.items?.[0] || rooms[0];
    if (!room) return null;
    return room;
}

async function calculateRoomLeaderboard(db, room) {
    const [participantsPage, matchesPage, performancesPage, pointsPage, squadsPage, poolPage, snapshotsPage] = await Promise.all([
        db.entities.AuctionParticipant.filter({ room_id: room.id }, { sort: "joined_at", limit: 20 }),
        db.entities.Match.filter({ room_id: room.id }, { sort: "match_number", limit: 1000 }),
        db.entities.MatchPlayerPerformance.filter({ room_id: room.id }, { limit: 10000 }),
        db.entities.PointsTable.filter({ room_id: room.id }, { limit: 20 }),
        db.entities.TeamSquad.filter({ room_id: room.id }, { limit: 2000 }),
        db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: 5000 }),
        db.entities.TournamentLeaderboardSnapshot.filter({ room_id: room.id }, { sort: "-completed_matches", limit: 100 }),
    ]);
    const participants = participantsPage.items || participantsPage;
    const matches = matchesPage.items || matchesPage;
    const pointsTable = pointsPage.items || pointsPage;
    const completedMatches = matches.filter((match) => String(match.status || "").toLowerCase() === "completed");
    const uniqueCompletedFixtures = new Set(completedMatches.map((match) =>
        [match.team_a_id, match.team_b_id].sort().join(":"),
    ));
    const snapshots = snapshotsPage.items || snapshotsPage;
    const previousSnapshot = snapshots.find((snapshot) =>
        Number(snapshot.completed_matches) < uniqueCompletedFixtures.size,
    );
    const previousRanks = Object.fromEntries(
        (previousSnapshot?.team_rankings || []).map((row) => [row.participantId, row.rank]),
    );
    const result = buildBidderLeaderboard({
        participants,
        matches,
        performances: performancesPage.items || performancesPage,
        pointsTable,
        squads: squadsPage.items || squadsPage,
        playerPool: poolPage.items || poolPage,
        room: {
            ...room,
            tournament_expected_matches: Number(room.tournament_expected_matches)
                || Math.floor(participants.filter((team) => !team.is_spectator && team.participant_role !== "spectator").length
                    * (participants.filter((team) => !team.is_spectator && team.participant_role !== "spectator").length - 1) / 2),
        },
        previousRanks,
    });
    return { ...result, pointsTable, matches };
}

async function persistLeaderboardSnapshot(db, roomId) {
    const room = await db.entities.AuctionRoom.get(roomId);
    if (!room) throw new Error("Cannot calculate leaderboard: auction room not found.");
    const result = await calculateRoomLeaderboard(db, room);
    if (!result.completedMatches) return result;

    const existingPage = await db.entities.TournamentLeaderboardSnapshot.filter({
        room_id: room.id,
        completed_matches: result.completedMatches,
    }, { limit: 1 });
    const existing = existingPage.items || existingPage;
    if (!existing.length) {
        try {
            await db.entities.TournamentLeaderboardSnapshot.create({
                room_id: room.id,
                completed_matches: result.completedMatches,
                expected_matches: result.expectedMatches,
                calculation_version: result.calculationVersion,
                calculated_at: Date.now(),
                scoring_weights: result.weights,
                team_rankings: result.leaderboard,
                player_rankings: result.playerLeaderboard,
                tournament_status: result.isFinal ? "COMPLETED" : "IN_PROGRESS",
            });
        } catch (error) {
            if (!String(error?.message || "").includes("entity_tournament_leaderboard_snapshot_unique_idx")) {
                throw error;
            }
        }
    }
    return result;
}

async function myParticipant(db, room, userId) {
    const rows = await db.entities.AuctionParticipant.filter(
        { room_id: room.id, user_id: userId },
        { sort: "joined_at", limit: 20 },
    );
    const participants = rows.items || rows;
    const active = participants.filter((participant) => participant.leave_status !== "left");
    return getUniqueActiveBidders(active)[0] || active[0] || participants[0] || null;
}

function canControlRoom(room, user) {
    return user.role === "GLOBAL_SUPER_ADMIN"
        || room.host_user_id === user.id
        || room.created_by === user.id;
}

function publicRoomState(room) {
    if (!room) return null;
    const fields = [
        "id", "room_code", "status", "auction_type", "current_lot_status", "current_lot_key",
        "current_lot_name", "current_lot_base", "current_high_bid", "current_high_bidder_id",
        "current_high_bidder_name", "bid_count", "lot_ends_at", "hold_ends_at", "paused_remaining", "reset_timer_seconds", "bid_timer_seconds", "countdown_extension_seconds",
        "auction_version", "lot_seq", "sold_count", "unsold_count", "pool_size", "event_sequence",
        "last_bid_extended_at", "timer_extension_count", "base_bid_increment", "bid_increment_mode", "fixed_bid_increment",
        "allowed_bid_multipliers", "minimum_custom_bid_increment", "flexible_custom_bidding", "custom_bidding_enabled",
        "min_player_price", "squad_size", "max_squad_size", "min_squad_size", "all_in_enabled", "lot_started_at", "timer_state", "recent_bids",
        "unsold_round_started", "auction_round", "first_round_sold_count", "second_round_sold_count", "unsold_round_total", "last_sold_name", "last_sold_price", "last_sold_to",
        "bidder_hold_enabled", "bidder_hold_count", "bidder_hold_seconds", "current_lot_holds_used", "active_hold_by",
        "leadership_deadline_at", "leadership_finalized_at", "tournament_started_at", "tournament_expected_matches", "tournament_status", "match_format", "tournament_format", "matches_played",
        "end_mode", "end_reason", "ended_at", "ended_by", "was_force_ended", "force_end_reason", "completed_round_history",
    ];
    return Object.fromEntries(fields.filter((key) => room[key] !== undefined).map((key) => [key, room[key]]));
}

async function calculateMaximumBid(db, room, participant, currentPlayerKey = room.current_lot_key) {
    const remainingPurse = Math.max(0, Number(participant.purse_remaining || 0));
    const playersCount = Math.max(0, Number(participant.players_count || 0));
    const maxSlots = Math.max(0, Number(room.max_squad_size || room.squad_size || 0) - playersCount);
    if (maxSlots <= 0) return { amount: 0, insufficientPool: false };

    const requiredSlots = Math.max(0, Number(room.min_squad_size || room.squad_size || 0) - playersCount);
    const reserveSlots = Math.max(0, requiredSlots - 1);
    let futurePlayers = [];
    if (reserveSlots > 0) {
        const playerPage = await db.entities.AuctionPlayerPool.filter(
            { room_id: room.id, status: "available", auction_round: Math.max(1, Number(room.auction_round || 1)) },
            { sort: "base_price", limit: 500 },
        );
        futurePlayers = (playerPage.items || playerPage)
            .filter((p) =>
                p.status !== "sold"
                && p.status !== "unsold"
                && p.status !== "skipped"
                && p.player_key !== currentPlayerKey
            )
            .sort((a, b) => Number(a.base_price) - Number(b.base_price));
    }
    if (reserveSlots > 0 && futurePlayers.length < reserveSlots) {
        return { amount: 0, insufficientPool: true };
    }
    const fallbackBasePrice = Math.max(0, Number(room.min_player_price || 0));
    const futurePlayerBasePrices = futurePlayers
        .map((player) => {
            const basePrice = Number(player.base_price);
            return Number.isFinite(basePrice) && basePrice >= 0 ? basePrice : fallbackBasePrice;
        })
        .sort((a, b) => a - b)
        .slice(0, reserveSlots);
    return {
        amount: calculateMaximumAffordableBid({
            remainingPurse,
            remainingSlots: requiredSlots,
            minimumPlayerPrice: fallbackBasePrice,
            futurePlayerBasePrices,
        }),
        insufficientPool: false,
    };
}

async function logEvent(db, roomId, event_type, message, actor_name = "") {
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

async function casRoom(db, room, patch) {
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

async function nextAvailableLot(db, room, excludeKey) {
    const rows = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "available", auction_round: Math.max(1, Number(room.auction_round || 1)) },
        { sort: "nomination_order", limit: 25 },
    );
    const items = rows.items || rows;
    return items.find((p) => p.player_key !== excludeKey) || null;
}

async function randomAvailableLot(db, room, excludeKey) {
    const rows = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "available", auction_round: Math.max(1, Number(room.auction_round || 1)) },
        { limit: 5000 },
    );
    const items = rows.items || rows;
    const randomValue = crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000;
    return selectRandomAvailablePlayer(items, excludeKey, () => randomValue);
}

async function reactivateUnsoldPlayers(db, room, actorName = "Auctioneer", shouldBroadcast = true, selectedPlayerIds = []) {
    const currentRound = Math.max(1, Number(room.auction_round || 1));
    const nextRound = currentRound + 1;
    const availablePage = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "available", auction_round: currentRound }, { limit: 1 },
    );
    if (String(room.status || "").toUpperCase() !== "AUCTION_COMPLETED" && (availablePage.items || availablePage).length) return { ok: false, reason: "available_remaining" };
    const page = await db.entities.AuctionPlayerPool.filter(
        { room_id: room.id, status: "unsold" },
        { sort: "nomination_order", limit: 5000 },
    );
    // A player can enter a later round only if it was unsold in the immediately
    // preceding round. Sold, skipped, or previously assigned players never return.
    const eligible = (page.items || page).filter((player) =>
        player.status === "unsold" && Number(player.auction_round || 1) === currentRound
        && !player.sold_to && !player.winning_participant_id,
    );
    if (!eligible.length) return { ok: false, reason: "none" };
    const requested = [...new Set((selectedPlayerIds || []).map(String))];
    const unsold = requested.length ? eligible.filter((player) => requested.includes(String(player.id))) : eligible;
    if (requested.length && unsold.length !== requested.length) return { ok: false, reason: "invalid_selection" };
    if (!unsold.length) return { ok: false, reason: "none" };
    const history = Array.isArray(room.unsold_round_history) ? room.unsold_round_history : [];
    const nextHistory = [
        ...history.filter((entry) => Number(entry.round) !== currentRound),
        { round: currentRound, eligible: eligible.length, selected: unsold.length, completed_at: Date.now() },
    ];
    // Claim the next round with room CAS so concurrent host clicks/settlement
    // cannot activate the same pool twice.
    const completedRoundHistory = Array.isArray(room.completed_round_history) ? room.completed_round_history : [];
    const claimed = await casRoom(db, room, {
        ...(String(room.status || "").toUpperCase() === "AUCTION_COMPLETED" ? {
            status: "AUCTION_LIVE",
            previous_completed_at: room.ended_at || Date.now(),
            previous_end_mode: room.end_mode || "normal",
            ended_at: 0,
            ended_by: "",
            end_reason: "",
            end_mode: "",
            was_force_ended: false,
            force_end_reason: "",
            leadership_deadline_at: 0,
            leadership_finalized_at: 0,
            tournament_started_at: 0,
            tournament_status: "NOT_STARTED",
            tournament_expected_matches: 0,
            matches_played: 0,
        } : {}),
        unsold_round_started: true,
        auction_round: nextRound,
        first_round_sold_count: Number(room.first_round_sold_count ?? room.sold_count ?? 0),
        second_round_sold_count: Number(room.second_round_sold_count || 0),
        unsold_round_total: unsold.length,
        unsold_count: Math.max(0, eligible.length - unsold.length),
        unsold_round_started_at: Date.now(),
        unsold_round_history: nextHistory,
        completed_round_history: completedRoundHistory,
        round_sold_counts: { ...(room.round_sold_counts || {}), [String(currentRound)]: Number(room.round_sold_counts?.[String(currentRound)] || 0) },
    });
    if (!claimed) return { ok: false, reason: "already_started" };
    const selectedSet = new Set(unsold.map((player) => String(player.id)));
    const updates = eligible.map((player, index) => ({
        id: player.id,
        status: selectedSet.has(String(player.id)) ? "available" : "unsold",
        auction_round: nextRound,
        ...(selectedSet.has(String(player.id)) ? { nomination_order: index + 1, queue_status: "queued" } : {}),
        reauction_available: true,
        unsold_reason: player.unsold_reason || `Unsold in round ${currentRound}`,
    }));
    for (let i = 0; i < updates.length; i += 100) {
        await db.entities.AuctionPlayerPool.bulkUpdate(updates.slice(i, i + 100));
    }
    const fresh = await db.entities.AuctionRoom.get(room.id);
    const first = await nextAvailableLot(db, fresh, "");
    if (first) await openLot(db, fresh, first, shouldBroadcast);
    await logEvent(db, room.id, "unsold_round_started", `Unsold round ${nextRound} started with ${unsold.length} eligible players`, actorName);
    if (shouldBroadcast) await publishRoomUpdate(room.room_code, { type: "unsold_round_started", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
    return { ok: true, count: unsold.length, round: nextRound };
}

async function openLot(db, room, player, shouldBroadcast = true) {
    // Open-bid lots use the host-configured initial countdown. Accepted bids
    // preserve that deadline unless the late-bid buffer is triggered.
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
        current_lot_holds_used: 0,
        hold_ends_at: 0,
        active_hold_by: "",
        lot_ends_at: deadline,
        ...(player.status === "unsold" ? { unsold_count: Math.max(0, Number(room.unsold_count || 0) - 1) } : {}),
    };
    const updated = await casRoom(db, room, patch);
    if (updated) {
        await db.entities.AuctionPlayerPool.update(player.id, { status: "nominated" });
        if (shouldBroadcast) await publishRoomUpdate(room.room_code, { type: "lot_changed", refresh: true, room: publicRoomState(updated), serverNow: Date.now() }).catch(() => {});
    }
    return updated;
}

export const createRoom = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        name: z.string().min(2).max(60),
        description: z.string().max(500).optional().default(""),
        auctionType: z.enum(["open", "sealed"]),
        visibility: z.enum(["private", "public"]).default("private"),
        purseLimit: z.number().min(100).max(100000),
        squadSize: z.number().int().min(1).max(15),
        minSquadSize: z.number().int().min(1).max(15).optional(),
        maxSquadSize: z.number().int().min(1).max(15).optional(),
        matchFormat: z.enum(["T20", "ODI", "Test"]).default("T20"),
        reservePlayers: z.number().min(0).max(200),
        maxBidders: z.number().min(2).max(10),
        bidTimerSeconds: z.number().int().min(1).max(600),
        resetTimerSeconds: z.number().int().min(1).max(600).optional(),
        sealedDurationSeconds: z.number().min(5).max(300),
        minPlayerPrice: z.number().min(1).max(500),
        autoNominate: z.boolean().default(true),
        teamName: z.string().min(2).max(40),
        playerSelection: z.enum(["all", "manual"]).default("all"),
        selectedPlayerIds: z.array(z.string()).default([]),
        baseBidIncrement: z.number().int().min(1).max(1000000).default(5),
        bidIncrementMode: z.enum(["multiplier", "fixed"]).default("multiplier"),
        fixedBidIncrement: z.number().int().min(1).max(1000000).default(5),
        allowedBidMultipliers: z.array(z.number().positive()).min(1).default([1, 2, 3, 5, 10]),
        allInEnabled: z.boolean().default(true),
        countdownExtensionSeconds: z.number().int().min(0).max(600).default(15),
        customBiddingEnabled: z.boolean().default(true),
        flexibleCustomBidding: z.boolean().default(true),
        minimumCustomBidIncrement: z.number().int().min(1).max(1000000).default(5),
        bidderHoldEnabled: z.boolean().default(true),
        maxHoldsPerPlayer: z.number().int().min(0).max(10).default(2),
        holdDurationSeconds: z.number().int().min(5).max(180).default(30),
        bidderScoringWeights: z.object({
            playerPerformance: z.number().int().min(0).max(100),
            teamMatch: z.number().int().min(0).max(100),
            squadComposition: z.number().int().min(0).max(100),
            auctionEfficiency: z.number().int().min(0).max(100),
            leadership: z.number().int().min(0).max(100),
            consistency: z.number().int().min(0).max(100),
        }).optional(),
    }).superRefine((data, context) => {
        if (data.bidderHoldEnabled && data.maxHoldsPerPlayer < 1) {
            context.addIssue({
                code: "custom",
                path: ["maxHoldsPerPlayer"],
                message: "Set at least one hold per player or disable bidder holds.",
            });
        }
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        const bidderScoringWeights = data.bidderScoringWeights || { ...DEFAULT_BIDDER_SCORING_WEIGHTS };
        if (!isValidBidderScoringWeights(bidderScoringWeights)) {
            return { ok: false, error: "Bidder leaderboard scoring weights must add up to exactly 100." };
        }
        const { computePool } = await import("@/lib/auction-engine.server");
        const { getActiveScoringConfiguration } = await import("@/lib/scoring-config.server");
        await getActiveScoringConfiguration(db, data.matchFormat);
        const minSquadSize = Number(data.minSquadSize ?? data.squadSize);
        const maxSquadSize = Number(data.maxSquadSize ?? data.squadSize);
        if (minSquadSize > maxSquadSize) return { ok: false, error: "Minimum squad size cannot exceed maximum squad size." };

        const masters = await db.entities.PlayerMaster.list({ limit: 5000 });
        const allMasters = masters.items || masters;
        const activeMasters = allMasters.filter((m) => m.is_archived !== true && m.is_active !== false);
        const selectedIds = new Set(data.selectedPlayerIds);
        const records = activeMasters
            .filter((m) => m.base_price != null)
            .filter((m) => data.playerSelection !== "manual" || selectedIds.has(m.id))
            .map((m) => ({
                player_key: m.player_key || m.id,
                player_id: m.player_id || m.id,
                full_name: m.full_name,
                base_price: Number(m.base_price),
                nationality: m.nationality || "",
                playing_role: m.playing_role || "",
                batting_style: m.batting_style || "",
                bowling_style: m.bowling_style || "",
                previous_team: m.previous_team || "",
                experience: m.experience ?? null,
                matches: m.matches ?? null,
                runs: m.runs ?? null,
                highest_score: m.highest ?? null,
                batting_average: m.batting_avg ?? null,
                strike_rate: m.batting_sr ?? null,
                fours: m.fours ?? null,
                sixes: m.sixes ?? null,
                fifties: m.fifties ?? null,
                hundreds: m.hundreds ?? null,
                wickets: m.wickets ?? null,
                economy_rate: m.economy ?? null,
                bowling_average: m.bowling_avg ?? null,
                bowling_strike_rate: m.bowling_sr ?? null,
                catches: m.catches ?? null,
                stumpings: m.stumpings ?? null,
                run_outs: m.run_outs ?? null,
                player_of_match_awards: m.player_of_match_awards ?? null,
                custom_attributes: m.custom_attributes || {},
            }));

        if (!records.length) return { ok: false, error: "No available players found in the central player database. Import or select at least one player." };

        const scored = computePool(records).sort((a, b) => b.performance_score - a.performance_score);
        const poolCheck = calculatePoolRequirement({
            maxBidders: data.maxBidders,
            squadSize: maxSquadSize,
            reservePlayers: data.reservePlayers,
            eligiblePlayers: scored.length,
        });
        const required = poolCheck.totalRequiredPool;
        const shortfall = poolCheck.shortage;
        if (shortfall > 0) {
            return {
                ok: false, required, eligible: scored.length, shortfall,
                error: `${shortfall} additional eligible players are required to meet the configured pool requirement.`,
            };
        }
        const poolRows = scored.slice(0, Math.min(scored.length, required + 40));

        const room = await db.entities.AuctionRoom.create({
            room_code: roomCode(8),
            name: data.name,
            description: data.description,
            host_user_id: user.id,
            host_name: user.full_name || user.email,
            created_by: user.id,
            created_by_username: user.email,
            created_by_display_name: user.full_name || user.email,
            created_at: new Date().toISOString(),
            deletion_status: "active",
            deleted_by: "",
            deleted_at: "",
            deletion_reason: "",
            auction_type: data.auctionType,
            visibility: data.visibility,
            status: "WAITING",
            max_bidders: data.maxBidders,
            purse_limit: data.purseLimit,
            squad_size: maxSquadSize,
            min_squad_size: minSquadSize,
            max_squad_size: maxSquadSize,
            reserve_players: data.reservePlayers,
            pool_size: poolRows.length,
            bid_timer_seconds: data.bidTimerSeconds,
            reset_timer_seconds: data.resetTimerSeconds ?? data.bidTimerSeconds,
            sealed_duration_seconds: data.sealedDurationSeconds,
            min_player_price: data.minPlayerPrice,
            auto_nominate: data.autoNominate,
            base_bid_increment: data.baseBidIncrement,
            bid_increment_mode: data.bidIncrementMode,
            fixed_bid_increment: data.fixedBidIncrement,
            allowed_bid_multipliers: [...new Set(data.allowedBidMultipliers)].sort((a, b) => a - b),
            all_in_enabled: data.allInEnabled,
            countdown_extension_seconds: data.countdownExtensionSeconds,
            custom_bidding_enabled: data.customBiddingEnabled,
            flexible_custom_bidding: data.flexibleCustomBidding,
            minimum_custom_bid_increment: data.minimumCustomBidIncrement,
            bidder_hold_enabled: data.bidderHoldEnabled,
            bidder_hold_count: data.maxHoldsPerPlayer,
            bidder_hold_seconds: data.holdDurationSeconds,
            current_lot_holds_used: 0,
            active_hold_by: "",
            hold_ends_at: 0,
            leadership_deadline_at: 0,
            leadership_finalized_at: 0,
            tournament_started_at: 0,
            tournament_expected_matches: 0,
            tournament_status: "NOT_STARTED",
            matches_played: 0,
            unsold_round_started: false,
            auction_round: 1,
            first_round_sold_count: 0,
            second_round_sold_count: 0,
            unsold_round_total: 0,
            unsold_total_count: 0,
            participant_count: 0,
            bidder_count: 0,
            spectator_count: 0,
            current_lot_status: "idle",
            lot_seq: 0,
            sold_count: 0,
            unsold_count: 0,
            match_format: data.matchFormat,
            tournament_format: data.matchFormat,
            bidder_scoring_weights: bidderScoringWeights,
            recent_bids: [],
        });

        const rows = poolRows.map((r, idx) => {
            return {
                room_id: room.id,
                player_key: r.player_key,
                player_id: r.player_id || r.player_key,
                full_name: r.full_name || r.player_key,
                nationality: r.nationality || "",
                playing_role: r.playing_role || "",
                batting_style: r.batting_style || "",
                bowling_style: r.bowling_style || "",
                base_price: r.base_price,
                previous_team: r.previous_team || "",
                experience: r.experience ?? null,
                custom_attributes: r.custom_attributes || {},
                performance_score: r.performance_score,
                price_tier: r.price_tier,
                batting_score: r.batting_score,
                bowling_score: r.bowling_score,
                fielding_score: r.fielding_score,
                experience_score: r.experience_score,
                recognition_score: r.recognition_score,
                matches: r.matches ?? null,
                runs: r.runs ?? null,
                highest_score: r.highest_score ?? null,
                batting_average: r.batting_average ?? null,
                strike_rate: r.strike_rate ?? null,
                fours: r.fours ?? null,
                sixes: r.sixes ?? null,
                fifties: r.fifties ?? null,
                hundreds: r.hundreds ?? null,
                wickets: r.wickets ?? null,
                economy_rate: r.economy_rate ?? null,
                bowling_average: r.bowling_average ?? null,
                bowling_strike_rate: r.bowling_strike_rate ?? null,
                catches: r.catches ?? null,
                stumpings: r.stumpings ?? null,
                run_outs: r.run_outs ?? null,
                player_of_match_awards: r.player_of_match_awards ?? null,
                data_quality: r.data_quality,
                status: "available",
                auction_round: 1,
                nomination_order: idx + 1,
            };
        });
        for (let i = 0; i < rows.length; i += 100) {
            await db.entities.AuctionPlayerPool.bulkCreate(rows.slice(i, i + 100));
        }

        const participant = await db.entities.AuctionParticipant.create({
            room_id: room.id,
            room_code: room.room_code,
            user_id: user.id,
            user_email: user.email,
            display_name: user.full_name || user.email,
            team_name: data.teamName,
            avatar: "",
            accent: "emerald",
            is_host: true,
            participant_role: "bidder",
            is_spectator: false,
            purse_total: data.purseLimit,
            purse_spent: 0,
            purse_remaining: data.purseLimit,
            players_count: 0,
            highest_purchase: 0,
            lowest_purchase: 0,
            holds_used: 0,
            connection_status: "connected",
            last_seen: Date.now(),
            joined_at: new Date().toISOString(),
        });
        await db.entities.AuctionRoom.update(room.id, { participant_count: 1, bidder_count: 1, spectator_count: 0 });
        await logEvent(db, room.id, "room_created", `${data.teamName} opened the room`, data.teamName);
        await publishRoomUpdate(room.room_code, { type: "room_created", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});

        return {
            ok: true,
            roomCode: room.room_code,
            roomId: room.id,
            participantId: participant.id,
            poolSize: rows.length,
            available: scored.length,
            required,
            shortfall: Math.max(0, required - scored.length),
        };
    });

export const joinRoom = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string().min(4).max(12),
        teamName: z.string().min(2).max(40),
        displayName: z.string().max(60).optional().default(""),
        role: z.enum(["bidder", "spectator"]).default("bidder"),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "No room with that code." };
        if (room.status === "DELETED" || room.deletion_status === "deleted") return { ok: false, error: "This auction has been deleted." };
        if (!["WAITING", "READY"].includes(room.status) && data.role !== "spectator") return { ok: false, error: "This auction has already started." };

        const joined = await db.entities.AuctionParticipant.joinAuctionRoom(room.id, user.id, {
            room_id: room.id,
            room_code: room.room_code,
            user_id: user.id,
            user_email: user.email,
            display_name: data.displayName || user.full_name || user.email,
            team_name: data.teamName,
            avatar: "",
            accent: "sky",
            is_host: false,
            participant_role: data.role,
            is_spectator: data.role === "spectator",
            purse_total: room.purse_limit,
            purse_spent: 0,
            purse_remaining: room.purse_limit,
            players_count: 0,
            highest_purchase: 0,
            lowest_purchase: 0,
            holds_used: 0,
            connection_status: "connected",
            last_seen: Date.now(),
            joined_at: new Date().toISOString(),
        });
        const result = { ...joined };
        delete result.participant;
        if (!joined.ok) {
            if (joined.repaired) {
                await publishRoomUpdate(room.room_code, {
                    type: "participant_capacity_reconciled",
                    refresh: true,
                    room: publicRoomState(await db.entities.AuctionRoom.get(room.id)),
                    serverNow: Date.now(),
                }).catch(() => {});
            }
            return result;
        }
        if (joined.rejoined) {
            if (joined.repaired) {
                await publishRoomUpdate(room.room_code, {
                    type: "participant_capacity_reconciled",
                    refresh: true,
                    room: publicRoomState(await db.entities.AuctionRoom.get(room.id)),
                    serverNow: Date.now(),
                }).catch(() => {});
            }
            return result;
        }

        await logEvent(db, room.id, "participant_joined", `${data.teamName} joined the room`, data.teamName);
        await publishRoomUpdate(room.room_code, { type: "participant_joined", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return result;
    });

export const leaveRoom = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (room.status === "DELETED" || room.deletion_status === "deleted") return { ok: false, error: "This auction has been deleted." };
        const me = await myParticipant(db, room, context.user.id);
        if (!me) return { ok: true };
        if (me.is_host) return { ok: false, error: "The host cannot leave their own room." };
        await db.entities.AuctionParticipant.update(me.id, {
            connection_status: "disconnected",
            leave_status: "left",
            left_at: Date.now(),
        });
        if (["WAITING", "READY"].includes(room.status)) {
            const bidderCount = (room.bidder_count || room.participant_count || 1) - (me.is_spectator ? 0 : 1);
            await db.entities.AuctionRoom.update(room.id, {
                participant_count: Math.max(0, (room.participant_count || 1) - 1),
                bidder_count: Math.max(0, bidderCount),
                spectator_count: Math.max(0, (room.spectator_count || 0) - (me.is_spectator ? 1 : 0)),
                status: Math.max(0, bidderCount) < 2 ? "WAITING" : room.status,
            });
        }
        await logEvent(db, room.id, "participant_left", `${me.team_name} left the room`, me.team_name);
        await publishRoomUpdate(room.room_code, { type: "participant_left", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true };
    });

export const getRoomState = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string().min(4).max(12), since: z.string().max(160).optional().default("") }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        let room = await loadRoom(db, data.roomCode);
        if (!room) {
            const deletedPage = await db.entities.AuctionDeletionAudit.filter({ room_code: String(data.roomCode).toUpperCase() }, { sort: "-created_date", limit: 1 }).catch(() => ({ items: [] }));
            const deletion = (deletedPage.items || deletedPage)[0];
            if (deletion?.deleting_user_role === "GLOBAL_SUPER_ADMIN") {
                return { ok: false, deleted: true, error: "This auction has been deleted by the Super Admin." };
            }
            return { ok: false, error: "Room not found." };
        }

        // Repair legacy active lots whose deadline was persisted in epoch seconds.
        // If an active lot has no deadline, recover it using its saved initial timer
        // exactly once using the room CAS; never restart a lot that already has bids.
        if (room.status === "AUCTION_LIVE" && ["live", "sealed"].includes(room.current_lot_status)) {
            const storedDeadline = Number(room.lot_ends_at || 0);
            const normalizedDeadline = normalizeEpochMilliseconds(storedDeadline);
            let timerPatch = null;
            if (storedDeadline > 0 && normalizedDeadline !== storedDeadline) {
                timerPatch = { lot_ends_at: normalizedDeadline };
            } else if (storedDeadline <= 0) {
                // An active lot with a missing deadline is unrecoverable by the
                // countdown alone. Older room records can have bids but no
                // lot_ends_at; repair those too instead of leaving the lot at 0s.
                // This CAS runs once, so concurrent viewers cannot keep restarting
                // the clock. Existing non-zero/expired deadlines are never reset.
                const serverNow = Date.now();
                timerPatch = {
                    lot_ends_at: room.auction_type === "sealed"
                        ? serverNow + Math.max(1, Number(room.sealed_duration_seconds || DEFAULTS.sealedDurationSeconds)) * 1000
                        : getInitialOpenBidDeadline(serverNow, room.bid_timer_seconds || DEFAULTS.bidTimerSeconds),
                    lot_started_at: Number(room.lot_started_at || serverNow),
                    timer_state: "running",
                };
            }
            if (timerPatch) {
                const repaired = await casRoom(db, room, timerPatch);
                if (repaired) {
                    room = repaired;
                    await publishRoomUpdate(room.room_code, { type: "timer_repaired", refresh: true, room: publicRoomState(room), serverNow: Date.now() }).catch(() => {});
                } else {
                    room = await loadRoom(db, data.roomCode);
                }
            }
        }
        if (["AUCTION_LIVE", "AUCTION_HELD"].includes(room.status) && Number(room.hold_ends_at || 0) > 0 && Number(room.hold_ends_at) <= Date.now()) {
            const resumed = await casRoom(db, room, {
                status: "AUCTION_LIVE",
                lot_ends_at: Date.now() + Math.max(1000, Number(room.paused_remaining || 1000)),
                paused_remaining: 0,
                hold_ends_at: 0,
                active_hold_by: "",
                timer_state: "running",
            });
            if (resumed) {
                await logEvent(db, room.id, "bidder_hold_ended", "Hold period completed. Bidding has resumed.", "System");
                room = resumed;
                await publishRoomUpdate(room.room_code, { type: "bidder_hold_ended", refresh: true, room: publicRoomState(room), serverNow: Date.now() }).catch(() => {});
            } else {
                room = await loadRoom(db, data.roomCode);
            }
        }
        if (room.status === "DELETED" || ["pending", "deleted"].includes(room.deletion_status)) {
            return {
                ok: false,
                deleted: true,
                error: context.user.role === "GLOBAL_SUPER_ADMIN"
                    ? "This auction has been deleted by the Super Admin."
                    : room.deleted_by_role === "GLOBAL_SUPER_ADMIN"
                        ? "This auction has been deleted by the Super Admin."
                        : "This auction has been deleted by its creator.",
                deletedByRole: room.deleted_by_role || "",
            };
        }

        const meCandidate = await myParticipant(db, room, user.id);
        const mayReconcileLobby = canControlRoom(room, user)
            || (meCandidate && meCandidate.leave_status !== "left");

        // Fetch bidder teams separately from spectators. A room may have thousands of
        // spectators, but only up to max_bidders team records are needed for the board.
        const bidderPage = await db.entities.AuctionParticipant.filter(
            { room_id: room.id, is_spectator: false }, { sort: "joined_at", limit: 1000 },
        );
        const bidderRecords = bidderPage.items || bidderPage;
        const maxBidders = Math.max(1, Number(room.max_bidders) || 10);
        let participants = getUniqueActiveBidders(bidderRecords, maxBidders);
        const uniqueBidderCount = getUniqueActiveBidders(bidderRecords).length;
        const activeBidderRecordCount = bidderRecords.filter((participant) =>
            participant.leave_status !== "left"
            && !participant.is_spectator
            && participant.participant_role !== "spectator",
        ).length;
        const expectedLobbyStatus = uniqueBidderCount >= 2 ? "READY" : "WAITING";
        if (mayReconcileLobby && ["WAITING", "READY"].includes(room.status)
            && (activeBidderRecordCount !== uniqueBidderCount
                || uniqueBidderCount > maxBidders
                || Number(room.bidder_count || 0) !== participants.length
                || room.status !== expectedLobbyStatus)) {
            const reconciled = await db.entities.AuctionParticipant.reconcileAuctionRoom(room.id);
            if (reconciled.ok) {
                room = reconciled.room;
                participants = reconciled.bidders;
            }
        } else {
            room = { ...room, bidder_count: uniqueBidderCount };
        }
        const adminSpectatorPage = user.role === "GLOBAL_SUPER_ADMIN"
            ? await db.entities.AuctionParticipant.filter({ room_id: room.id, is_spectator: true }, { sort: "joined_at", limit: 10000 })
            : { items: [] };
        const adminSpectators = (adminSpectatorPage.items || adminSpectatorPage)
            .filter((participant) => participant.leave_status !== "left");
        const me = meCandidate?.leave_status === "left" ? null : meCandidate;
        if (me && me.is_spectator && !participants.some((p) => p.id === me.id)) participants.push(me);
        const isHost = canControlRoom(room, user);
        const isSuperAdmin = await isGlobalSuperAdminAccount(user.id);
        const isCreator = String(room.created_by || '') === String(user.id);
        const verifiedUser = { ...user, role: isSuperAdmin ? "GLOBAL_SUPER_ADMIN" : "user" };
        const roomStatus = String(room.status || "").toUpperCase();
        const forceEndStateEligible = ["WAITING", "READY", "SCHEDULED", "UPCOMING", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"].includes(roomStatus);
        const canForceEnd = forceEndStateEligible && canForceEndAuction(room, verifiedUser);
        const normalEndStateEligible = ["AUCTION_LIVE", "AUCTION_PAUSED"].includes(roomStatus);
        const canEnd = canForceEnd || (normalEndStateEligible && canEndAuction(room, verifiedUser));
        const isMember = !!me || isHost;

        // Presence is refreshed at most once every 45s — never on every poll.
        const now = Date.now();
        if (me && now - (me.last_seen || 0) > 45000) {
            db.entities.AuctionParticipant.update(me.id, { last_seen: now, connection_status: "connected" }).catch(() => { });
            me.last_seen = now;
        }
        participants.forEach((p) => {
            if (now - (p.last_seen || 0) > 60000) p.connection_status = "disconnected";
        });

        // Everything below only changes when the lot or a squad changes. The client
        // sends the signature it already holds, so a live-lot tick costs two reads.
        const signature = [
            room.status, room.current_lot_status, room.current_lot_key,
            room.sold_count || 0, room.unsold_count || 0, room.participant_count || 0,
            room.event_sequence || 0, room.auction_version || 0,
            room.hold_ends_at || 0, room.unsold_round_started ? 1 : 0,
        ].join("|");
        const changed = data.since !== signature;

        let lot = null;
        let queue = null;
        let mySquad = null;
        let events = null;
        let analyticsData = null;

        if (changed) {
            if (room.current_lot_key) {
                const lotPage = await db.entities.AuctionPlayerPool.filter(
                    { room_id: room.id, player_key: room.current_lot_key }, { limit: 1 },
                );
                lot = (lotPage.items || lotPage)[0] || null;
            }
            const squadPage = me
                ? await db.entities.TeamSquad.filter({ room_id: room.id, participant_id: me.id }, { sort: "batting_order", limit: 20 })
                : { items: [] };
            mySquad = squadPage.items || squadPage;
            const queuePage = await db.entities.AuctionPlayerPool.filter(
                { room_id: room.id, status: "available", auction_round: Math.max(1, Number(room.auction_round || 1)) },
                { sort: "nomination_order", limit: 8 },
            );
            queue = queuePage.items || queuePage;
            const eventPage = await db.entities.AuctionEvent.filter({ room_id: room.id }, { sort: "-created_date", limit: 15 });
            events = eventPage.items || eventPage;
            const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { sort: "nomination_order", limit: 5000 });
            const allPool = poolPage.items || poolPage;
            const squadRows = [];
            for (const participant of participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator")) {
                const teamPage = await db.entities.TeamSquad.filter({ room_id: room.id, participant_id: participant.id }, { sort: "batting_order", limit: 30 });
                const teamPlayers = teamPage.items || teamPage;
                squadRows.push({
                    participant_id: participant.id,
                    team_name: participant.team_name,
                    players: teamPlayers.map((squadPlayer) => {
                        const source = allPool.find((poolPlayer) => poolPlayer.player_key === squadPlayer.player_key) || {};
                        const safeSquadPlayer = { ...squadPlayer };
                        delete safeSquadPlayer.user_id;
                        delete safeSquadPlayer.participant_id;
                        return { ...source, ...safeSquadPlayer };
                    }),
                });
            }
            const bidPage = await db.entities.AuctionBid.filter({ room_id: room.id }, { sort: "created_date", limit: 10000 });
            const safeBids = (bidPage.items || bidPage).map((bid) => ({
                id: bid.id, player_key: bid.player_key, player_name: bid.player_name,
                bidder_id: bid.bidder_id, bidder_name: bid.bidder_name, team_name: bid.team_name,
                bid_amount: bid.bid_amount, bid_sequence: bid.bid_sequence,
                sealed: !!bid.sealed, status: bid.status, created_date: bid.created_date,
            }));
            analyticsData = { playerPool: allPool, teamSquads: squadRows, bidHistory: safeBids };
        }

        const total = room.pool_size || 0;
        const sold = room.sold_count || 0;
        const unsold = room.unsold_count || 0;
        const poolStats = {
            available: Math.max(0, total - sold - unsold),
            sold,
            unsold,
            total,
            totalUnsold: room.unsold_total_count || unsold,
            unsoldRoundStarted: !!room.unsold_round_started,
        };

        let mySealedBid = null;
        if (room.auction_type === "sealed" && room.current_lot_key && me) {
            const bidPage = await db.entities.AuctionBid.filter(
                { room_id: room.id, player_key: room.current_lot_key, bidder_id: me.id },
                { limit: 1 },
            );
            const b = (bidPage.items || bidPage)[0];
            if (b) mySealedBid = b.bid_amount;
        }
        let maxBid = me && !me.is_spectator ? 0 : null;
        if (me && !me.is_spectator && maxBid !== null) {
            const maximumCalculation = await calculateMaximumBid(db, room, me);
            maxBid = maximumCalculation.insufficientPool ? 0 : maximumCalculation.amount;
        }

        let highestBidder = room.current_high_bidder_id
            ? participants.find((participant) => participant.id === room.current_high_bidder_id) || null
            : null;
        if (!highestBidder && room.current_high_bidder_id) {
            const candidate = await db.entities.AuctionParticipant.get(room.current_high_bidder_id);
            if (candidate?.room_id === room.id) highestBidder = candidate;
        }

        return {
            ok: true,
            serverNow: Date.now(),
            signature,
            eventSequence: room.event_sequence || 0,
            auctionVersion: room.auction_version || 0,
            lotExpired: room.status === "AUCTION_LIVE"
                && Number(room.hold_ends_at || 0) <= Date.now()
                && ["live", "sealed"].includes(room.current_lot_status)
                && (room.lot_ends_at || 0) <= Date.now(),
            room,
            participants,
            adminSpectators,
            highestBidder,
            me,
            isHost,
            isCreator,
            isSuperAdmin,
            canEnd,
            canForceEnd,
            isMember,
            lot,
            queue,
            mySquad,
            events,
            analyticsData,
            poolStats,
            mySealedBid,
            nextMinBid: getNextMinimumBid(room.current_high_bid || 0, room.current_lot_base || 0, getRoomBidIncrement(room)),
            maxBid,
        };
    });

export const getRoomEvents = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string().min(4).max(12),
        sinceSequence: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(200).default(100),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        const me = await myParticipant(db, room, context.user.id);
        const isHost = canControlRoom(room, context.user);
        if (!me && !isHost) return { ok: false, error: "You are not a member of this room." };
        const page = await db.entities.AuctionEvent.filter(
            { room_id: room.id, event_sequence: { $gt: data.sinceSequence } },
            { sort: "event_sequence", limit: data.limit },
        );
        return {
            ok: true,
            eventSequence: room.event_sequence || 0,
            auctionVersion: room.auction_version || 0,
            events: page.items || page,
        };
    });

export const startAuction = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        let room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can start the auction." };
        if (!["WAITING", "READY"].includes(room.status)) return { ok: false, error: "The auction already started." };
        const reconciled = await db.entities.AuctionParticipant.reconcileAuctionRoom(room.id);
        if (!reconciled.ok) return reconciled;
        room = reconciled.room;
        if (!["WAITING", "READY"].includes(room.status)) return { ok: false, error: "The auction already started." };
        const bidders = reconciled.bidders;
        if (bidders.length < 2) return { ok: false, error: "At least two bidders are needed." };

        const updated = await casRoom(db, room, { status: "AUCTION_LIVE" });
        if (!updated) return { ok: false, error: "Please try again." };
        await logEvent(db, room.id, "auction_started", "Auction started", context.user.full_name || "Host");

        if (room.auto_nominate) {
            const poolPage = await db.entities.AuctionPlayerPool.filter(
                { room_id: room.id, status: "available", auction_round: 1 },
                { limit: 500 },
            );
            const pool = poolPage.items || poolPage;
            for (let i = pool.length - 1; i > 0; i -= 1) {
                const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
                [pool[i], pool[j]] = [pool[j], pool[i]];
            }
            await db.entities.AuctionPlayerPool.bulkUpdate(pool.map((player, index) => ({
                id: player.id,
                nomination_order: index + 1,
                queue_status: "queued",
            })));
            const first = await nextAvailableLot(db, updated, "");
            if (first) await openLot(db, updated, first);
        }
        await publishRoomUpdate(room.room_code, { type: "auction_started", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true };
    });

export const nominatePlayer = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string(), playerKey: z.string().optional().default("") }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can nominate players." };
        if (room.status !== "AUCTION_LIVE") return { ok: false, error: "The auction is not live." };
        if (!["AUCTION_COMPLETED", "COMPLETED"].includes(String(room.status || "").toUpperCase()) && ["live", "sealed", "settling"].includes(room.current_lot_status)) {
            return { ok: false, error: "Finish the current lot first." };
        }

        let player;
        if (data.playerKey) {
            const page = await db.entities.AuctionPlayerPool.filter({ room_id: room.id, player_key: data.playerKey }, { limit: 1 });
            player = (page.items || page)[0];
            if (!player) return { ok: false, error: "Player is not in this pool." };
            if (player.status === "sold" || player.sold_to || player.winning_participant_id) return { ok: false, error: "That player has already been sold." };
            if (Number(player.auction_round || 1) !== Math.max(1, Number(room.auction_round || 1))) return { ok: false, error: "That player is not part of the current auction round." };
            if (player.status === "nominated") return { ok: false, error: "That player is already nominated." };
        } else {
            player = await randomAvailableLot(db, room, "");
            if (!player) return { ok: false, error: "No players left in the pool." };
        }

        const updated = await openLot(db, room, player);
        if (!updated) return { ok: false, error: "Please try again." };
        await logEvent(db, room.id, "player_nominated", `${player.full_name} nominated at ${player.base_price}`, context.user.full_name || "Host");
        return { ok: true };
    });

export const skipOrUnsoldPlayer = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string(), markUnsold: z.boolean().default(true) }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can control the player." };
        if (room.status !== "AUCTION_LIVE") return { ok: false, error: "Auction is not live." };
        if (Number(room.hold_ends_at || 0) > Date.now()) return { ok: false, error: "Cancel the active bidder hold before marking this player unsold or skipped." };
        if (!room.current_lot_key) return { ok: false, error: "No player is currently on the block." };
        const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id, player_key: room.current_lot_key }, { limit: 1 });
        const poolPlayer = (poolPage.items || poolPage)[0];
        if (poolPlayer) await db.entities.AuctionPlayerPool.update(poolPlayer.id, { status: data.markUnsold ? "unsold" : "skipped" });
        const skipped = await casRoom(db, room, {
            current_lot_status: "settled",
            current_lot_key: "",
            current_lot_name: "",
            current_lot_base: 0,
            current_high_bid: 0,
            current_high_bidder_id: "",
            current_high_bidder_name: "",
            lot_ends_at: 0,
            hold_ends_at: 0,
            active_hold_by: "",
            paused_remaining: 0,
            unsold_count: (room.unsold_count || 0) + (data.markUnsold ? 1 : 0),
            unsold_total_count: (room.unsold_total_count || room.unsold_count || 0) + (data.markUnsold ? 1 : 0),
        });
        if (!skipped) return { ok: false, error: "The current lot changed. Refresh before marking the player unsold or skipped." };
        await logEvent(db, room.id, data.markUnsold ? "player_unsold" : "player_skipped",
            data.markUnsold ? `${room.current_lot_name} marked unsold` : `${room.current_lot_name} skipped`,
            context.user.full_name || "Host");
        if (room.auto_nominate) {
            const fresh = await db.entities.AuctionRoom.get(room.id);
            const next = await nextAvailableLot(db, fresh, room.current_lot_key);
            if (next) {
                await openLot(db, fresh, next);
            } else if (Number(fresh.unsold_count || 0) > 0) {
                const participantsPage = await db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 20 });
                const stillBuying = (participantsPage.items || participantsPage).some((participant) =>
                    !participant.is_spectator && participant.participant_role !== "spectator"
                    && Number(participant.players_count || 0) < Number(fresh.min_squad_size || fresh.squad_size || 0)
                    && Number(participant.players_count || 0) < Number(fresh.max_squad_size || fresh.squad_size || 0),
                );
                if (stillBuying) await reactivateUnsoldPlayers(db, fresh, context.user.full_name || "Auctioneer");
            }
        }
        return { ok: true };
    });

export const placeBid = createServerFn({ method: 'POST' })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string(),
        amount: z.number().int().positive(),
        idempotencyKey: z.string().min(6).max(64),
        allIn: z.boolean().optional().default(false),
        customBid: z.boolean().optional().default(false),
        expectedCurrentBid: z.number().nonnegative().optional(),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        let room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: 'Room not found.' };
        if (room.status === "AUCTION_LIVE" && room.current_lot_status === "live") {
            const storedDeadline = Number(room.lot_ends_at || 0);
            const normalizedDeadline = normalizeEpochMilliseconds(storedDeadline);
            if (storedDeadline > 0 && normalizedDeadline !== storedDeadline) {
                room = await casRoom(db, room, { lot_ends_at: normalizedDeadline }) || await loadRoom(db, data.roomCode);
            }
        }
        const me = await myParticipant(db, room, user.id);
        if (!me) return { ok: false, error: 'You are not bidding in this room.' };
        if (me.is_spectator || me.participant_role === 'spectator') {
            throw Object.assign(new Error('Spectators cannot place bids'), { status: 403, code: 'SPECTATOR_BID_FORBIDDEN' });
        }
        if (Number(room.hold_ends_at || 0) > Date.now()) return { ok: false, error: `Bidding is temporarily on hold by ${room.active_hold_by || "a bidder"}.`, held: true, holdEndsAt: room.hold_ends_at };
        if (me.bidder_held && Number(me.bidder_held_until || 0) > Date.now()) {
            return { ok: false, error: 'Your bidding is currently held.', held: true, heldUntil: me.bidder_held_until };
        }
        if ((me.players_count || 0) >= Number(room.max_squad_size || room.squad_size)) return { ok: false, error: 'Your squad has reached its maximum size.' };
        if (!Number.isSafeInteger(data.amount) || data.amount <= 0) return { ok: false, error: 'Bid amount must be a positive whole number.' };
        let acceptedAmount = data.amount;
        let updated = null;
        let cap = 0;
        let acceptedBidRow = null;
        // Retry against the newest lot version. The D1 batch performs the room
        // compare-and-swap and bid insert in one transaction; a rejected/duplicate
        // request cannot update the room deadline or bid cards.
        for (let attempt = 0; attempt < 5; attempt += 1) {
            const dupe = await db.entities.AuctionBid.filter({ room_id: room.id, idempotency_key: data.idempotencyKey }, { limit: 1 });
            if ((dupe.items || dupe).length) return { ok: true, duplicate: true };
            if (room.status !== 'AUCTION_LIVE' || room.current_lot_status !== 'live') return { ok: false, error: 'Bidding is closed for this lot.' };
            const now = Date.now();
            if (Number(room.hold_ends_at || 0) > now) return { ok: false, error: `Bidding is temporarily on hold by ${room.active_hold_by || "a bidder"}.`, held: true, holdEndsAt: room.hold_ends_at };
            if (now >= Number(room.lot_ends_at || 0)) return { ok: false, error: 'Time is up for this lot.', settle: true };
            const maximumCalculation = await calculateMaximumBid(db, room, me);
            if (maximumCalculation.insufficientPool) return { ok: false, error: 'There are not enough eligible players left to complete the mandatory squad.', insufficientPool: true };
            cap = maximumCalculation.amount;
            const increment = getRoomBidIncrement(room);
            const currentBid = Number(room.current_high_bid || 0);
            const basePrice = Number(room.current_lot_base || 0);
            const minimum = getNextMinimumBid(currentBid, basePrice, increment);
            const finalRequiredSlot = isFinalRequiredSlot(room.min_squad_size || room.squad_size, me.players_count);

            if (data.allIn) {
                if (!room.all_in_enabled) return { ok: false, error: 'All-In bidding is disabled for this auction.' };
                if (!finalRequiredSlot) return { ok: false, error: 'All-In is available only when you are buying the final player required to meet your minimum squad size.' };
                acceptedAmount = cap;
            } else {
                if (data.customBid && !room.custom_bidding_enabled) return { ok: false, error: 'Custom bidding is disabled for this auction.' };
                // Quick-card clicks are exact bids: never silently round or promote a stale amount.
                // Only the explicit custom-bid path may normalize a typed value upward.
                // Custom bids are validated exactly as entered. Never round an
                // invalid amount upward: the participant must explicitly submit
                // a legal amount based on the latest accepted bid.
                acceptedAmount = Number(data.amount);
                const validationIncrement = data.customBid && room.flexible_custom_bidding
                    ? Number(room.minimum_custom_bid_increment || increment)
                    : increment;
                const validation = getRoomBidValidation(acceptedAmount, currentBid, basePrice, room, data.customBid);
                if (!validation.valid) {
                    console.warn("auction_bid_rejected", {
                        roomId: room.id,
                        playerId: room.current_lot_key,
                        teamId: me.id,
                        currentHighestBid: currentBid,
                        basePrice,
                        submittedBid: acceptedAmount,
                        configuredIncrement: validationIncrement,
                        baseBidIncrement: room.base_bid_increment ?? null,
                        minimumCustomBidIncrement: room.minimum_custom_bid_increment ?? null,
                        legacyBidIncrement: room.bid_increment ?? null,
                        referenceAmount: validation.reference,
                        difference: Number((acceptedAmount - validation.reference).toFixed(2)),
                        currency: "INR whole rupees; validator converts to integer paise",
                        reason: validation.reason,
                        serverTimestamp: now,
                        remainingTimerMs: Number(room.lot_ends_at || 0) - now,
                    });
                    // A card can be stale even when its amount is above the new
                    // minimum but no longer lies on the new increment ladder.
                    // Distinguish that race from a genuinely malformed custom bid.
                    const snapshotChanged = data.expectedCurrentBid !== undefined
                        && Number(data.expectedCurrentBid) !== currentBid;
                    const stale = validation.reason === "stale_bid" || snapshotChanged;
                    return {
                        ok: false,
                        stale,
                        error: stale
                            ? `The auction price changed after these cards were displayed. Current bid is ${currentBid}; latest minimum is ${minimum}. The cards have been refreshed.`
                            : `Bid does not follow the configured increment of ${validationIncrement}. The reference amount is ${validation.reference}; valid bids must increase by exact multiples of ${validationIncrement}.`,
                        currentBid,
                        currentBidderId: room.current_high_bidder_id || "",
                        currentBidderName: room.current_high_bidder_name || "",
                        minimum,
                        correctedAmount: minimum,
                        increment,
                    };
                }
            }
            if (acceptedAmount > cap) return { ok: false, error: `Your next valid bid is ${acceptedAmount}, but your maximum affordable bid is ${cap}.`, maximum: cap, minimum };

            const recent = [...(room.recent_bids || []), { amount: acceptedAmount, team: me.team_name, at: now }].slice(-12);
            acceptedBidRow = {
                room_id: room.id, player_key: room.current_lot_key, player_name: room.current_lot_name,
                bidder_id: me.id, bidder_user_id: user.id, bidder_name: me.display_name,
                team_name: me.team_name, bid_amount: acceptedAmount, bid_sequence: Number(room.lot_seq || 0) + 1,
                auction_round: Math.max(1, Number(room.auction_round || 1)),
                sealed: false, idempotency_key: data.idempotencyKey, status: 'winning',
            };
            updated = await db.entities.AuctionRoom.atomicPlaceBid(room.id, Number(room.lot_seq || 0), {
                current_high_bid: acceptedAmount,
                current_high_bidder_id: me.id,
                current_high_bidder_name: me.team_name,
                bid_count: (room.bid_count || 0) + 1,
                recent_bids: recent,
                last_bid_idempotency_key: data.idempotencyKey,
            }, acceptedBidRow);
            if (updated) break;
            room = await loadRoom(db, data.roomCode);
            if (!room) return { ok: false, error: 'Auction room is no longer available.' };
        }
        if (!updated) return { ok: false, error: 'Another bid was accepted first. The latest bid cards have been refreshed; please select a new amount.' };

        // Record the event without a second, non-atomic room update. Bid winner
        // status transitions were committed with the bid in atomicPlaceBid.
        const bidEvent = await db.entities.AuctionEvent.create({
            room_id: room.id,
            event_type: 'bid_placed',
            message: `${me.team_name} bid ${acceptedAmount} for ${room.current_lot_name}`,
            actor_name: me.team_name,
            event_id: crypto.randomUUID(),
            event_sequence: Number(updated.bid_count || 0),
            auction_version: Number(updated.auction_version || 0),
            server_timestamp: Date.now(),
        });
        const broadcastRoom = await db.entities.AuctionRoom.get(room.id);
        await publishRoomUpdate(room.room_code, {
            type: 'bid', refresh: false, room: publicRoomState(broadcastRoom), serverNow: Date.now(),
            highestBidder: { id: me.id, display_name: me.display_name, team_name: me.team_name, avatar: me.avatar || '' },
            event: bidEvent,
        }).catch(() => {});
        return { ok: true, acceptedAmount, adjusted: acceptedAmount !== data.amount, minimum: getNextMinimumBid(acceptedAmount, room.current_lot_base || 0, getRoomBidIncrement(room)) };
    });

export const submitSealedBid = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string(), amount: z.number().int().positive() }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (room.auction_type !== "sealed") return { ok: false, error: "This room uses open bidding." };
        if (room.status !== "AUCTION_LIVE" || room.current_lot_status !== "sealed") {
            return { ok: false, error: "The sealed window is closed." };
        }
        if (Date.now() > (room.lot_ends_at || 0)) return { ok: false, error: "The sealed window has closed.", settle: true };

        const me = await myParticipant(db, room, user.id);
        if (!me) return { ok: false, error: "You are not bidding in this room." };
        if (me.is_spectator || me.participant_role === "spectator") {
            throw Object.assign(new Error("Spectators cannot place bids"), { status: 403, code: "SPECTATOR_BID_FORBIDDEN" });
        }
        if (Number(room.hold_ends_at || 0) > Date.now()) return { ok: false, error: `Bidding is temporarily on hold by ${room.active_hold_by || "a bidder"}.`, held: true, holdEndsAt: room.hold_ends_at };
        if (me.bidder_held && Number(me.bidder_held_until || 0) > Date.now()) {
            return { ok: false, error: "Your bidding is currently held.", held: true, heldUntil: me.bidder_held_until };
        }
        if ((me.players_count || 0) >= Number(room.max_squad_size || room.squad_size)) return { ok: false, error: "Your squad has reached its maximum size." };

        const existing = await db.entities.AuctionBid.filter(
            { room_id: room.id, player_key: room.current_lot_key, bidder_id: me.id },
            { limit: 1 },
        );
        if ((existing.items || existing).length) return { ok: false, error: "You have already submitted a sealed bid for this player." };

        const minimum = room.current_lot_base || 0;
        if (data.amount < minimum) return { ok: false, error: `Bid must be at least the base price of ${minimum}.` };
        const maximumCalculation = await calculateMaximumBid(db, room, me);
        if (maximumCalculation.insufficientPool) return { ok: false, error: "There are not enough eligible players left to complete the mandatory squad.", insufficientPool: true };
        const cap = maximumCalculation.amount;
        if (data.amount > cap) return { ok: false, error: `You can bid at most ${cap}.`, maximum: cap };

        await db.entities.AuctionBid.create({
            room_id: room.id,
            player_key: room.current_lot_key,
            player_name: room.current_lot_name,
            bidder_id: me.id,
            bidder_user_id: user.id,
            bidder_name: me.display_name,
            team_name: me.team_name,
            bid_amount: data.amount,
            bid_sequence: 0,
            auction_round: Math.max(1, Number(room.auction_round || 1)),
            sealed: true,
            idempotency_key: `sealed_${room.id}_${room.current_lot_key}_${me.id}`,
            status: "active",
        });
        await db.entities.AuctionRoom.update(room.id, { sealed_bid_count: (room.sealed_bid_count || 0) + 1 });
        return { ok: true };
    });

export async function settleExpiredRoom(db, roomCodeValue, actorId = "system", actorName = "Auctioneer", shouldBroadcast = true) {
        const room = await loadRoom(db, roomCodeValue);
        if (!room) return { ok: false, error: "Room not found." };
        if (room.status !== "AUCTION_LIVE") return { ok: false, reason: "not_live" };
        if (Number(room.hold_ends_at || 0) > Date.now()) return { ok: false, reason: "bidder_hold_active" };
        if (!["live", "sealed"].includes(room.current_lot_status)) return { ok: false, reason: "not_open" };
        if (Date.now() < (room.lot_ends_at || 0)) return { ok: false, reason: "still_open" };

        const token = `${actorId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const locked = await casRoom(db, room, { current_lot_status: "settling", settle_token: token });
        if (!locked) return { ok: false, reason: "race" };

        const playerKey = room.current_lot_key;
        let winner = null;
        let price = 0;
        let sealedBids = [];
        let sealedReveal = null;

        if (room.auction_type === "sealed") {
            const bidPage = await db.entities.AuctionBid.filter(
                { room_id: room.id, player_key: playerKey, sealed: true },
                { sort: "created_date", limit: 30 },
            );
            sealedBids = (bidPage.items || bidPage).slice();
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
            sealedReveal = sealedBids.map((b) => ({ id: b.id, amount: b.bid_amount, team: b.team_name, won: winner ? b.bidder_id === winner.id : false }));
        } else if (room.current_high_bidder_id && (room.current_high_bid || 0) > 0) {
            const p = await db.entities.AuctionParticipant.get(room.current_high_bidder_id);
            if (p?.room_id === room.id && (p.players_count || 0) < room.squad_size && (p.purse_remaining || 0) >= room.current_high_bid) {
                winner = p;
                price = room.current_high_bid;
            }
        }

        // A force-end may have superseded this in-flight settlement while bids were
        // being evaluated. Re-check the status and settlement token before writing
        // any purse, squad, player-pool or sealed-bid changes.
        const beforeCommit = await db.entities.AuctionRoom.get(room.id);
        if (!beforeCommit || beforeCommit.status !== "AUCTION_LIVE" || beforeCommit.settle_token !== token) {
            return { ok: false, reason: "auction_ended", error: "Auction ended before this lot could be settled." };
        }
        if (sealedReveal) {
            await db.entities.AuctionRoom.update(room.id, { recent_bids: sealedReveal });
            for (const sealedBid of sealedBids) {
                await db.entities.AuctionBid.update(sealedBid.id, { status: winner && sealedBid.bidder_id === winner.id ? "winning" : "lost" });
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
                auction_round: Math.max(1, Number(room.auction_round || 1)),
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
                auction_round: Math.max(1, Number(room.auction_round || 1)),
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
                auction_round: Math.max(1, Number(room.auction_round || 1)),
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
                ...(room.auction_round > 1 ? {
                    second_round_sold_count: Number(room.second_round_sold_count || 0) + (Number(room.auction_round) === 2 ? 1 : 0),
                    round_sold_counts: { ...(room.round_sold_counts || {}), [String(room.auction_round)]: Number(room.round_sold_counts?.[String(room.auction_round)] || 0) + 1 },
                } : { round_sold_counts: { ...(room.round_sold_counts || {}), "1": Number(room.round_sold_counts?.["1"] || 0) + 1 } }),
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

        const settledWrite = await db.entities.AuctionRoom.compareAndSwap(
            room.id, "lot_seq", Number(locked.lot_seq || 0),
            { ...patch, lot_seq: Number(locked.lot_seq || 0) + 1 },
        );
        if (!settledWrite) {
            return { ok: false, reason: "auction_ended", error: "Auction state changed before settlement completed." };
        }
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
                && Number(t.players_count || 0) < Number(settled.min_squad_size || settled.squad_size || 0)
                && Number(t.players_count || 0) < Number(settled.max_squad_size || settled.squad_size || 0),
            );
            if (stillBuying) {
                const next = await nextAvailableLot(db, settled, playerKey);
                if (next) {
                    await openLot(db, settled, next, shouldBroadcast);
                } else if (Number(settled.unsold_count || 0) > 0) {
                    await reactivateUnsoldPlayers(db, settled, actorName, shouldBroadcast);
                }
            }
        }
        const finalRoom = await db.entities.AuctionRoom.get(room.id);
        return { ok: true, soldTo: winner?.team_name || null, price, room: finalRoom };

}

export const settleLot = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => settleExpiredRoom(
        context.getDB().asServiceRole,
        data.roomCode,
        context.user.id,
        context.user.full_name || "Auctioneer",
        true,
    ));

export const requestBidderHold = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        const me = await myParticipant(db, room, context.user.id);
        if (!me || me.is_spectator || me.participant_role === "spectator") return { ok: false, error: "Only an auction bidder can place a hold." };
        if (room.bidder_hold_enabled === false || Number(room.bidder_hold_count || 0) <= 0) return { ok: false, error: "Bidder holds are disabled for this auction." };
        if (me.bidder_held && Number(me.bidder_held_until || 0) > Date.now()) return { ok: false, error: "Your bidding access is currently held by the Host." };
        const now = Date.now();
        if (Number(room.hold_ends_at || 0) > now) return { ok: false, error: `A hold is already active by ${room.active_hold_by || "another bidder"}.` };
        if (room.status !== "AUCTION_LIVE" || !["live", "sealed"].includes(room.current_lot_status)) {
            return { ok: false, error: "A hold is available only while a player is actively being auctioned." };
        }
        const holdState = calculateBidderHoldState(room);
        const allowed = holdState.maximum;
        const used = holdState.used;
        if (holdState.remaining <= 0) return { ok: false, error: "No holds remaining for this player." };
        const seconds = holdState.durationSeconds;
        const holdPatch = createBidderHoldPatch(room, now, me.team_name || me.display_name || "Bidder");
        const remaining = holdPatch.paused_remaining;
        if (remaining <= 0) return { ok: false, error: "The player timer has expired. Let the lot settle before using a hold." };
        const held = await casRoom(db, room, holdPatch);
        if (!held) return { ok: false, error: "The auction changed or another bidder placed a hold first. Refresh and try again." };
        await logEvent(db, room.id, "bidder_hold_started", `${me.team_name || me.display_name} placed hold ${used + 1} of ${allowed} for ${seconds} seconds`, me.team_name || me.display_name);
        const latest = await db.entities.AuctionRoom.get(room.id);
        await publishRoomUpdate(room.room_code, { type: "bidder_hold_started", refresh: true, room: publicRoomState(latest), serverNow: Date.now() }).catch(() => {});
        return { ok: true, seconds, holdsRemaining: Math.max(0, allowed - used - 1), holdEndsAt: latest.hold_ends_at };
    });

export const startUnsoldRound = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string().min(4).max(12), selectedPlayerIds: z.array(z.string()).max(5000).optional().default([]) }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host, Auction Creator or Super Admin can start the unsold round." };
        if (!["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_COMPLETED"].includes(room.status)) return { ok: false, error: "The auction must be live, paused or completed before starting another unsold round." };
        if (["live", "sealed", "settling"].includes(room.current_lot_status)) return { ok: false, error: "Close or settle the current player before starting the unsold round." };
        const participantPage = await db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 20 });
        const minimumSquad = Number(room.min_squad_size || room.squad_size || 0);
        const squadPage = await db.entities.TeamSquad.filter({ room_id: room.id }, { limit: 10000 });
        const squadRows = squadPage.items || squadPage;
        const squadSummary = summarizeSquadCompletion(participantPage.items || participantPage, squadRows, minimumSquad, room.max_squad_size || room.squad_size || 0);
        // Incomplete teams get priority, but already-complete teams may still bid
        // for optional slots when they have both capacity and sufficient purse.
        const stillBuying = squadSummary.teams.some((team) => team.slots > 0 && team.purse >= Number(room.min_player_price || 0));
        if (!stillBuying) return { ok: false, error: "All bidder squads are full or cannot afford the configured minimum player price." };
        const result = await reactivateUnsoldPlayers(db, room, context.user.full_name || "Host", true, data.selectedPlayerIds);
        if (!result.ok) {
            if (result.reason === "already_started") return { ok: false, error: "The auction state changed. Refresh before starting another unsold round." };
            if (result.reason === "available_remaining") return { ok: false, error: "Auction all remaining available players before starting the unsold round." };
            if (result.reason === "invalid_selection") return { ok: false, error: "One or more selected players are no longer eligible for re-auction. Refresh the list and select again." };
            return { ok: false, error: "There are no eligible unsold players to auction." };
        }
        return result;
    });

export const setBidderHold = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string(),
        participantId: z.string(),
        held: z.boolean(),
        reason: z.string().max(300).optional().default(""),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can hold bidders." };
        const participant = await db.entities.AuctionParticipant.get(data.participantId);
        if (!participant || participant.room_id !== room.id) return { ok: false, error: "Participant not found." };
        if (participant.is_spectator || participant.participant_role === "spectator") {
            return { ok: false, error: "Spectators cannot be bidder-held." };
        }
        await db.entities.AuctionParticipant.update(participant.id, {
            bidder_held: data.held,
            hold_reason: data.held ? data.reason : "",
            hold_changed_at: Date.now(),
            bidder_held_until: data.held ? Date.now() + Math.max(5, Number(room.bidder_hold_seconds || 15)) * 1000 : 0,
        });
        await db.entities.AuctionRoom.update(room.id, {
            hold_count: data.held
                ? Number(room.hold_count || 0) + 1
                : Math.max(0, Number(room.hold_count || 0) - 1),
            auction_version: Number(room.auction_version || 0) + 1,
        });
        await logEvent(db, room.id, data.held ? "bidder_held" : "bidder_unheld",
            data.held ? `${participant.team_name} bidding held${data.reason ? `: ${data.reason}` : ""}` : `${participant.team_name} bidding resumed`,
            context.user.full_name || "Host");
        return { ok: true };
    });

export const pauseAuction = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can pause the auction." };
        if (room.status !== "AUCTION_LIVE") return { ok: false, error: "Auction is not live." };
        const remaining = Number(room.hold_ends_at || 0) > Date.now()
            ? Math.max(0, Number(room.paused_remaining || 0))
            : Math.max(0, (room.lot_ends_at || 0) - Date.now());
        const paused = await casRoom(db, room, {
            status: "AUCTION_PAUSED", paused_at: Date.now(), lot_ends_at: 0,
            hold_ends_at: 0, active_hold_by: "", timer_state: "paused",
            recent_bids: room.recent_bids, paused_remaining: remaining,
        });
        if (!paused) return { ok: false, error: "Auction state changed while pausing. Refresh and try again." };
        await logEvent(db, room.id, "auction_paused", "Auction paused", "Host");
        await publishRoomUpdate(room.room_code, { type: "room_changed", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true };
    });

export const resumeAuction = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can resume the auction." };
        const activeLotHold = room.status === "AUCTION_LIVE" && Number(room.hold_ends_at || 0) > Date.now();
        if (!activeLotHold && !["AUCTION_PAUSED", "AUCTION_HELD"].includes(room.status)) return { ok: false, error: "Auction is not paused or on hold." };
        const resumed = await casRoom(db, room, {
            status: "AUCTION_LIVE",
            lot_ends_at: Date.now() + Math.max(1000, Number(room.paused_remaining || 5000)),
            paused_remaining: 0,
            hold_ends_at: 0,
            active_hold_by: "",
            timer_state: "running",
        });
        if (!resumed) return { ok: false, error: "Auction state changed while resuming. Refresh and try again." };
        await logEvent(db, room.id, "auction_resumed", "Auction resumed by Host; any active bidder hold was cancelled", "Host");
        await publishRoomUpdate(room.room_code, { type: "room_changed", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true };
    });

export const overrideBasePrice = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string(), playerKey: z.string(), basePrice: z.number().min(1).max(10000) }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) return { ok: false, error: "Only the Host or Auction Creator can change base prices." };
        if (!["WAITING", "READY"].includes(room.status)) return { ok: false, error: "Prices are locked once the auction starts." };
        const page = await db.entities.AuctionPlayerPool.filter({ room_id: room.id, player_key: data.playerKey }, { limit: 1 });
        const row = (page.items || page)[0];
        if (!row) return { ok: false, error: "Player not in pool." };
        await db.entities.AuctionPlayerPool.update(row.id, { base_price: data.basePrice, is_override: true, price_tier: priceTier(row.performance_score) });
        await logEvent(db, room.id, "base_price_override", `${row.full_name} base price set to ${data.basePrice}`, context.user.full_name || "Host");
        await publishRoomUpdate(room.room_code, { type: "room_settings_updated", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true };
    });

export const finalizeAuction = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        let room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };

        // Re-read the reserved administrator identity from D1. Never authorize a
        // force-end using a client-supplied role or an unverified profile field.
        const isSuperAdmin = await isGlobalSuperAdminAccount(context.user.id);
        const isCreator = String(room.created_by || "") === String(context.user.id);
        if (!isSuperAdmin && !isCreator) {
            return { ok: false, error: "Only the original Auction Creator or Global Super Admin can end this auction." };
        }

        const completedStatuses = ["AUCTION_COMPLETED", "COMPLETED", "MATCH_SIMULATION"];
        if (completedStatuses.includes(String(room.status || "").toUpperCase())) {
            return { ok: true, alreadyEnded: true, status: "AUCTION_COMPLETED" };
        }
        const forceEndEligibleStatuses = ["WAITING", "READY", "SCHEDULED", "UPCOMING", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"];
        const currentStatus = String(room.status || "").toUpperCase();
        if (isSuperAdmin ? !forceEndEligibleStatuses.includes(currentStatus) : !["AUCTION_LIVE", "AUCTION_PAUSED"].includes(currentStatus)) {
            return { ok: false, error: isSuperAdmin
                ? "This auction is not in a force-endable state."
                : "Only live or paused auctions can be ended. Start the auction before attempting completion." };
        }

        // Normal creator completion keeps all existing business validations. Only
        // the database-verified Super Admin enters the force-end branch below.
        let poolPage;
        if (!isSuperAdmin) {
            const [participantPage, squadPage, loadedPoolPage] = await Promise.all([
                db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 10000 }),
                db.entities.TeamSquad.filter({ room_id: room.id }, { limit: 10000 }),
                db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: 10000 }),
            ]);
            poolPage = loadedPoolPage;
            const participants = participantPage.items || participantPage;
            const squads = squadPage.items || squadPage;
            const pool = poolPage.items || poolPage;
            const teams = participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator");
            if (!teams.length) return { ok: false, code: "SQUADS_INCOMPLETE", error: "Cannot complete the auction normally because no bidder teams are registered." };
            const minimumSquad = Math.max(0, Number(room.min_squad_size || room.squad_size || 0));
            const summary = summarizeSquadCompletion(teams, squads, minimumSquad, room.max_squad_size || room.squad_size || minimumSquad);
            const available = pool.filter((p) => p.status === "available");
            const activeLot = ["live", "sealed", "settling"].includes(String(room.current_lot_status || "").toLowerCase());
            const unsold = pool.filter((p) => p.status === "unsold" && Number(p.auction_round || 1) === Math.max(1, Number(room.auction_round || 1)));

            if (activeLot || available.length) {
                return { ok: false, code: "PLAYERS_REMAIN", error: "Continue the auction and process all remaining available players before ending it.", availableCount: available.length, activeLot };
            }
            if (summary.incomplete.length && unsold.length) {
                return {
                    ok: false,
                    code: "UNSOLD_ROUND_AVAILABLE",
                    error: "Some teams are below the minimum squad size. An unsold-player round is available before completion.",
                    incompleteTeams: summary.incomplete,
                    unsoldCount: unsold.length,
                };
            }
            if (summary.incomplete.length) {
                const details = summary.incomplete.map((team) => `${team.team} (${team.count}/${team.required})`).join(", ");
                return { ok: false, code: "SQUADS_INCOMPLETE", error: `Cannot end the auction yet. Every team must have at least ${minimumSquad} players. Still incomplete: ${details}.`, incompleteTeams: summary.incomplete };
            }
        }

        // The Super Admin path skips normal completion validation, but still needs
        // the pool snapshot below to preserve unsold-player eligibility and results.
        if (!poolPage) {
            poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: 10000 });
        }

        const actorName = context.user.full_name || context.user.email || (isSuperAdmin ? "Super Admin" : "Auction Creator");
        const activeLotAtEnd = { status: String(room.current_lot_status || "").toLowerCase(), key: room.current_lot_key || "" };
        const endMode = isSuperAdmin ? "force_ended" : "normal";
        const terminationMessage = isSuperAdmin
            ? "Auction force-ended by the Global Super Admin. Existing sold-player assignments, bids and purse transactions were preserved."
            : "Auction completed after normal squad and player-pool validation.";

        // The CAS is the authoritative lifecycle gate. Bid/settlement paths check
        // the room status before committing, so once this transition wins no later
        // bid can be accepted. Retrying is safe and does not create duplicate results.
        let ended = null;
        for (let attempt = 0; attempt < 6; attempt += 1) {
            const current = await db.entities.AuctionRoom.get(room.id);
            if (!current) return { ok: false, error: "Auction room no longer exists." };
            if (completedStatuses.includes(String(current.status || "").toUpperCase())) {
                room = current;
                ended = current;
                break;
            }
            const completedAt = Date.now();
            ended = await casRoom(db, current, {
                status: "AUCTION_COMPLETED",
                current_lot_status: "ended",
                lot_ends_at: 0,
                paused_remaining: 0,
                hold_ends_at: 0,
                active_hold_by: "",
                timer_state: "stopped",
                ended_at: completedAt,
                leadership_deadline_at: completedAt + 60_000,
                leadership_finalized_at: 0,
                tournament_started_at: 0,
                tournament_status: "LEADERSHIP_SELECTION",
                tournament_expected_matches: 0,
                matches_played: 0,
                ended_by: actorName,
                end_reason: isSuperAdmin ? "SUPER_ADMIN_FORCE_END" : "Normal auction completion",
                end_mode: endMode,
                was_force_ended: isSuperAdmin,
                force_end_reason: isSuperAdmin ? "SUPER_ADMIN_FORCE_END" : "",
                completed_round_history: [
                    ...(Array.isArray(current.completed_round_history) ? current.completed_round_history : []),
                    { round: Math.max(1, Number(current.auction_round || 1)), ended_at: completedAt, ended_by: actorName, end_mode: endMode, was_force_ended: isSuperAdmin },
                ],
            });
            if (ended) { room = ended; break; }
        }
        if (!ended) return { ok: false, error: "Auction state is changing rapidly. Please retry End Auction." };

        // A lot that was still on the board when the administrator stopped the
        // auction has no winning sale. Preserve its bids, but close the lot as
        // unsold so it remains eligible for a later round rather than stranded
        // as an `available` player after the room has completed.
        if (["live", "sealed"].includes(activeLotAtEnd.status) && activeLotAtEnd.key) {
            const activePoolPage = await db.entities.AuctionPlayerPool.filter(
                { room_id: room.id, player_key: activeLotAtEnd.key }, { limit: 1 },
            );
            const activePoolRow = (activePoolPage.items || activePoolPage)[0];
            if (activePoolRow && activePoolRow.status !== "sold" && !activePoolRow.sold_to && !activePoolRow.winning_participant_id) {
                await db.entities.AuctionPlayerPool.update(activePoolRow.id, {
                    status: "unsold",
                    reauction_available: true,
                    reauction_available_at: Date.now(),
                    last_completed_round: Math.max(1, Number(room.auction_round || 1)),
                });
            }
        }

        // The unsold collection is the original pool with status=unsold; no player
        // master records are copied. Tag eligible rows for the re-auction dashboard.
        const unsoldRows = (poolPage.items || poolPage).filter((player) =>
            !player.sold_to && !player.winning_participant_id && player.status === "unsold",
        );
        const restoredAt = Date.now();
        for (let i = 0; i < unsoldRows.length; i += 100) {
            await db.entities.AuctionPlayerPool.bulkUpdate(unsoldRows.slice(i, i + 100).map((player) => ({
                id: player.id,
                reauction_available: true,
                reauction_available_at: player.reauction_available_at || restoredAt,
                last_completed_round: Number(player.auction_round || 1),
            })));
        }

        const [participantPage, squadPage, bidsPage, refreshedPoolPage, purseTransactionPage] = await Promise.all([
            db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 10000 }),
            db.entities.TeamSquad.filter({ room_id: room.id }, { limit: 10000 }),
            db.entities.AuctionBid.filter({ room_id: room.id }, { sort: "created_date", limit: 10000 }),
            db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: 10000 }),
            db.entities.AuctionPurseTransaction.filter({ room_id: room.id }, { limit: 10000 }),
        ]);
        const participants = participantPage.items || participantPage;
        const teams = participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator");
        const squads = squadPage.items || squadPage;
        const bids = bidsPage.items || bidsPage;
        const pool = refreshedPoolPage.items || refreshedPoolPage;
        const purseTransactions = purseTransactionPage.items || purseTransactionPage;
        const currentRound = Math.max(1, Number(room.auction_round || 1));
        const roundSold = pool.filter((player) => player.status === "sold" && Number(player.auction_round || 1) === currentRound).length;
        const roundUnsold = pool.filter((player) => player.status === "unsold" && Number(player.auction_round || 1) === currentRound).length;
        const roundSpent = purseTransactions.filter((transaction) => Number(transaction.auction_round || 1) === currentRound).reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
        const roundBids = bids.filter((bid) => Number(bid.auction_round || 1) === currentRound);
        const totalSpent = teams.reduce((sum, team) => sum + Number(team.purse_spent || 0), 0);
        const totalRemaining = teams.reduce((sum, team) => sum + Number(team.purse_remaining || 0), 0);
        const resultId = Math.max(1, Number(room.auction_round || 1)) === 1
            ? `auction-result-${room.id}`
            : `auction-result-${room.id}-round-${Math.max(1, Number(room.auction_round || 1))}`;
        const existingResult = await db.entities.AuctionResult.get(resultId);
        if (!existingResult) {
            try {
                await db.entities.AuctionResult.create({
                    id: resultId,
                    auction_round: currentRound,
                    round_sold: roundSold,
                    round_unsold: roundUnsold,
                    round_spent: roundSpent,
                    round_bids: roundBids,
                    room_id: room.id,
                    room_code: room.room_code,
                    auction_name: room.name,
                    completed_at: room.ended_at ? new Date(Number(room.ended_at)).toISOString() : new Date().toISOString(),
                    ended_by: room.ended_by || actorName,
                    end_mode: endMode,
                    was_force_ended: isSuperAdmin,
                    participant_count: teams.length,
                    spectator_count: participants.filter((p) => p.is_spectator || p.participant_role === "spectator").length,
                    total_sold: Number(room.sold_count || 0),
                    total_unsold: pool.filter((p) => p.status === "unsold").length,
                    total_spent: totalSpent,
                    total_remaining_purse: totalRemaining,
                    participants: teams.map((team) => ({
                        participant_id: team.id,
                        participant_name: team.display_name || team.team_name,
                        starting_purse: team.purse_total,
                        spent: team.purse_spent,
                        remaining: team.purse_remaining,
                        squad: squads.filter((player) => player.participant_id === team.id),
                    })),
                    bids,
                });
            } catch (error) {
                const raced = await db.entities.AuctionResult.get(resultId);
                if (!raced) throw error;
            }
        }

        const roundNumber = Math.max(1, Number(room.auction_round || 1));
        const eventType = isSuperAdmin ? "auction_force_ended" : "auction_completed";
        const auditEventType = roundNumber === 1 ? eventType : `${eventType}_round_${roundNumber}`;
        const eventPage = await db.entities.AuctionEvent.filter({ room_id: room.id, event_type: auditEventType }, { limit: 1 });
        if (!(eventPage.items || eventPage).length) await logEvent(db, room.id, auditEventType, `${terminationMessage} (round ${roundNumber})`, actorName);
        const finalRoom = await db.entities.AuctionRoom.get(room.id);
        await publishRoomUpdate(room.room_code, {
            type: eventType,
            refresh: true,
            message: terminationMessage,
            room: publicRoomState(finalRoom),
            serverNow: Date.now(),
        }).catch(() => {});
        return {
            ok: true,
            alreadyEnded: false,
            status: "AUCTION_COMPLETED",
            wasForceEnded: isSuperAdmin,
            unsoldCount: unsoldRows.length,
        };
    });

export const setLineup = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string(),
        orderedKeys: z.array(z.string()).min(1).max(15),
        captainKey: z.string().optional().default(""),
        viceCaptainKey: z.string().optional().default(""),
        keeperKey: z.string().optional().default(""),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (room.status !== "AUCTION_COMPLETED") {
            return { ok: false, error: "Lineups can only be finalized before tournament simulation starts." };
        }
        if (Date.now() >= getLeadershipDeadline(room)) {
            return { ok: false, error: "The 60-second captain and vice-captain selection window has closed." };
        }
        const me = await myParticipant(db, room, context.user.id);
        if (!me) return { ok: false, error: "You are not in this room." };
        if (data.captainKey && data.captainKey === data.viceCaptainKey) {
            return { ok: false, error: "Captain and vice-captain must be different players." };
        }
        const page = await db.entities.TeamSquad.filter({ room_id: room.id, participant_id: me.id }, { limit: 20 });
        const squad = page.items || page;
        const byKey = new Map(squad.map((s) => [s.player_key, s]));
        if (data.orderedKeys.length !== squad.length
            || new Set(data.orderedKeys).size !== squad.length
            || data.orderedKeys.some((key) => !byKey.has(key))) {
            return { ok: false, error: "Lineup must include each purchased player exactly once." };
        }
        if ((data.captainKey && !byKey.has(data.captainKey)) || (data.viceCaptainKey && !byKey.has(data.viceCaptainKey))) {
            return { ok: false, error: "Captain and vice-captain must belong to your purchased squad." };
        }
        for (let i = 0; i < data.orderedKeys.length; i += 1) {
            const row = byKey.get(data.orderedKeys[i]);
            if (!row) continue;
            await db.entities.TeamSquad.update(row.id, {
                batting_order: i + 1,
                is_captain: row.player_key === data.captainKey,
                is_vice_captain: row.player_key === data.viceCaptainKey,
                is_keeper: row.player_key === data.keeperKey,
            });
        }
        return { ok: true };
    });

export const simulateRoomMatch = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string(),
        teamAId: z.string().optional(),
        teamBId: z.string().optional(),
        format: z.enum(["T10", "T20", "ODI", "Test"]).default("T20"),
        automatic: z.boolean().default(false),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        let room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        const me = await myParticipant(db, room, context.user.id);
        const canAutomaticallyRun = data.automatic && (
            (me && !me.is_spectator && me.participant_role !== "spectator")
            || canControlRoom(room, context.user)
        );
        if (!canControlRoom(room, context.user) && !canAutomaticallyRun) {
            return { ok: false, error: "Only a room participant, Host or Auction Creator can run the automatic tournament." };
        }
        if (!["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status)) {
            return { ok: false, error: "Finish the auction before simulating matches." };
        }
        if (data.automatic) {
            if (room.status === "COMPLETED" || room.tournament_status === "COMPLETED") {
                return { ok: true, tournamentComplete: true };
            }
            const deadline = getLeadershipDeadline(room);
            if (Date.now() < deadline) {
                return {
                    ok: false,
                    code: "LEADERSHIP_SELECTION_OPEN",
                    secondsRemaining: Math.ceil((deadline - Date.now()) / 1000),
                };
            }
        } else if (["LEADERSHIP_SELECTION", "IN_PROGRESS"].includes(room.tournament_status)) {
            return { ok: false, error: "This tournament advances automatically after the captain-selection window closes." };
        } else if (!canControlRoom(room, context.user)) {
            return { ok: false, error: "Only the Host or Auction Creator can run a manual simulation." };
        }
        let teamAId = data.teamAId;
        let teamBId = data.teamBId;
        let format = data.format;
        if (!data.automatic && (!teamAId || !teamBId)) return { ok: false, error: "Pick both teams." };
        if (teamAId && teamAId === teamBId) return { ok: false, error: "Pick two different teams." };

        const teamsPage = await db.entities.AuctionParticipant.filter({ room_id: room.id }, { limit: 20 });
        const teams = (teamsPage.items || teamsPage).filter((participant) =>
            !participant.is_spectator
            && participant.participant_role !== "spectator",
        ).sort((a, b) => String(a.joined_at || "").localeCompare(String(b.joined_at || "")) || String(a.id).localeCompare(String(b.id)));
        const existingPage = await db.entities.Match.filter({ room_id: room.id }, { limit: 1000 });
        const existingMatches = existingPage.items || existingPage;
        if (data.automatic) {
            const activeMatch = existingMatches.find((match) => String(match.status || "").toLowerCase() !== "completed");
            if (activeMatch) return { ok: true, inProgress: true, matchId: activeMatch.id, matchNumber: activeMatch.match_number };
            const scheduledFixtures = new Set(existingMatches.map((match) =>
                [match.team_a_id, match.team_b_id].sort().join(":"),
            ));
            const nextFixture = teams.flatMap((first, index) => teams.slice(index + 1).map((second) => [first, second]))
                .find(([first, second]) => !scheduledFixtures.has([first.id, second.id].sort().join(":")));
            if (!nextFixture) {
                const expectedMatches = Math.floor(teams.length * (teams.length - 1) / 2);
                await db.entities.AuctionRoom.update(room.id, {
                    status: "COMPLETED",
                    tournament_status: "COMPLETED",
                    tournament_expected_matches: expectedMatches,
                    matches_played: existingMatches.filter((match) => String(match.status || "").toLowerCase() === "completed").length,
                });
                await persistLeaderboardSnapshot(db, room.id);
                return { ok: true, tournamentComplete: true };
            }
            [teamAId, teamBId] = nextFixture.map((team) => team.id);
            format = room.tournament_format || room.match_format || format;
        }
        const teamA = teams.find((t) => t.id === teamAId);
        const teamB = teams.find((t) => t.id === teamBId);
        if (!teamA || !teamB) return { ok: false, error: "Team not found." };

        const squadPage = await db.entities.TeamSquad.filter({ room_id: room.id }, { limit: 2000 });
        const allSquad = squadPage.items || squadPage;
        const squadA = allSquad.filter((s) => s.participant_id === teamA.id);
        const squadB = allSquad.filter((s) => s.participant_id === teamB.id);
        const minimumSquad = Number(room.min_squad_size || room.squad_size || 0);
        if (squadA.length < minimumSquad || squadB.length < minimumSquad) {
            return { ok: false, error: `Both teams need at least ${minimumSquad} players.` };
        }
        if (data.automatic && room.status === "AUCTION_COMPLETED") {
            for (const team of teams) {
                const teamSquad = allSquad.filter((player) => player.participant_id === team.id)
                    .sort((a, b) => Number(a.batting_order || 0) - Number(b.batting_order || 0)
                        || String(a.player_key).localeCompare(String(b.player_key)));
                if (teamSquad.length < 2) {
                    return { ok: false, error: `${team.team_name || "A bidder"} needs at least two players for captain and vice-captain selection.` };
                }
                const captain = teamSquad.find((player) => player.is_captain) || teamSquad[0];
                const viceCaptain = teamSquad.find((player) => player.is_vice_captain && player.player_key !== captain.player_key)
                    || teamSquad.find((player) => player.player_key !== captain.player_key);
                await Promise.all(teamSquad.map((player) => {
                    const isCaptain = player.player_key === captain.player_key;
                    const isViceCaptain = player.player_key === viceCaptain.player_key;
                    return player.is_captain === isCaptain && player.is_vice_captain === isViceCaptain
                        ? null
                        : db.entities.TeamSquad.update(player.id, { is_captain: isCaptain, is_vice_captain: isViceCaptain });
                }));
            }
            const now = Date.now();
            const expectedMatches = Math.floor(teams.length * (teams.length - 1) / 2);
            const started = await casRoom(db, room, {
                status: "MATCH_SIMULATION",
                tournament_status: "IN_PROGRESS",
                tournament_started_at: now,
                leadership_finalized_at: now,
                tournament_expected_matches: expectedMatches,
                match_format: format,
            });
            room = started || await loadRoom(db, data.roomCode);
            if (!room || !["MATCH_SIMULATION", "COMPLETED"].includes(room.status)) {
                return { ok: false, error: "Could not start the round-robin tournament. Refresh and retry." };
            }
        }
        for (const [team, squad] of [[teamA, squadA], [teamB, squadB]]) {
            if (!squad.some((player) => player.is_captain)) {
                return { ok: false, error: `${team.team_name} must select a captain before simulation.` };
            }
            if (!squad.some((player) => player.is_vice_captain)) {
                return { ok: false, error: `${team.team_name} must select a vice-captain before simulation.` };
            }
        }

        const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: 5000 });
        const pool = {};
        (poolPage.items || poolPage).forEach((p) => { pool[p.player_key] = p; });
        const { simulateMatch, MATCH_SIMULATION_VERSION } = await import("@/lib/match-sim.server");
        const { calculatePlayerFantasyPoints } = await import("@/lib/fantasy-scoring");
        const { getActiveScoringConfiguration } = await import("@/lib/scoring-config.server");
        const scoringConfig = await getActiveScoringConfiguration(db, format);
        const establishedFormat = room.tournament_format
            || existingMatches.find((match) => match.format)?.format
            || room.match_format;
        if (establishedFormat && format !== establishedFormat) {
            return { ok: false, error: `This tournament uses ${establishedFormat} scoring; all its fixtures must use the same format.` };
        }
        const fixtureKey = [teamA.id, teamB.id].sort().join(":");
        if (existingMatches.some((match) =>
            match.fixture_key === fixtureKey
            || [match.team_a_id, match.team_b_id].sort().join(":") === fixtureKey,
        )) {
            return { ok: false, error: "These teams have already played their scheduled match." };
        }
        const teamIndexA = teams.findIndex((team) => team.id === teamA.id);
        const teamIndexB = teams.findIndex((team) => team.id === teamB.id);
        const firstTeamIndex = Math.min(teamIndexA, teamIndexB);
        const secondTeamIndex = Math.max(teamIndexA, teamIndexB);
        const matchNumber = firstTeamIndex * (2 * teams.length - firstTeamIndex - 1) / 2
            + (secondTeamIndex - firstTeamIndex);
        const seed = Math.floor(Math.random() * 1_000_000_000);

        const result = simulateMatch({ teamA, teamB, squadA, squadB, pool, format, seed });
        const preliminaryScores = result.performances.map((performance) => ({
            performance,
            score: calculatePlayerFantasyPoints(
                { ...performance, is_player_of_match: false },
                format,
                scoringConfig,
            ),
        }));
        const playerOfMatch = preliminaryScores
            .filter(({ performance }) => performance.is_playing_xi)
            .sort((a, b) =>
                b.score.totalFantasyPoints - a.score.totalFantasyPoints
                || String(a.performance.player_name).localeCompare(String(b.performance.player_name)),
            )[0]?.performance || null;
        const squadByTeamAndPlayer = new Map(
            [...squadA, ...squadB].map((player) => [`${player.participant_id}:${player.player_key}`, player]),
        );
        const perfRows = preliminaryScores.map(({ performance }) => {
            const isPlayerOfMatch = performance.player_key === playerOfMatch?.player_key
                && performance.participant_id === playerOfMatch?.participant_id;
            const scored = calculatePlayerFantasyPoints(
                { ...performance, is_player_of_match: isPlayerOfMatch },
                format,
                scoringConfig,
            );
            const squadPlayer = squadByTeamAndPlayer.get(`${performance.participant_id}:${performance.player_key}`);
            const multiplier = squadPlayer?.is_captain ? 2 : squadPlayer?.is_vice_captain ? 1.5 : 1;
            return {
                ...performance,
                is_player_of_match: isPlayerOfMatch,
                raw_fantasy_points: scored.totalFantasyPoints,
                fantasy_points: Math.round(scored.totalFantasyPoints * multiplier * 10) / 10,
                captain_multiplier: multiplier,
                scoring_breakdown: scored.breakdown,
                scoring_categories: scored.categories,
                scoring_config_id: scoringConfig.id,
                scoring_version: scoringConfig.version,
                strike_rate: scored.strikeRate,
                economy_rate: scored.economyRate,
                simulated: true,
            };
        });

        let match;
        try {
            match = await db.entities.Match.create({
                room_id: room.id,
                match_number: matchNumber,
                fixture_key: fixtureKey,
                simulation_version: MATCH_SIMULATION_VERSION,
                bidder_rating_calculation_version: BIDDER_RATING_CALCULATION_VERSION,
                scoring_config_id: scoringConfig.id,
                scoring_config_version: scoringConfig.version,
                scoring_configuration_snapshot: scoringConfig,
                scoring_status: "CALCULATED",
                simulated_statistics: true,
                format,
                overs_limit: result.oversLimit,
                innings_count: result.inningsCount,
                innings_summary: result.innings,
                team_a_id: teamA.id, team_a_name: teamA.team_name,
                team_b_id: teamB.id, team_b_name: teamB.team_name,
                batting_first_id: result.innings1.participant_id,
                status: "simulating",
                simulation_started_at: Date.now(),
                innings1_runs: result.innings1.runs,
                innings1_wickets: result.innings1.wickets,
                innings1_balls: result.innings1.balls,
                innings2_runs: result.innings2.runs,
                innings2_wickets: result.innings2.wickets,
                innings2_balls: result.innings2.balls,
                innings3_runs: result.innings3?.runs ?? null,
                innings3_wickets: result.innings3?.wickets ?? null,
                innings3_balls: result.innings3?.balls ?? null,
                innings4_runs: result.innings4?.runs ?? null,
                innings4_wickets: result.innings4?.wickets ?? null,
                innings4_balls: result.innings4?.balls ?? null,
                target: result.target,
                result_text: result.resultText,
                winner_id: result.winnerId,
                winner_name: result.winnerName,
                is_tie: result.isTie,
                is_draw: result.isDraw,
                is_no_result: false,
                player_of_match_key: playerOfMatch?.player_key || "",
                player_of_match_name: playerOfMatch?.player_name || "",
                delivery_count: result.deliveries.length,
                seed,
            });
        } catch (error) {
            if (String(error?.message || "").includes("entity_match_fixture_unique_idx")) {
                if (data.automatic) return { ok: true, inProgress: true };
                return { ok: false, error: "This scheduled fixture was already started by another request." };
            }
            throw error;
        }

        const deliveryRows = result.deliveries.map((d) => ({ ...d, match_id: match.id, room_id: room.id }));
        for (let i = 0; i < deliveryRows.length; i += 100) {
            await db.entities.MatchDelivery.bulkCreate(deliveryRows.slice(i, i + 100));
        }
        const persistedPerformances = perfRows.map((performance) => ({
            ...performance, match_id: match.id, room_id: room.id,
        }));
        for (let i = 0; i < persistedPerformances.length; i += 100) {
            await db.entities.MatchPlayerPerformance.bulkCreate(persistedPerformances.slice(i, i + 100));
        }

        // points table
        const pointsPage = await db.entities.PointsTable.filter({ room_id: room.id }, { limit: 20 });
        const table = pointsPage.items || pointsPage;
        const upsert = async (team, scored, conceded, ballsFaced, ballsBowled, isAllOut, opponentAllOut, outcome) => {
            const row = table.find((r) => r.participant_id === team.id) || {
                room_id: room.id, participant_id: team.id, team_name: team.team_name,
                played: 0, wins: 0, losses: 0, ties: 0, no_results: 0, points: 0,
                draws: 0, runs_for: 0, balls_faced: 0, runs_against: 0, balls_bowled: 0, net_run_rate: 0,
            };
            const next = {
                played: (row.played || 0) + 1,
                wins: (row.wins || 0) + (outcome === "win" ? 1 : 0),
                losses: (row.losses || 0) + (outcome === "loss" ? 1 : 0),
                ties: (row.ties || 0) + (outcome === "tie" ? 1 : 0),
                draws: (row.draws || 0) + (outcome === "draw" ? 1 : 0),
                no_results: row.no_results || 0,
                points: (row.points || 0) + (outcome === "win" ? 2 : outcome === "tie" || outcome === "draw" ? 1 : 0),
                runs_for: (row.runs_for || 0) + scored,
                balls_faced: (row.balls_faced || 0) + (isAllOut && format !== "Test" ? result.oversLimit * 6 : ballsFaced),
                runs_against: (row.runs_against || 0) + conceded,
                balls_bowled: (row.balls_bowled || 0) + (opponentAllOut && format !== "Test" ? result.oversLimit * 6 : ballsBowled),
            };
            if (format !== "Test") {
                next.net_run_rate = Math.round(
                    (((next.runs_for / Math.max(next.balls_faced, 1)) - (next.runs_against / Math.max(next.balls_bowled, 1))) * 6) * 1000,
                ) / 1000;
            }
            if (row.id) await db.entities.PointsTable.update(row.id, next);
            else await db.entities.PointsTable.create({ ...row, ...next });
        };

        const totalsByTeam = new Map([
            [teamA.id, { runs: 0, balls: 0, allOut: false }],
            [teamB.id, { runs: 0, balls: 0, allOut: false }],
        ]);
        result.innings.forEach((innings) => {
            const totals = totalsByTeam.get(innings.participant_id);
            totals.runs += innings.runs;
            totals.balls += innings.balls;
            totals.allOut = totals.allOut || innings.allOut;
        });
        const aTotals = totalsByTeam.get(teamA.id);
        const bTotals = totalsByTeam.get(teamB.id);
        const outcomeA = result.isDraw ? "draw" : result.isTie ? "tie" : result.winnerId === teamA.id ? "win" : "loss";
        const outcomeB = result.isDraw ? "draw" : result.isTie ? "tie" : result.winnerId === teamB.id ? "win" : "loss";
        await upsert(teamA, aTotals.runs, bTotals.runs, aTotals.balls, bTotals.balls,
            aTotals.allOut, bTotals.allOut, outcomeA);
        await upsert(teamB, bTotals.runs, aTotals.runs, bTotals.balls, aTotals.balls,
            bTotals.allOut, aTotals.allOut, outcomeB);

        await db.entities.Match.update(match.id, { status: "completed", simulation_completed_at: Date.now() });
        const expectedMatches = Math.floor(teams.length * (teams.length - 1) / 2);
        const completedFixtureCount = new Set([
            ...existingMatches.map((match) => [match.team_a_id, match.team_b_id].sort().join(":")),
            fixtureKey,
        ]).size;
        const tournamentStatus = expectedMatches > 0 && completedFixtureCount >= expectedMatches
            ? "COMPLETED"
            : "IN_PROGRESS";
        await db.entities.AuctionRoom.update(room.id, {
            status: tournamentStatus === "COMPLETED" ? "COMPLETED" : "MATCH_SIMULATION",
            matches_played: (room.matches_played || 0) + 1,
            match_format: format,
            tournament_expected_matches: expectedMatches,
            tournament_status: tournamentStatus,
        });
        await persistLeaderboardSnapshot(db, room.id);
        await logEvent(db, room.id, "match_completed", `Match ${matchNumber}: ${result.resultText}`, "Simulation");
        await publishRoomUpdate(room.room_code, { type: "match_completed", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true, matchId: match.id, matchNumber, resultText: result.resultText };
    });

export const getMatch = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ matchId: z.string() }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const match = await db.entities.Match.get(data.matchId).catch(() => null);
        if (!match) return { ok: false, error: "Match not found." };
        const room = await db.entities.AuctionRoom.get(match.room_id).catch(() => null);
        const me = room ? await myParticipant(db, room, context.user.id) : null;
        if (!room || (!me && room.host_user_id !== context.user.id && context.user.role !== "GLOBAL_SUPER_ADMIN")) {
            return { ok: false, error: "You are not in this room." };
        }
        const deliveriesPage = await db.entities.MatchDelivery.filter({ match_id: match.id }, { sort: "sequence", limit: 5000 });
        const perfPage = await db.entities.MatchPlayerPerformance.filter({ match_id: match.id }, { limit: 30 });
        return {
            ok: true,
            serverNow: Date.now(),
            match,
            room,
            isAdmin: context.user.role === "admin" || context.user.role === "GLOBAL_SUPER_ADMIN",
            deliveries: deliveriesPage.items || deliveriesPage,
            performances: perfPage.items || perfPage,
        };
    });

export const getRoomLeaderboard = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        const me = await myParticipant(db, room, context.user.id);
        if (!me && !canControlRoom(room, context.user)) {
            return { ok: false, error: "You are not in this room." };
        }

        const result = await persistLeaderboardSnapshot(db, room.id);
        return { ok: true, ...result };
    });

export const getRoomScoringRules = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
       const db = context.getDB().asServiceRole;
       const room = await loadRoom(db, data.roomCode);
       if (!room) return { ok: false, error: "Room not found." };
       const me = await myParticipant(db, room, context.user.id);
       if (!me && !canControlRoom(room, context.user)) {
           return { ok: false, error: "You are not in this room." };
       }
       const { listScoringConfigurations } = await import("@/lib/scoring-config.server");
       const configurations = await listScoringConfigurations(db);
       const activeByFormat = new Map();
       for (const configuration of configurations.filter((row) =>
           row.is_active && ["T20", "ODI", "Test"].includes(row.format),
       )) {
           const current = activeByFormat.get(configuration.format);
           if (!current || Number(configuration.version) > Number(current.version)) {
               activeByFormat.set(configuration.format, configuration);
           }
       }
       return { ok: true, configurations: [...activeByFormat.values()] };
    });

export const getAvailableScoringRules = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .handler(async ({ context }) => {
       const db = context.getDB().asServiceRole;
       const { listScoringConfigurations } = await import("@/lib/scoring-config.server");
       const configurations = await listScoringConfigurations(db);
       const activeByFormat = new Map();
       for (const configuration of configurations.filter((row) =>
           row.is_active && ["T20", "ODI", "Test"].includes(row.format),
       )) {
           const current = activeByFormat.get(configuration.format);
           if (!current || Number(configuration.version) > Number(current.version)) {
               activeByFormat.set(configuration.format, configuration);
           }
       }
       return { ok: true, configurations: [...activeByFormat.values()] };
    });

export const getRoomResults = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (room.status === "DELETED" || room.deletion_status === "deleted") return { ok: false, error: "This auction has been deleted." };
        const me = await myParticipant(db, room, context.user.id);
        if (!me && room.host_user_id !== context.user.id && room.created_by !== context.user.id && context.user.role !== "GLOBAL_SUPER_ADMIN") {
            return { ok: false, error: "You are not in this room." };
        }
        const globalAdmin = context.user.role === "GLOBAL_SUPER_ADMIN";
        const teamsPage = await db.entities.AuctionParticipant.filter({ room_id: room.id }, { sort: "joined_at", limit: globalAdmin ? 10000 : 20 });
        const squadPage = await db.entities.TeamSquad.filter({ room_id: room.id }, { limit: globalAdmin ? 10000 : 2000 });
        const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: globalAdmin ? 10000 : 5000 });
        const bidPage = await db.entities.AuctionBid.filter({ room_id: room.id }, { sort: "-created_date", limit: 10000 });
        const resultPage = await db.entities.AuctionResult.filter({ room_id: room.id }, { sort: "-created_date", limit: 100 });
        const auctionResults = resultPage.items || resultPage;
        return {
            ok: true,
            room,
            me,
            isHost: canControlRoom(room, context.user),
            participants: teamsPage.items || teamsPage,
            squads: squadPage.items || squadPage,
            pool: poolPage.items || poolPage,
            bids: bidPage.items || bidPage,
            auctionResult: auctionResults[0] || null,
            auctionResults,
        };
    });

export const getRoomPool = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        roomCode: z.string(),
        status: z.string().optional().default(""),
        search: z.string().optional().default(""),
        role: z.string().optional().default(""),
        limit: z.number().min(1).max(200).default(60),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        const me = await myParticipant(db, room, context.user.id);
        if (!me && room.host_user_id !== context.user.id && context.user.role !== "GLOBAL_SUPER_ADMIN") {
            return { ok: false, error: "You are not in this room." };
        }
        const query = { room_id: room.id };
        if (data.status) query.status = data.status;
        if (data.role) query.playing_role = data.role;
        if (data.search) query.full_name = { $regex: data.search };
        const page = await db.entities.AuctionPlayerPool.filter(query, { sort: "nomination_order", limit: data.limit });
        return { ok: true, items: page.items || page };
    });

export const cancelRoom = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(codeArg)
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Room not found." };
        if (!canControlRoom(room, context.user)) {
            throw Object.assign(new Error("Forbidden"), { status: 403, code: "FORBIDDEN" });
        }
        await db.entities.AuctionRoom.update(room.id, { status: "CANCELLED", current_lot_status: "idle", lot_ends_at: 0 });
        await logEvent(db, room.id, "room_cancelled", "Room cancelled", context.user.full_name || "Admin");
        await publishRoomUpdate(room.room_code, { type: "room_cancelled", refresh: true, room: publicRoomState(await db.entities.AuctionRoom.get(room.id)), serverNow: Date.now() }).catch(() => {});
        return { ok: true };
    });

export const deleteAuction = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ roomCode: z.string().min(4).max(12), reason: z.string().trim().max(500).optional().default("") }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const room = await loadRoom(db, data.roomCode);
        if (!room) return { ok: false, error: "Auction not found.", status: 404 };
        // Authenticate first (requireUser), then resolve the reserved administrator identity
        // directly from D1. A frontend role, session payload field, or user-supplied email is
        // never sufficient to grant cross-owner deletion. Super Admin is authorized before
        // any creator/host ownership check; ordinary creators retain completed-only deletion.
        const isSuperAdmin = await isGlobalSuperAdminAccount(context.user.id);
        // The D1 lookup is authoritative. Never rely on the role sent by the browser
        // or embedded in a potentially stale session/profile object.
        const deletionActor = {
            ...context.user,
            role: isSuperAdmin ? "GLOBAL_SUPER_ADMIN" : "user",
        };
        if (!canDeleteAuction(room, deletionActor)) {
            throw Object.assign(
                new Error(isSuperAdmin
                    ? "Global Super Admin deletion authorization failed."
                    : "Only the original creator may delete their own completed auction."),
                { status: 403, code: "FORBIDDEN" },
            );
        }
        const audit = {
            auction_id: room.id, auction_name: room.name, room_code: room.room_code,
            original_creator_id: room.created_by,
            original_creator_username: room.created_by_username || room.host_name || "",
            original_creator_display_name: room.created_by_display_name || room.host_name || "",
            deleted_by: context.user.id, deleted_by_username: context.user.email,
            deleted_by_display_name: context.user.full_name || context.user.email,
            deleting_user_role: isSuperAdmin ? "GLOBAL_SUPER_ADMIN" : context.user.role, deleted_at: new Date().toISOString(),
            deletion_reason: data.reason, previous_status: room.pre_deletion_status || room.status,
            previous_visibility: room.visibility || "public",
            super_admin_deletion: isSuperAdmin,
        };
        // Persist a closed state before broadcasting so every concurrent bid is rejected.
        if (isSuperAdmin && room.deletion_status !== "pending") {
            await db.entities.AuctionRoom.update(room.id, {
                // CANCELLED is non-biddable but remains visible in the admin list if
                // delivery fails, allowing the administrator to retry cleanup.
                status: "CANCELLED", deletion_status: "pending", pre_deletion_status: room.status,
                deleted_by_role: isSuperAdmin ? "GLOBAL_SUPER_ADMIN" : context.user.role, deleted_at: audit.deleted_at, deleted_by: context.user.id,
            });
        }
        // The existing per-room Durable Object stops its alarm, notifies and closes all sockets.
        const isGlobalTermination = isSuperAdmin;
        try {
            await publishRoomUpdate(room.room_code, {
                type: isGlobalTermination ? "auction-terminated" : "room-deleted",
                deleted: true,
                reason: isGlobalTermination ? "super_admin_deletion" : "creator_deletion",
                message: isGlobalTermination
                    ? "This auction has been deleted by the Super Admin."
                    : "This auction has been deleted by its creator.",
            });
        } catch (error) {
            throw Object.assign(new Error("Auction is closed to new bids, but participant notification failed. Retry deletion to complete cleanup."), { status: 503, cause: error });
        }
        // Audit is retained separately; all auction-scoped operational records are deleted atomically.
        await permanentlyDeleteCompletedAuction(room.id, audit);
        return { ok: true, auctionId: room.id, deletedAt: audit.deleted_at };
    });

export const getOperationalMetrics = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .handler(async ({ context }) => {
        if (!["admin", "GLOBAL_SUPER_ADMIN"].includes(context.user.role)) {
            throw Object.assign(new Error("Administrator access required"), { status: 403, code: "FORBIDDEN" });
        }
        const db = context.getDB().asServiceRole;
        const started = Date.now();
        const roomsPage = await db.entities.AuctionRoom.list({ sort: "-created_date", limit: 500 });
        const rooms = (roomsPage.items || roomsPage).filter((room) => room.deletion_status !== "deleted" && room.status !== "DELETED");
        const activeRooms = rooms.filter((room) => ["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD", "WAITING", "READY"].includes(room.status));
        const roomIds = activeRooms.map((room) => room.id);
        const participants = roomIds.length
            ? await db.entities.AuctionParticipant.filter({ room_id: { $in: roomIds } }, { limit: 10000 })
            : { items: [] };
        const rows = participants.items || participants;
        const now = Date.now();
        const connected = rows.filter((participant) =>
            participant.connection_status === "connected"
            && (!participant.last_seen || now - Number(participant.last_seen) < 90000),
        );
        const bidders = connected.filter((participant) => !participant.is_spectator && participant.participant_role !== "spectator");
        const spectators = connected.filter((participant) => participant.is_spectator || participant.participant_role === "spectator");
        const dbLatencyMs = Date.now() - started;
        return {
            ok: true,
            sampledAt: new Date().toISOString(),
            activeAuctionRooms: activeRooms.length,
            activeBidders: bidders.length,
            activeSpectators: spectators.length,
            connectedClients: connected.length,
            reconnectingClients: 0,
            dbLatencyMs,
            databaseConnectionPoolUsage: null,
            cpuUsagePercent: null,
            memoryUsagePercent: null,
            eventQueueDepth: 0,
            broadcastLatencyMs: null,
            bidAcceptanceLatencyMs: null,
            messageThroughputPerSecond: null,
            errorRatePercent: null,
            reconnectionRatePerMinute: null,
            limitations: "CPU, memory, WebSocket client counts and queue depth require a production observability adapter.",
        };
    });

export const listAllAuctionsForHost = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .handler(async ({ context }) => {
        if (!(await isGlobalSuperAdminAccount(context.user.id))) {
            throw Object.assign(new Error("Global Super Admin access required"), { status: 403, code: "FORBIDDEN" });
        }
        const db = context.getDB().asServiceRole;
        // Read the complete room collection, independent of visibility or status.
        const allRows = [];
        for (let offset = 0; ; offset += 10000) {
            const page = await db.entities.AuctionRoom.list({ sort: "-created_date", limit: 10000, offset });
            const batch = page.items || page;
            allRows.push(...batch);
            if (batch.length < 10000) break;
        }
        const deletionAuditCount = await db.entities.AuctionDeletionAudit.count({});
        const rooms = allRows.filter((room) => room.deletion_status !== "deleted" && room.status !== "DELETED");
        const roomIds = rooms.map((room) => room.id);
        const participants = [];
        // Chunk room IDs to stay below SQLite/D1 bind-variable limits on large installations.
        for (let i = 0; i < roomIds.length; i += 100) {
            const participantPage = await db.entities.AuctionParticipant.filter({ room_id: { $in: roomIds.slice(i, i + 100) } }, { limit: 10000 });
            participants.push(...(participantPage.items || participantPage));
        }
        const enriched = rooms.map((room) => ({
            ...room,
            visibility: room.visibility === "private" ? "private" : "public",
            creator_id: room.created_by || room.host_user_id || "",
            canDelete: true,
            participant_count: participants.filter((participant) => participant.room_id === room.id && !participant.is_spectator && participant.participant_role !== "spectator").length,
            spectator_count: participants.filter((participant) => participant.room_id === room.id && (participant.is_spectator || participant.participant_role === "spectator")).length,
        }));
        const status = (room) => String(room.status || "").toUpperCase();
        return {
            ok: true,
            rooms: enriched,
            counts: {
                users: await countRegisteredUsers(),
                total: enriched.length + deletionAuditCount,
                public: enriched.filter((room) => room.visibility === "public").length,
                private: enriched.filter((room) => room.visibility === "private").length,
                live: enriched.filter((room) => status(room) === "AUCTION_LIVE").length,
                active: enriched.filter((room) => ["WAITING", "READY", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"].includes(status(room))).length,
                completed: enriched.filter((room) => ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(status(room))).length,
                scheduled: enriched.filter((room) => ["SCHEDULED", "UPCOMING"].includes(status(room))).length,
                cancelled: enriched.filter((room) => status(room) === "CANCELLED").length,
                paused: enriched.filter((room) => status(room) === "AUCTION_PAUSED").length,
            },
        };
    });

export const getAuctionDeletionHistory = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .handler(async ({ context }) => {
        if (!(await isGlobalSuperAdminAccount(context.user.id))) {
            throw Object.assign(new Error("Global Super Admin access required"), { status: 403, code: "FORBIDDEN" });
        }
        const db = context.getDB().asServiceRole;
        const page = await db.entities.AuctionDeletionAudit.list({ sort: "-created_date", limit: 500 });
        return { ok: true, history: page.items || page };
    });

export const previewPool = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({
        playerSelection: z.enum(["all", "manual"]).default("all"),
        selectedPlayerIds: z.array(z.string()).default([]),
    }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const page = await db.entities.PlayerMaster.list({ limit: 5000 });
        const selected = new Set(data.selectedPlayerIds);
        const records = (page.items || page).filter((player) =>
            player.is_archived !== true
            && player.is_active !== false
            && player.base_price != null
            && (data.playerSelection !== "manual" || selected.has(player.id)),
        );
        return { ok: true, count: records.length };
    });

export const getMyDashboard = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .handler(async ({ context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        const minePage = await db.entities.AuctionParticipant.filter({ user_id: user.id }, { limit: 500 });
        const mine = minePage.items || minePage;
        const roomIds = [...new Set(mine.map((m) => m.room_id).filter(Boolean))];
        const rooms = (await Promise.all(roomIds.map((id) => db.entities.AuctionRoom.get(id).catch(() => null))))
            .filter((room) => room && room.deletion_status !== "deleted" && room.status !== "DELETED");
        const byRoom = new Map(mine.map((m) => [m.room_id, m]));
        const myParticipantIds = mine.map((m) => m.id);
        const squads = myParticipantIds.length
            ? ((await db.entities.TeamSquad.filter({ participant_id: { $in: myParticipantIds } }, { limit: 5000 })).items || [])
            : [];
        const squadByParticipant = new Map();
        for (const player of squads) {
            const key = player.participant_id;
            if (!squadByParticipant.has(key)) squadByParticipant.set(key, []);
            squadByParticipant.get(key).push({
                id: player.id,
                player_name: player.player_name || player.full_name || "Player",
                purchase_price: Number(player.purchase_price || 0),
            });
        }
        const liveStatuses = ["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"];
        const completedStatuses = ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"];
        const mappedRooms = rooms.map((room) => {
            const participant = byRoom.get(room.id);
            if (!participant) return null;
            const purchasedPlayers = squadByParticipant.get(participant.id) || [];
            const spentFromPurchases = purchasedPlayers.reduce((sum, player) => sum + player.purchase_price, 0);
            const playersPurchased = purchasedPlayers.length || Number(participant.players_count || 0);
            const spentPurse = purchasedPlayers.length ? spentFromPurchases : Number(participant.purse_spent || 0);
            const purseSummary = calculateTeamPurse({
                startingPurse: Number(participant.purse_total ?? room.purse_limit ?? 0),
                spentPurse,
                squadSize: Number(room.max_squad_size || room.squad_size || 0),
                playersPurchased,
            });
            return {
                ...room,
                me: {
                    id: participant.id,
                    team_name: participant.team_name || participant.display_name || "Team",
                    purse_total: purseSummary.startingPurse,
                    purse_spent: purseSummary.spentPurse,
                    purse_remaining: purseSummary.remainingPurse,
                    players_count: purseSummary.playersPurchased,
                    squad_size: purseSummary.squadCapacity,
                    remaining_slots: purseSummary.remainingSlots,
                    highest_purchase: purchasedPlayers.length
                        ? Math.max(...purchasedPlayers.map((player) => player.purchase_price))
                        : Number(participant.highest_purchase || 0),
                    average_purchase: purseSummary.averagePurchase,
                    purchased_players: purchasedPlayers,
                },
                live: liveStatuses.includes(room.status),
                completed: completedStatuses.includes(room.status),
            };
        }).filter(Boolean).sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
        const liveRooms = mappedRooms.filter((room) => room.live);
        const completedRooms = mappedRooms.filter((room) => room.completed);
        return {
            ok: true,
            rooms: mappedRooms,
            liveRooms,
            completedRooms,
            stats: {
                auctionsParticipated: mappedRooms.length,
                liveAuctions: liveRooms.length,
                liveSpent: liveRooms.reduce((sum, room) => sum + Number(room.me.purse_spent || 0), 0),
                liveRemaining: liveRooms.reduce((sum, room) => sum + Number(room.me.purse_remaining || 0), 0),
                liveSquadCapacity: liveRooms.reduce((sum, room) => sum + Number(room.me.squad_size || 0), 0),
                livePlayersPurchased: liveRooms.reduce((sum, room) => sum + Number(room.me.players_count || 0), 0),
                liveSlotsRemaining: liveRooms.reduce((sum, room) => sum + Number(room.me.remaining_slots || 0), 0),
            },
        };
    });

export const browseRooms = createServerFn({ method: "POST" })
    .middleware([requireUser])
    .validator(z.object({ scope: z.enum(["mine", "public", "completed", "hosted"]).default("public") }))
    .handler(async ({ data, context }) => {
        const db = context.getDB().asServiceRole;
        const user = context.user;
        const isSuperAdmin = await isGlobalSuperAdminAccount(user.id);
        if (data.scope === "public") {
            const page = await db.entities.AuctionRoom.filter(
                { visibility: "public", status: { $in: ["WAITING", "READY"] } },
                { sort: "-created_date", limit: 30 },
            );
            const rooms = (page.items || page).filter((room) => room.deletion_status !== "deleted" && room.status !== "DELETED");
            const ids = rooms.map((r) => r.id);
            const participants = ids.length
                ? ((await db.entities.AuctionParticipant.filter({ room_id: { $in: ids } }, { limit: 300 })).items || [])
                : [];
            return {
                ok: true,
                rooms: rooms.map((r) => ({
                    ...r,
                    joined: participants.filter((p) => p.room_id === r.id).length,
                    isMine: participants.some((p) => p.room_id === r.id && p.user_id === user.id),
                        canDelete: isSuperAdmin || (r.created_by || r.host_user_id) === user.id,
                })),
            };
        }
        const minePage = await db.entities.AuctionParticipant.filter({ user_id: user.id }, { limit: 500 });
        const mine = minePage.items || minePage;
        const hostedPage = await db.entities.AuctionRoom.filter({ $or: [{ created_by: user.id }, { host_user_id: user.id }] }, { limit: 500 });
        const hosted = hostedPage.items || hostedPage;
        const roomIds = data.scope === "hosted"
            ? hosted.map((r) => r.id)
            : [...new Set([...mine.map((m) => m.room_id), ...hosted.map((r) => r.id)])];
        const rooms = data.scope === "hosted" ? hosted : (await Promise.all(roomIds.map((id) => db.entities.AuctionRoom.get(id).catch(() => null)))).filter(Boolean);
        const byRoom = new Map(mine.map((m) => [m.room_id, m]));
        const completed = ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"];
        const wanted = data.scope === "completed" ? completed : data.scope === "hosted" ? null : ["WAITING", "READY", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"];
        const visible = rooms.filter((r) => (!wanted || wanted.includes(r.status)) && r.deletion_status !== "deleted" && r.status !== "DELETED");
        const ids = visible.map((r) => r.id);
        const participants = ids.length ? ((await db.entities.AuctionParticipant.filter({ room_id: { $in: ids } }, { limit: 5000 })).items || []) : [];
        const pools = ids.length ? ((await db.entities.AuctionPlayerPool.filter({ room_id: { $in: ids } }, { limit: 10000 })).items || []) : [];
        const squads = ids.length ? ((await db.entities.TeamSquad.filter({ room_id: { $in: ids } }, { limit: 10000 })).items || []) : [];
        return {
            ok: true,
            rooms: visible.map((r) => {
                const pool = pools.filter((p) => p.room_id === r.id);
                const teamCount = participants.filter((p) => p.room_id === r.id && !p.is_spectator && p.participant_role !== "spectator").length;
                return { ...r, me: byRoom.get(r.id) || null, participant_count: teamCount,
                    sold_count: pool.filter((p) => p.status === "sold").length,
                    unsold_count: pool.filter((p) => p.status === "unsold").length,
                    total_expenditure: squads.filter((p) => p.room_id === r.id).reduce((sum, p) => sum + Number(p.purchase_price || 0), 0),
                    canDelete: isSuperAdmin || (String(r.created_by || "") === String(user.id) && completed.includes(r.status)),
                };
            }).sort((a, b) => new Date(b.created_date) - new Date(a.created_date)),
        };
    });