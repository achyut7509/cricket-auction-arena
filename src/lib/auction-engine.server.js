import { buildPlayerIntelligence } from "./player-intelligence.js";

// Pure auction maths: performance percentiles, base prices, purse rules.
// Server-only module — never imported by client components.

export const DEFAULTS = {
    maxBidders: 10,
    squadSize: 11,
    reservePlayers: 30,
    purseLimit: 1000,
    bidTimerSeconds: 20,
    resetTimerSeconds: 10,
    sealedDurationSeconds: 30,
    minPlayerPrice: 20,
    minBasePrice: 20,
    maxBasePrice: 200,
};

export const FANTASY_DEFAULTS = {
    run: 1, four: 1, six: 2, fifty: 8, hundred: 16, duck: -2,
    wicket: 25, bowledLbw: 8, threeWicket: 4, fourWicket: 8, fiveWicket: 16, maiden: 12,
    catch: 8, stumping: 12, runOut: 12, playerOfMatch: 10,
};

const round5 = (v) => Math.round(v / 5) * 5;

export function priceTier(score) {
    if (score >= 90) return "Elite";
    if (score >= 75) return "Premium";
    if (score >= 60) return "Strong";
    if (score >= 40) return "Standard";
    return "Development";
}

export function bidIncrement(current) {
    if (current < 100) return 5;
    if (current < 200) return 10;
    if (current < 400) return 20;
    return 25;
}

export function nextMinBid(currentBid, basePrice) {
    return currentBid > 0 ? currentBid + bidIncrement(currentBid) : basePrice;
}

/** Highest amount a team may spend and still afford to fill its remaining slots. */
export function maxBidAllowed({ purseRemaining, squadSize, minSquadSize = squadSize, playersCount, minPlayerPrice }) {
    const slotsAfter = Math.max(0, minSquadSize - playersCount - 1);
    return Math.max(0, Math.floor(purseRemaining - slotsAfter * minPlayerPrice));
}

export function roomCode(length = 8) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
    return out;
}

/**
 * Returns rows ready to persist on the room's player pool.
 */
export function computePool(records, { minBasePrice = DEFAULTS.minBasePrice, maxBasePrice = DEFAULTS.maxBasePrice } = {}) {
    // The same role-free statistical intelligence engine powers pool scoring,
    // live recommendations and squad analysis. Explicit host/imported base prices
    // remain authoritative; only legacy rows without a price receive a derived one.
    return buildPlayerIntelligence(records).map((player) => {
        const performance = Number.isFinite(player.intelligence?.overall) ? player.intelligence.overall : 0;
        const derivedPrice = round5(minBasePrice + performance * ((maxBasePrice - minBasePrice) / 100));
        const basePrice = player.base_price != null && Number.isFinite(Number(player.base_price))
            ? Number(player.base_price)
            : Math.max(minBasePrice, Math.min(maxBasePrice, derivedPrice));
        const coverage = Number(player.intelligence?.coverage || 0) / 100;
        const { id: _recordId, ...source } = player;
        return {
            ...source,
            performance_score: Math.round(performance * 10) / 10,
            batting_score: player.intelligence?.batting ?? null,
            bowling_score: player.intelligence?.bowling ?? null,
            consistency_score: player.intelligence?.consistency ?? null,
            power_score: player.intelligence?.power ?? null,
            bowling_impact_score: player.intelligence?.impact ?? null,
            economy_score: player.intelligence?.economy ?? null,
            fielding_score: null,
            experience_score: null,
            recognition_score: player.intelligence?.leadership ?? null,
            price_tier: priceTier(performance),
            base_price: basePrice,
            data_quality: coverage >= 0.75 ? "complete" : coverage >= 0.4 ? "partial" : "sparse",
        };
    });
}

export function requiredPoolSize(bidders, squadSize, reserve) {
    return bidders * squadSize + reserve;
}

export function formatCredits(v) {
    const n = Number(v || 0);
    return n.toLocaleString("en-US");
}