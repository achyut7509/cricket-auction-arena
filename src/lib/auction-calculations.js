/** Shared auction arithmetic used by the create form, dashboard and Worker. */
import { normalizeEpochMilliseconds } from "./bid-rules.js";

export function calculatePoolRequirement({ maxBidders, squadSize, reservePlayers, eligiblePlayers = 0 }) {
    const bidders = Math.max(0, Number(maxBidders) || 0);
    const slots = Math.max(0, Number(squadSize) || 0);
    const reserve = Math.max(0, Number(reservePlayers) || 0);
    const eligible = Math.max(0, Number(eligiblePlayers) || 0);
    const requiredSquadPlayers = bidders * slots;
    const totalRequiredPool = requiredSquadPlayers + reserve;
    return {
        requiredSquadPlayers,
        reservePlayers: reserve,
        totalRequiredPool,
        eligiblePlayers: eligible,
        shortage: Math.max(0, totalRequiredPool - eligible),
        surplus: Math.max(0, eligible - totalRequiredPool),
    };
}

export function calculateTeamPurse({ startingPurse, spentPurse, squadSize, playersPurchased }) {
    const starting = Math.max(0, Number(startingPurse) || 0);
    const spent = Math.max(0, Number(spentPurse) || 0);
    const capacity = Math.max(0, Number(squadSize) || 0);
    const purchased = Math.max(0, Number(playersPurchased) || 0);
    return {
        startingPurse: starting,
        spentPurse: spent,
        remainingPurse: Math.max(0, starting - spent),
        squadCapacity: capacity,
        playersPurchased: purchased,
        remainingSlots: Math.max(0, capacity - purchased),
        averagePurchase: purchased ? spent / purchased : 0,
    };
}

export function calculateMaximumAffordableBid({
    remainingPurse,
    remainingSlots,
    minimumPlayerPrice,
    futurePlayerBasePrices,
}) {
    const purse = Math.max(0, Number(remainingPurse) || 0);
    const slotsAfterPurchase = Math.max(0, (Number(remainingSlots) || 0) - 1);
    const minimum = Math.max(0, Number(minimumPlayerPrice) || 0);
    const futurePrices = Array.isArray(futurePlayerBasePrices)
        ? futurePlayerBasePrices.map(Number).filter((price) => Number.isFinite(price) && price >= 0).sort((a, b) => a - b)
        : null;
    if (futurePrices && futurePrices.length < slotsAfterPurchase) return 0;
    const reserve = futurePrices
        ? futurePrices.slice(0, slotsAfterPurchase).reduce((total, price) => total + price, 0)
        : slotsAfterPurchase * minimum;
    return Math.max(0, Math.min(purse, purse - reserve));
}



/** Snap strategy estimates to legal auction increments and the team's affordable ceiling. */
export function calculateBidStrategy({ cap, nextMinimum, reference, increment, rawWalkAway }) {
    const ceiling = Math.max(0, Number(cap) || 0);
    const minimum = Math.max(0, Number(nextMinimum) || 0);
    const anchor = Math.max(0, Number(reference) || 0);
    const step = Math.max(1, Number(increment) || 1);
    const maximumValid = anchor + Math.floor(Math.max(0, ceiling - anchor) / step) * step;
    const canBid = maximumValid >= minimum;
    const snap = (value) => {
        if (!canBid) return 0;
        const amount = anchor + Math.floor(Math.max(0, Number(value) - anchor) / step) * step;
        return Math.min(maximumValid, Math.max(minimum, amount));
    };
    const walkAway = snap(Math.max(minimum, Number(rawWalkAway) || 0));
    return {
        canBid,
        walkAway,
        conservative: snap(Math.max(minimum, walkAway * 0.72)),
        balanced: snap(Math.max(minimum, walkAway * 0.88)),
        aggressive: snap(Math.max(minimum, walkAway)),
        maximumValid,
    };
}

/** Shared hold allowance for the currently nominated player (not per bidder). */
export function calculateBidderHoldState(room = {}) {
    const enabled = room.bidder_hold_enabled !== false && Number(room.bidder_hold_count || 0) > 0;
    const maximum = enabled ? Math.max(0, Number(room.bidder_hold_count) || 0) : 0;
    const used = Math.max(0, Number(room.current_lot_holds_used) || 0);
    const holdEndsAt = Math.max(0, Number(room.hold_ends_at) || 0);
    return {
        enabled,
        maximum,
        used,
        remaining: Math.max(0, maximum - used),
        active: room.status === "AUCTION_HELD" && holdEndsAt > 0,
        holdEndsAt,
        durationSeconds: Math.max(5, Number(room.bidder_hold_seconds) || 30),
    };
}

export function getLeadershipDeadline(room = {}) {
    return normalizeEpochMilliseconds(room.leadership_deadline_at)
        || normalizeEpochMilliseconds(room.ended_at) + 60_000;
}

export function createBidderHoldPatch(room, now, heldBy) {
    const holdState = calculateBidderHoldState(room);
    const lotEndsAt = normalizeEpochMilliseconds(room.lot_ends_at);
    return {
        status: "AUCTION_HELD",
        lot_ends_at: lotEndsAt,
        paused_remaining: Math.max(0, lotEndsAt - now),
        hold_ends_at: now + holdState.durationSeconds * 1000,
        active_hold_by: heldBy,
        current_lot_holds_used: holdState.used + 1,
        timer_state: "paused",
    };
}

/** Only the immutable original creator may delete a completed auction. */
export function canDeleteCompletedAuction(room, user) {
    if (!room || !user?.id || !room.created_by) return false;
    const completed = ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"];
    return String(room.created_by) === String(user.id) && completed.includes(String(room.status || "").toUpperCase());
}


/** Super administrators can delete any room; creators retain completed-only deletion. */
export function canDeleteAuction(room, user) {
    if (!room || !user?.id) return false;
    if (String(user.role || "").toUpperCase() === "GLOBAL_SUPER_ADMIN") return true;
    return canDeleteCompletedAuction(room, user);
}


/** Force completion is an administrative override, never a creator/host shortcut.
 * Ordinary creators use the validated normal completion workflow. */
export function canForceEndAuction(room, user) {
    if (!room || !user?.id) return false;
    return String(user.role || "").toUpperCase() === "GLOBAL_SUPER_ADMIN";
}

/** A creator or the trusted global administrator may request normal completion. */
export function canEndAuction(room, user) {
    if (!room || !user?.id) return false;
    return String(user.role || "").toUpperCase() === "GLOBAL_SUPER_ADMIN"
        || String(room.created_by || "") === String(user.id);
}

/** Count persisted squad rows per bidder and return strict minimum-squad gaps. */
export function summarizeSquadCompletion(teams = [], squadRows = [], minimumSquad = 0, maximumSquad = minimumSquad) {
    const counts = new Map();
    for (const row of squadRows || []) {
        const key = String(row.participant_id || "");
        if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    const minimum = Math.max(0, Number(minimumSquad) || 0);
    const maximum = Math.max(minimum, Number(maximumSquad) || minimum);
    const summary = (teams || []).filter((team) => !team.is_spectator && team.participant_role !== "spectator").map((team) => {
        const count = counts.get(String(team.id)) || 0;
        return {
            participantId: team.id,
            team: team.team_name || team.display_name || "Team",
            count,
            required: minimum,
            missing: Math.max(0, minimum - count),
            slots: Math.max(0, maximum - count),
            purse: Math.max(0, Number(team.purse_remaining) || 0),
        };
    });
    return { teams: summary, incomplete: summary.filter((team) => team.missing > 0), complete: summary.filter((team) => team.missing === 0) };
}

/** Server completion policy: unsold round first, then strict squad validation. */
export function evaluateAuctionCompletion({ incompleteTeams = [], unsoldCount = 0, unprocessedCount = 0, activeLot = false, unsoldRoundStarted = false, alreadyCompleted = false } = {}) {
    if (alreadyCompleted) return { action: "complete" };
    if (incompleteTeams.length) {
        if (Number(unprocessedCount) > 0) return { action: "continue_auction" };
        if (!unsoldRoundStarted && Number(unsoldCount) > 0) return { action: "conduct_unsold_auction" };
        return { action: "blocked_incomplete_squads" };
    }
    if (Number(unprocessedCount) > 0) return { action: "continue_auction" };
    if (activeLot) return { action: "close_active_lot" };
    return { action: "complete" };
}
