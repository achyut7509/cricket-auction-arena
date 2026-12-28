/** Shared, deterministic open-auction bid rules used by both UI and Worker.
 * All amounts are whole-number auction credits (not fractional INR).
 * Internal arithmetic uses integer "units" (credit * 100) to avoid float drift.
 */

export const OPEN_BID_TIMER_SECONDS = 60;
export const FINAL_BID_WINDOW_SECONDS = 15;

/** Normalize persisted epoch timestamps. Older deployments occasionally stored
 * epoch seconds while current Workers use epoch milliseconds. */
export function normalizeEpochMilliseconds(value) {
    const timestamp = Number(value || 0);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 0;
    return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
}

/**
 * Parse an optional host-configured increment schedule.
 * Expected shape (JSON on room.bid_increment_schedule):
 *   [{ upTo: 50, increment: 5 }, { upTo: 100, increment: 10 }, { upTo: null, increment: 25 }]
 * `upTo` is exclusive upper bound of the band (null / omitted = open-ended).
 * Returns a sorted array of { upToUnits, incrementUnits } or null when absent/invalid.
 */
export function parseBidIncrementSchedule(schedule) {
    if (!schedule) return null;
    let rows = schedule;
    if (typeof schedule === "string") {
        try { rows = JSON.parse(schedule); } catch { return null; }
    }
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const parsed = [];
    for (const row of rows) {
        const incrementUnits = toCurrencyUnits(row?.increment ?? row?.step ?? 0);
        if (!Number.isSafeInteger(incrementUnits) || incrementUnits <= 0) continue;
        const upToRaw = row?.upTo ?? row?.up_to ?? row?.max ?? null;
        const upToUnits = upToRaw == null || upToRaw === "" || upToRaw === Infinity
            ? null
            : toCurrencyUnits(upToRaw);
        if (upToUnits !== null && !Number.isSafeInteger(upToUnits)) continue;
        parsed.push({ upToUnits, incrementUnits });
    }
    if (!parsed.length) return null;
    parsed.sort((a, b) => {
        if (a.upToUnits == null) return 1;
        if (b.upToUnits == null) return -1;
        return a.upToUnits - b.upToUnits;
    });
    return parsed;
}

/**
 * Resolve the effective increment (in display credits) for a given reference amount.
 * Uses the room's tiered schedule when present; otherwise falls back to the flat
 * base_bid_increment / minimum_custom_bid_increment / bid_increment.
 */
export function resolveIncrementForAmount(roomOrIncrement, referenceAmount = 0) {
    // Allow callers to pass a plain number for backward-compatible unit tests.
    if (typeof roomOrIncrement === "number" || typeof roomOrIncrement === "string") {
        return getConfiguredBidIncrement(roomOrIncrement);
    }
    const room = roomOrIncrement || {};
    const schedule = parseBidIncrementSchedule(room.bid_increment_schedule);
    if (schedule) {
        const refUnits = toCurrencyUnits(referenceAmount || 0);
        for (const band of schedule) {
            if (band.upToUnits == null || refUnits < band.upToUnits) {
                return fromCurrencyUnits(band.incrementUnits);
            }
        }
        // Fall through to last band if somehow none matched (open-ended should always match).
        const last = schedule[schedule.length - 1];
        return fromCurrencyUnits(last.incrementUnits);
    }
    return getConfiguredBidIncrement(
        room.base_bid_increment ?? room.minimum_custom_bid_increment ?? room.bid_increment ?? 5,
    );
}

/** Flat increment helper — prefers room schedule resolution when a room object is passed. */
export function getRoomBidIncrement(room, referenceAmount = 0) {
    return resolveIncrementForAmount(room, referenceAmount);
}

export function getInitialOpenBidDeadline(serverNow, durationSeconds = OPEN_BID_TIMER_SECONDS) {
    const duration = Math.min(300, Math.max(5, Number(durationSeconds) || OPEN_BID_TIMER_SECONDS));
    return Number(serverNow) + duration * 1000;
}

/** Convert a credit amount to integer units (credit * 100) without floating-point arithmetic. */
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

/**
 * Next minimum legal bid.
 * `configuredIncrement` may be a number (flat) or a room object (flat or tiered).
 */
export function getNextMinimumBid(currentBid, basePrice, configuredIncrement = 5) {
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const referenceDisplay = fromCurrencyUnits(referenceUnits);
    const increment = typeof configuredIncrement === "object" && configuredIncrement !== null
        ? resolveIncrementForAmount(configuredIncrement, referenceDisplay)
        : getConfiguredBidIncrement(configuredIncrement);
    const incrementUnits = positiveIncrementUnits(increment);
    const nextUnits = hasAcceptedBid ? referenceUnits + incrementUnits : referenceUnits;
    return fromCurrencyUnits(nextUnits);
}

/**
 * First bid may equal the base price. After a bid exists, every bid must be
 * at least one configured increment above the latest accepted bid, and its
 * difference from that reference must be an exact increment multiple of the
 * increment that applies at the reference amount.
 */
export function isValidIncrementBid(amount, currentBid, basePrice, configuredIncrement = 5) {
    return getBidIncrementValidation(amount, currentBid, basePrice, configuredIncrement).valid;
}

export function getBidIncrementValidation(amount, currentBid, basePrice, configuredIncrement = 5) {
    const bidUnits = toCurrencyUnits(amount);
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const referenceDisplay = fromCurrencyUnits(referenceUnits);
    const increment = typeof configuredIncrement === "object" && configuredIncrement !== null
        ? resolveIncrementForAmount(configuredIncrement, referenceDisplay)
        : getConfiguredBidIncrement(configuredIncrement);
    const incrementUnits = positiveIncrementUnits(increment);

    if (![bidUnits, currentUnits, baseUnits, incrementUnits].every(Number.isSafeInteger) || incrementUnits <= 0) {
        return {
            valid: false,
            reason: "invalid_amount",
            minimum: NaN,
            reference: Number.isSafeInteger(referenceUnits) ? fromCurrencyUnits(referenceUnits) : NaN,
            increment: Number.isSafeInteger(incrementUnits) ? fromCurrencyUnits(incrementUnits) : NaN,
        };
    }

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

/** Three stable quick-bid cards derived from the current accepted bid (or base)
 * and the effective increment at that reference level. */
export function getQuickBidCards(currentBid, basePrice, configuredIncrement = 5) {
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const referenceDisplay = fromCurrencyUnits(referenceUnits);
    const increment = typeof configuredIncrement === "object" && configuredIncrement !== null
        ? resolveIncrementForAmount(configuredIncrement, referenceDisplay)
        : getConfiguredBidIncrement(configuredIncrement);
    const incrementUnits = positiveIncrementUnits(increment);
    const firstUnits = hasAcceptedBid ? referenceUnits + incrementUnits : referenceUnits;
    return [0, 1, 2].map((index) => ({
        card: index + 1,
        amount: fromCurrencyUnits(firstUnits + index * incrementUnits),
    }));
}

/** All-In is restricted to the final slot needed to satisfy the minimum squad. */
export function isFinalRequiredSlot(minSquadSize, playersCount) {
    return Math.max(0, Number(minSquadSize || 0) - Number(playersCount || 0)) === 1;
}

/** Preserve the server deadline except for an accepted bid in the final window.
 * Extension seconds come from the host configuration (default 15). */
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
