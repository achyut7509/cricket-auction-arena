/** Shared, deterministic open-auction bid rules used by both UI and Worker. */
export const OPEN_BID_TIMER_SECONDS = 60;
export const FINAL_BID_WINDOW_SECONDS = 15;

/** Normalize persisted epoch timestamps. Older deployments occasionally stored
 * epoch seconds while current Workers use epoch milliseconds. */
export function normalizeEpochMilliseconds(value) {
    const timestamp = Number(value || 0);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 0;
    return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
}

/** One source of truth for auction increment configuration across UI and Worker. */
export function getRoomBidIncrement(room) {
    return getConfiguredBidIncrement(
        room?.base_bid_increment ?? room?.minimum_custom_bid_increment ?? room?.bid_increment ?? 5,
    );
}
export function getInitialOpenBidDeadline(serverNow, durationSeconds = OPEN_BID_TIMER_SECONDS) {
    const duration = Math.max(1, Number(durationSeconds) || OPEN_BID_TIMER_SECONDS);
    return Number(serverNow) + duration * 1000;
}
/** Convert a rupee amount to integer paise without floating-point arithmetic.
 * D1 currently stores/display amounts in whole rupees; using paise internally
 * keeps the validation safe if decimal INR values are introduced later.
 */
export function toCurrencyUnits(value) {
    if (typeof value === "number" && !Number.isFinite(value)) return NaN;
    const raw = String(value ?? "0").trim().replace(/^[₹\s]+|[\s,]+$/g, "");
    const match = raw.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
    if (!match) return NaN;
    const whole = Number(match[2]);
    const fraction = Number((match[3] || "").padEnd(2, "0"));
    const units = whole * 100 + fraction;
    if (!Number.isSafeInteger(units)) return NaN;
    return match[1] === "-" ? -units : units;
}

export function fromCurrencyUnits(units) {
    return Number.isSafeInteger(units) ? units / 100 : NaN;
}

export function getConfiguredBidIncrement(configuredIncrement = 5) {
    const units = toCurrencyUnits(configuredIncrement);
    const safeUnits = Number.isSafeInteger(units) && units > 0 ? units : toCurrencyUnits(5);
    return fromCurrencyUnits(safeUnits);
}

function positiveIncrementUnits(configuredIncrement = 5) {
    return toCurrencyUnits(getConfiguredBidIncrement(configuredIncrement));
}

export function getNextMinimumBid(currentBid, basePrice, configuredIncrement = 5) {
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const incrementUnits = positiveIncrementUnits(configuredIncrement);
    const referenceUnits = currentUnits > 0 ? currentUnits : baseUnits;
    const nextUnits = currentUnits > 0 ? referenceUnits + incrementUnits : referenceUnits;
    return fromCurrencyUnits(nextUnits);
}

/**
 * First bid may equal the base price. After a bid exists, every bid must be
 * at least one configured increment above the latest accepted bid, and its
 * difference from that reference must be an exact increment multiple.
 */
export function isValidIncrementBid(amount, currentBid, basePrice, configuredIncrement = 5) {
    const bidUnits = toCurrencyUnits(amount);
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const incrementUnits = positiveIncrementUnits(configuredIncrement);
    if (![bidUnits, currentUnits, baseUnits, incrementUnits].every(Number.isSafeInteger) || incrementUnits <= 0) return false;

    // The opening bid can be exactly the base price (difference zero).
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const differenceUnits = bidUnits - referenceUnits;
    if (!hasAcceptedBid && differenceUnits === 0) return true;
    return differenceUnits >= incrementUnits && differenceUnits % incrementUnits === 0;
}

export function getBidIncrementValidation(amount, currentBid, basePrice, configuredIncrement = 5) {
    const bidUnits = toCurrencyUnits(amount);
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const incrementUnits = positiveIncrementUnits(configuredIncrement);
    if (![bidUnits, currentUnits, baseUnits, incrementUnits].every(Number.isSafeInteger) || incrementUnits <= 0) {
        return { valid: false, reason: "invalid_amount", minimum: NaN, reference: NaN, increment: fromCurrencyUnits(incrementUnits) };
    }
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const minimumUnits = hasAcceptedBid ? referenceUnits + incrementUnits : referenceUnits;
    const differenceUnits = bidUnits - referenceUnits;
    const valid = !hasAcceptedBid && differenceUnits === 0
        ? true
        : differenceUnits >= incrementUnits && differenceUnits % incrementUnits === 0;
    return {
        valid,
        reason: valid ? "" : bidUnits < minimumUnits ? "stale_bid" : "invalid_increment",
        minimum: fromCurrencyUnits(minimumUnits),
        reference: fromCurrencyUnits(referenceUnits),
        increment: fromCurrencyUnits(incrementUnits),
    };
}

export function getSuggestedBids(currentBid, basePrice, configuredIncrement = 5, maximum = Number.MAX_SAFE_INTEGER) {
    const maxUnits = toCurrencyUnits(maximum);
    return getQuickBidCards(currentBid, basePrice, configuredIncrement)
        .map((card) => card.amount)
        .filter((amount) => Number.isSafeInteger(toCurrencyUnits(amount)) && toCurrencyUnits(amount) <= maxUnits);
}

/** Three stable quick-bid cards. Values are derived from the current accepted bid
 * (or base price before the first bid) and the room's configured increment.
 * Values at/below the next legal bid remain visible but are disabled by the UI.
 */
export function getQuickBidCards(currentBid, basePrice, configuredIncrement = 5) {
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const incrementUnits = positiveIncrementUnits(configuredIncrement);
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const firstUnits = hasAcceptedBid ? referenceUnits + incrementUnits : referenceUnits;
    return [0, 1, 2].map((index) => ({
        card: index + 1,
        amount: fromCurrencyUnits(firstUnits + index * incrementUnits),
    }));
}


/** Shared per-player hold allowance. The counter is room-wide, not per team. */
export function getPlayerHoldAllocation(configuredMaximum, usedCount, currentPlayerKey, holdPlayerKey) {
    const maximum = Math.min(3, Math.max(0, Number(configuredMaximum) || 0));
    const used = String(currentPlayerKey || "") === String(holdPlayerKey || "")
        ? Math.min(maximum, Math.max(0, Number(usedCount) || 0)) : 0;
    return { maximum, used, remaining: Math.max(0, maximum - used) };
}

/** All-In is restricted to the final slot needed to satisfy the minimum squad. */
export function isFinalRequiredSlot(minSquadSize, playersCount) {
    return Math.max(0, Number(minSquadSize || 0) - Number(playersCount || 0)) === 1;
}

/** Preserve the server deadline unless an accepted bid arrives strictly below
 * the final-window threshold. In that case, add the extension to the existing
 * deadline so the remaining time grows by exactly 15 seconds (14 -> 29).
 * Rejected bids never call this helper.
 */
export function getLotEndAfterBid(currentEndsAt, now, extensionSeconds = 15, thresholdSeconds = 15) {
    const end = Number(currentEndsAt) || 0;
    const serverNow = Number(now) || 0;
    const remaining = end - serverNow;
    const extension = Math.max(0, Number(extensionSeconds) || 0);
    const thresholdMs = Math.max(0, Number(thresholdSeconds) || 0) * 1000;
    return remaining > 0 && remaining < thresholdMs && extension > 0
        ? end + extension * 1000
        : end;
}
