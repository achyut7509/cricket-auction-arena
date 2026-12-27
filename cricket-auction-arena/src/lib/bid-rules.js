/** Shared, deterministic open-auction bid rules used by both UI and Worker. */
export const OPEN_BID_TIMER_SECONDS = 60;
export const FINAL_BID_WINDOW_SECONDS = 15;
export function getInitialOpenBidDeadline(serverNow) {
    return Number(serverNow) + OPEN_BID_TIMER_SECONDS * 1000;
}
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

/** Three stable quick-bid cards. Values are derived from the current accepted bid
 * (or base price before the first bid) and the room's configured increment.
 * Values at/below the next legal bid remain visible but are disabled by the UI.
 */
export function getQuickBidCards(currentBid, basePrice, configuredIncrement = 5) {
    const increment = Math.max(1, Number(configuredIncrement) || 5);
    const hasAcceptedBid = Number(currentBid) > 0;
    const reference = hasAcceptedBid ? Number(currentBid) : Number(basePrice || 0);
    const first = hasAcceptedBid ? reference + increment : reference;
    return [0, 1, 2].map((index) => ({
        card: index + 1,
        amount: first + index * increment,
    }));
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

/** Keep the original lot deadline unless a valid bid lands in the final window. */
export function getLotEndAfterBid(currentEndsAt, now, extensionSeconds = 15, thresholdSeconds = 15) {
    const end = Number(currentEndsAt) || 0;
    const serverNow = Number(now) || 0;
    const remaining = end - serverNow;
    const extension = Math.max(0, Number(extensionSeconds) || 0);
    // A successful bid in the final window resets the clock to exactly 15s
    // from the server acceptance time. Bids before that window never alter it.
    const thresholdMs = Math.max(0, Number(thresholdSeconds) || 0) * 1000;
    // Strictly preserve the original 60s deadline for all bids above 15s.
    // Only an accepted bid with a positive remaining time inside the final
    // window may reset the deadline to exactly serverNow + 15s.
    return remaining > 0 && remaining <= thresholdMs && extension > 0
        ? serverNow + extension * 1000
        : end;
}
