/** Shared auction arithmetic used by the create form, dashboard and Worker. */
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

export function calculateMaximumAffordableBid({ remainingPurse, remainingSlots, minimumPlayerPrice }) {
    const purse = Math.max(0, Number(remainingPurse) || 0);
    const slotsAfterPurchase = Math.max(0, (Number(remainingSlots) || 0) - 1);
    const minimum = Math.max(0, Number(minimumPlayerPrice) || 0);
    return Math.max(0, Math.min(purse, purse - slotsAfterPurchase * minimum));
}

/** Only the immutable original creator may delete a completed auction. */
export function canDeleteCompletedAuction(room, user) {
    if (!room || !user?.id || !room.created_by) return false;
    const completed = ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"];
    return String(room.created_by) === String(user.id) && completed.includes(String(room.status || "").toUpperCase());
}
