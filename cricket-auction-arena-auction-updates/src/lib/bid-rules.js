/** Shared, deterministic open-auction bid rules used by both UI and Worker. */
export function getNextMinimumBid(currentBid, basePrice, configuredIncrement = 5) {
    const increment = Math.max(1, Number(configuredIncrement) || 5);
    return Number(currentBid) > 0
        ? Number(currentBid) + increment
        : Number(basePrice || 0);
}

export function isValidIncrementBid(amount, currentBid, basePrice, configuredIncrement = 5) {
    const increment = Math.max(1, Number(configuredIncrement) || 5);
    const reference = Number(currentBid) > 0 ? Number(currentBid) : Number(basePrice || 0);
    const bid = Number(amount);
    return Number.isSafeInteger(bid)
        && bid >= getNextMinimumBid(currentBid, basePrice, increment)
        && (bid - reference) % increment === 0;
}

export function getSuggestedBids(currentBid, basePrice, configuredIncrement = 5, maximum = Number.MAX_SAFE_INTEGER) {
    const increment = Math.max(1, Number(configuredIncrement) || 5);
    const hasBid = Number(currentBid) > 0;
    const first = hasBid ? Number(currentBid) + increment : Number(basePrice || 0);
    return [0, 1, 2]
        .map((step) => first + step * increment)
        .filter((amount) => Number.isSafeInteger(amount) && amount <= Number(maximum));
}

/** Round a typed custom amount upward to the next legal increment. */
export function normalizeCustomBid(amount, currentBid, basePrice, configuredIncrement = 5) {
    const increment = Math.max(1, Number(configuredIncrement) || 5);
    const reference = Number(currentBid) > 0 ? Number(currentBid) : Number(basePrice || 0);
    const minimum = getNextMinimumBid(currentBid, basePrice, increment);
    const numeric = Number(amount);
    if (!Number.isFinite(numeric)) return minimum;
    if (numeric <= minimum) return minimum;
    return reference + Math.ceil((numeric - reference) / increment) * increment;
}

/** All-In is restricted to the final slot needed to satisfy the minimum squad. */
export function isFinalRequiredSlot(minSquadSize, playersCount) {
    return Math.max(0, Number(minSquadSize || 0) - Number(playersCount || 0)) === 1;
}
