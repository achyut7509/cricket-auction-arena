/** Shared, deterministic open-auction bid rules used by both UI and Worker. */
export const OPEN_BID_TIMER_SECONDS = 60;
export const FINAL_BID_WINDOW_SECONDS = 15;

/** Stable, case-insensitive identity for a bidding team. Participant IDs identify
 * individual logins; team names identify the team whose turn is being enforced. */
export function normalizeBidTeamKey(teamName) {
    return String(teamName ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

export function isSameBiddingTeam(previousTeamName, nextTeamName, previousParticipantId = "", nextParticipantId = "") {
    const previousKey = normalizeBidTeamKey(previousTeamName);
    const nextKey = normalizeBidTeamKey(nextTeamName);
    if (previousParticipantId && nextParticipantId
        && String(previousParticipantId) === String(nextParticipantId)) return true;
    return Boolean(previousKey && nextKey && previousKey === nextKey);
}

/** Normalize persisted epoch timestamps. Older deployments occasionally stored
 * epoch seconds while current Workers use epoch milliseconds. */
export function normalizeEpochMilliseconds(value) {
    const timestamp = Number(value || 0);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return 0;
    return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
}

/** One source of truth for auction increment configuration across UI and Worker. */
export function getRoomBidIncrement(room) {
    if ((room?.bid_increment_mode || "multiplier") === "fixed") {
        return getConfiguredBidIncrement(room?.fixed_bid_increment ?? room?.base_bid_increment ?? room?.bid_increment ?? 5);
    }
    const base = room?.base_bid_increment ?? room?.minimum_custom_bid_increment ?? room?.bid_increment ?? 5;
    const multipliers = Array.isArray(room?.allowed_bid_multipliers)
        ? room.allowed_bid_multipliers.map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
        : [1];
    return getConfiguredBidIncrement(Number(base) * (multipliers[0] || 1));
}
export function getInitialOpenBidDeadline(serverNow, configuredSeconds = OPEN_BID_TIMER_SECONDS) {
    const seconds = Number(configuredSeconds);
    const safeSeconds = Number.isFinite(seconds) ? Math.min(600, Math.max(1, seconds)) : OPEN_BID_TIMER_SECONDS;
    return Number(serverNow) + safeSeconds * 1000;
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

/** Validate a normal room bid against the host-selected increment mode.
 * Flexible custom bids are validated separately using minimum_custom_bid_increment.
 */
export function getRoomBidValidation(amount, currentBid, basePrice, room, customBid = false) {
    const increment = getRoomBidIncrement(room);
    if (customBid && room?.flexible_custom_bidding) {
        return getBidIncrementValidation(amount, currentBid, basePrice, room?.minimum_custom_bid_increment ?? increment);
    }
    const bidUnits = toCurrencyUnits(amount);
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const referenceUnits = currentUnits > 0 ? currentUnits : baseUnits;
    const hasAcceptedBid = currentUnits > 0;
    const difference = bidUnits - referenceUnits;
    const mode = room?.bid_increment_mode || "multiplier";
    let valid = false;
    if ([bidUnits, currentUnits, baseUnits].every(Number.isSafeInteger) && bidUnits > 0) {
        if (!hasAcceptedBid && difference === 0) valid = true;
        else if (mode === "fixed") {
            const step = toCurrencyUnits(room?.fixed_bid_increment ?? increment);
            valid = Number.isSafeInteger(step) && step > 0 && difference >= step && difference % step === 0;
        } else {
            const baseStep = toCurrencyUnits(room?.base_bid_increment ?? increment);
            const configured = Array.isArray(room?.allowed_bid_multipliers)
                ? room.allowed_bid_multipliers.map(Number).filter((n) => Number.isFinite(n) && n > 0)
                : [1, 2, 3, 5, 10];
            valid = Number.isSafeInteger(baseStep) && baseStep > 0
                && difference > 0
                && configured.some((multiplier) => difference === Math.round(baseStep * multiplier));
        }
    }
    const minimum = getNextMinimumBid(currentBid, basePrice, increment);
    return {
        valid,
        reason: valid ? "" : bidUnits < toCurrencyUnits(minimum) ? "stale_bid" : "invalid_increment",
        minimum,
        reference: fromCurrencyUnits(referenceUnits),
        increment,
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
export function getQuickBidCards(currentBid, basePrice, configuredIncrement = 5, room = null) {
    const currentUnits = toCurrencyUnits(currentBid || 0);
    const baseUnits = toCurrencyUnits(basePrice || 0);
    const incrementUnits = positiveIncrementUnits(configuredIncrement);
    const hasAcceptedBid = currentUnits > 0;
    const referenceUnits = hasAcceptedBid ? currentUnits : baseUnits;
    const mode = room?.bid_increment_mode || "multiplier";
    const multipliers = room && mode === "multiplier" && Array.isArray(room.allowed_bid_multipliers)
        ? room.allowed_bid_multipliers.map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
        : [1, 2, 3];
    const steps = multipliers.length ? multipliers : [1];
    return steps.map((multiplier, index) => {
        const stepUnits = mode === "fixed"
            ? incrementUnits * (index + 1)
            : toCurrencyUnits(Number(room?.base_bid_increment || configuredIncrement) * multiplier);
        const amountUnits = hasAcceptedBid
            ? referenceUnits + stepUnits
            : room ? referenceUnits : referenceUnits + index * incrementUnits;
        return { card: `${multiplier}x`, multiplier, increment: fromCurrencyUnits(stepUnits), amount: fromCurrencyUnits(amountUnits) };
    });
}

/** All-In is restricted to the final slot needed to satisfy the minimum squad. */
export function isFinalRequiredSlot(minSquadSize, playersCount) {
    return Math.max(0, Number(minSquadSize || 0) - Number(playersCount || 0)) === 1;
}

/** Resolve the next open-bid deadline after an accepted bid. Normal bids use
 * the host's reset-after-bid duration; bids inside the final-window threshold
 * use the configured anti-sniping duration instead. Rejected bids never call it.
 */
export function getLotEndAfterBid(currentEndsAt, now, resetSeconds = 10, finalWindowSeconds = 15) {
    const end = Number(currentEndsAt) || 0;
    const serverNow = Number(now) || 0;
    const remaining = end - serverNow;
    const resetValue = Number(resetSeconds);
    const reset = Number.isFinite(resetValue) ? Math.min(600, Math.max(1, resetValue)) : 10;
    const finalValue = Number(finalWindowSeconds);
    const finalWindow = Number.isFinite(finalValue) ? Math.min(600, Math.max(0, finalValue)) : 15;
    const inFinalWindow = remaining > 0 && finalWindow > 0 && remaining <= finalWindow * 1000;
    return serverNow + (inFinalWindow ? finalWindow : reset) * 1000;
}
