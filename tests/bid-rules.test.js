import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getNextMinimumBid, getSuggestedBids, getQuickBidCards, getBidIncrementValidation, isValidIncrementBid, isFinalRequiredSlot, getLotEndAfterBid, getInitialOpenBidDeadline, OPEN_BID_TIMER_SECONDS, getRoomBidIncrement, getRoomBidValidation } from "../src/lib/bid-rules.js";
import { calculatePoolRequirement, calculateTeamPurse, calculateMaximumAffordableBid, calculateBidderHoldState, createBidderHoldPatch, calculateBidStrategy, getLeadershipDeadline } from "../src/lib/auction-calculations.js";

test("leadership selection deadline is 60 seconds after auction completion unless explicitly set", () => {
    assert.equal(getLeadershipDeadline({ ended_at: 1_700_000_000 }), 1_700_000_060_000);
    assert.equal(getLeadershipDeadline({ ended_at: 1_700_000_000_000 }), 1_700_000_060_000);
    assert.equal(getLeadershipDeadline({ ended_at: 1_700_000_000, leadership_deadline_at: 1_700_000_030 }), 1_700_000_030_000);
});

test("base bid options show base, plus one increment, plus two increments", () => {
    assert.deepEqual(getSuggestedBids(0, 5, 5, 100), [5, 10, 15]);
});

test("suggested options move with the current highest bid", () => {
    assert.deepEqual(getSuggestedBids(5, 5, 5, 100), [10, 15, 20]);
    assert.deepEqual(getSuggestedBids(10, 5, 5, 100), [15, 20, 25]);
});


test("three quick-bid cards follow the exact requested progression", () => {
    assert.deepEqual(getQuickBidCards(0, 5, 5).map((card) => card.amount), [5, 10, 15]);
    assert.deepEqual(getQuickBidCards(5, 5, 5).map((card) => card.amount), [10, 15, 20]);
    assert.deepEqual(getQuickBidCards(10, 5, 5).map((card) => card.amount), [15, 20, 25]);
    assert.deepEqual(getQuickBidCards(15, 5, 5).map((card) => card.amount), [20, 25, 30]);
});

test("quick-bid cards use the configured increment rather than a hardcoded amount", () => {
    assert.deepEqual(getQuickBidCards(0, 100, 25).map((card) => card.amount), [100, 125, 150]);
    assert.deepEqual(getQuickBidCards(100, 100, 25).map((card) => card.amount), [125, 150, 175]);
});

test("consecutive accepted bids move all three cards from the latest accepted bid", () => {
    const states = [0, 5, 10, 15, 20, 25].map((bid) => getQuickBidCards(bid, 5, 5).map((card) => card.amount));
    assert.deepEqual(states, [[5, 10, 15], [10, 15, 20], [15, 20, 25], [20, 25, 30], [25, 30, 35], [30, 35, 40]]);
});

test("custom bids must follow the exact configured increment", () => {
    assert.equal(getNextMinimumBid(5, 5, 5), 10);
    assert.equal(isValidIncrementBid(10, 5, 5, 5), true);
    assert.equal(isValidIncrementBid(15, 5, 5, 5), true);
    assert.equal(isValidIncrementBid(12, 5, 5, 5), false);
    assert.equal(isValidIncrementBid(9, 5, 5, 5), false);
});

test("the displayed next minimum of 10 is accepted when current bid is 5 and increment is 5", () => {
    const validation = getBidIncrementValidation(10, 5, 5, 5);
    assert.equal(validation.valid, true);
    assert.equal(validation.minimum, 10);
    assert.equal(validation.reference, 5);
    assert.equal(validation.increment, 5);
});

test("custom increment validation also supports a different base price", () => {
    assert.equal(isValidIncrementBid(20, 0, 20, 5), true);
    assert.equal(isValidIncrementBid(25, 0, 20, 5), true);
    assert.equal(isValidIncrementBid(22, 0, 20, 5), false);
});

test("suggested bids respect the bidder's maximum affordable amount", () => {
    assert.deepEqual(getSuggestedBids(5, 5, 5, 15), [10, 15]);
});

test("All-In is available only on the final mandatory squad slot", () => {
    assert.equal(isFinalRequiredSlot(11, 10), true);
    assert.equal(isFinalRequiredSlot(11, 9), false);
    assert.equal(isFinalRequiredSlot(11, 11), false);
});

test("open-bid lots use the host-configured initial timer", () => {
    assert.equal(OPEN_BID_TIMER_SECONDS, 60);
    assert.equal(getInitialOpenBidDeadline(1_000), 61_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 45), 46_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 5), 6_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 120), 121_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 1), 2_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 180), 181_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 600), 601_000);
});

test("accepted bids preserve the running countdown outside the late-bid window", () => {
    const end = 60_000;
    for (const remainingSeconds of [55, 48, 40, 30, 20, 16, 15]) {
        const acceptedAt = end - remainingSeconds * 1000;
        assert.equal(getLotEndAfterBid(end, acceptedAt, 15), end, `${remainingSeconds}s remaining`);
    }
});

test("accepted bids below the configured late-bid threshold restore its buffer", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 45_000, 15), end, "exactly 15s remaining does not trigger an extension");
    assert.equal(getLotEndAfterBid(end, 46_000, 15), 61_000, "14s remaining restores the clock to 15s");
    assert.equal(getLotEndAfterBid(end, 57_000, 15), 72_000, "3s remaining restores the clock to 15s");
    assert.equal(getLotEndAfterBid(end, 30_000, 0), end, "zero disables late-bid extensions");
});


test("continuous bidding accepts repeated teams whenever they are no longer constrained by turn order", () => {
    const sequence = [
        ["Team A", 5], ["Team B", 10], ["Team A", 15], ["Team D", 20],
        ["Team B", 25], ["Team A", 30], ["Team C", 35], ["Team D", 40],
    ];
    let current = 0;
    for (const [, amount] of sequence) {
        assert.equal(isValidIncrementBid(amount, current, 5, 5), true);
        current = amount;
    }
    assert.equal(current, 40);
});

test("late-bid buffer is dynamic and repeated late bids extend the deadline", () => {
    const originalDeadline = 60_000;
    assert.equal(getLotEndAfterBid(originalDeadline, 30_000, 15), originalDeadline);
    assert.equal(getLotEndAfterBid(originalDeadline, 45_000, 15), originalDeadline, "exact threshold is not below the window");
    assert.equal(getLotEndAfterBid(originalDeadline, 51_000, 15), 66_000);
    assert.equal(getLotEndAfterBid(66_000, 60_000, 15), 75_000);
    assert.equal(getLotEndAfterBid(500_000, 200_000, 65), 500_000, "normal bid preserves the 300s remaining");
    assert.equal(getLotEndAfterBid(260_000, 200_000, 65), 265_000, "bid below the 65s window restores a 65s buffer");
});

test("increment validation is relative to the latest reference, not zero", () => {
    assert.equal(isValidIncrementBid(5, 0, 5, 5), true); // opening bid equals base
    assert.equal(isValidIncrementBid(10, 5, 5, 5), true);
    assert.equal(isValidIncrementBid(15, 5, 5, 5), true);
    assert.equal(isValidIncrementBid(20, 5, 5, 5), true);
    assert.equal(isValidIncrementBid(11, 6, 5, 5), true);
    assert.equal(isValidIncrementBid(16, 6, 5, 5), true);
    assert.equal(isValidIncrementBid(21, 6, 5, 5), true);
    assert.equal(isValidIncrementBid(20, 15, 5, 5), true);
    assert.equal(isValidIncrementBid(25, 15, 5, 5), true);
    assert.equal(isValidIncrementBid(22, 20, 5, 5), false);
    assert.equal(isValidIncrementBid(23, 20, 5, 5), false);
});

test("quick bid cards use the same relative increment calculation for a non-multiple current bid", () => {
    assert.deepEqual(getQuickBidCards(6, 5, 5).map((card) => card.amount), [11, 16, 21]);
});

test("increment validation supports configured increments other than five", () => {
    assert.equal(isValidIncrementBid(113, 103, 10, 10), true);
    assert.equal(isValidIncrementBid(123, 103, 10, 10), true);
    assert.equal(isValidIncrementBid(118, 103, 10, 10), false);
    assert.equal(isValidIncrementBid(107, 103, 10, 2), true);
});

test("currency increment arithmetic uses integer paise without floating point modulo", () => {
    assert.equal(isValidIncrementBid(10.15, 10.05, 10, 0.05), true);
    assert.equal(isValidIncrementBid(10.17, 10.05, 10, 0.05), false);
});

test("increment validation returns precise stale and increment reasons using the latest reference", async () => {
    const { getBidIncrementValidation } = await import("../src/lib/bid-rules.js");
    assert.deepEqual(getBidIncrementValidation(5, 0, 5, 5).valid, true);
    assert.equal(getBidIncrementValidation(10, 5, 5, 5).valid, true);
    assert.equal(getBidIncrementValidation(15, 10, 5, 5).valid, true);
    assert.equal(getBidIncrementValidation(20, 15, 5, 5).valid, true);
    assert.equal(getBidIncrementValidation(27, 20, 5, 5).reason, "invalid_increment");
    assert.equal(getBidIncrementValidation(22, 20, 5, 5).reason, "stale_bid");
    assert.equal(getBidIncrementValidation(15, 20, 5, 5).reason, "stale_bid");
});

test("configured increment aliases resolve identically for older and current room records", async () => {
    const { getRoomBidIncrement } = await import("../src/lib/bid-rules.js");
    assert.equal(getRoomBidIncrement({ base_bid_increment: 10 }), 10);
    assert.equal(getRoomBidIncrement({ minimum_custom_bid_increment: 7 }), 7);
    assert.equal(getRoomBidIncrement({ bid_increment: 2.5 }), 2.5);
    assert.equal(getRoomBidIncrement({}), 5);
});

test("legacy epoch seconds are normalized to milliseconds without changing modern timestamps", async () => {
    const { normalizeEpochMilliseconds } = await import("../src/lib/bid-rules.js");
    assert.equal(normalizeEpochMilliseconds(1_800_000_000), 1_800_000_000_000);
    assert.equal(normalizeEpochMilliseconds(1_800_000_000_000), 1_800_000_000_000);
    assert.equal(normalizeEpochMilliseconds(0), 0);
});

test("card amounts remain anchored to a non-round current bid and configured increment", () => {
    assert.deepEqual(getQuickBidCards(6, 5, 5).map((card) => card.amount), [11, 16, 21]);
    assert.deepEqual(getQuickBidCards(100, 90, 7).map((card) => card.amount), [107, 114, 121]);
});


test("custom bid accepts any positive multiple of the increment above the latest accepted bid", async () => {
    const { getBidIncrementValidation } = await import("../src/lib/bid-rules.js");
    for (const amount of [15, 20, 25, 30, 35]) {
        assert.equal(getBidIncrementValidation(amount, 10, 5, 5).valid, true, `₹${amount} should be valid`);
    }
    for (const amount of [11, 12, 13, 14, 16, 17]) {
        assert.equal(getBidIncrementValidation(amount, 10, 5, 5).valid, false, `₹${amount} should be invalid`);
    }
});

test("custom bid validation is anchored to the current highest bid, not zero", async () => {
    const { getBidIncrementValidation } = await import("../src/lib/bid-rules.js");
    assert.equal(getBidIncrementValidation(11, 6, 5, 5).valid, true);
    assert.equal(getBidIncrementValidation(16, 6, 5, 5).valid, true);
    assert.equal(getBidIncrementValidation(12, 6, 5, 5).valid, false);
});


test("pool requirement keeps player quantities separate from purse amounts", () => {
    assert.deepEqual(calculatePoolRequirement({
        maxBidders: 2, squadSize: 5, reservePlayers: 20, eligiblePlayers: 20,
    }), {
        requiredSquadPlayers: 10, reservePlayers: 20, totalRequiredPool: 30,
        eligiblePlayers: 20, shortage: 10, surplus: 0,
    });
    assert.equal(calculatePoolRequirement({
        maxBidders: 2, squadSize: 5, reservePlayers: 20, eligiblePlayers: 30,
    }).shortage, 0);
});

test("team purse summary derives spend, remaining balance and slots from actual purchases", () => {
    assert.deepEqual(calculateTeamPurse({
        startingPurse: 1000, spentPurse: 250, squadSize: 5, playersPurchased: 2,
    }), {
        startingPurse: 1000, spentPurse: 250, remainingPurse: 750,
        squadCapacity: 5, playersPurchased: 2, remainingSlots: 3, averagePurchase: 125,
    });
});

test("maximum affordable bid preserves minimum price for the remaining two slots", () => {
    assert.equal(calculateMaximumAffordableBid({
        remainingPurse: 600, remainingSlots: 3, minimumPlayerPrice: 20,
    }), 560);
});

test("maximum bid reserves the actual cheapest future base prices for mandatory slots", () => {
    assert.equal(calculateMaximumAffordableBid({
        remainingPurse: 100,
        remainingSlots: 5,
        minimumPlayerPrice: 20,
        futurePlayerBasePrices: [5, 5, 5, 5],
    }), 80);
    assert.equal(calculateMaximumAffordableBid({
        remainingPurse: 100,
        remainingSlots: 4,
        minimumPlayerPrice: 5,
        futurePlayerBasePrices: [10, 5, 20],
    }), 65);
    assert.equal(calculateMaximumAffordableBid({
        remainingPurse: 100,
        remainingSlots: 5,
        minimumPlayerPrice: 5,
        futurePlayerBasePrices: [5, 5, 5],
    }), 0);
});

test("multiplier quick bids use the configured 1, 2, 3, 5 and 10 tiers", () => {
    const room = { bid_increment_mode: "multiplier", base_bid_increment: 5, allowed_bid_multipliers: [1, 2, 3, 5, 10] };
    assert.equal(getRoomBidIncrement(room), 5);
    assert.deepEqual(getQuickBidCards(10, 5, 5, room).map((card) => card.amount), [15, 20, 25, 35, 60]);
});

test("fixed increment mode is independent of multiplier tiers", () => {
    const room = { bid_increment_mode: "fixed", fixed_bid_increment: 10, base_bid_increment: 5, allowed_bid_multipliers: [1, 2, 3, 5, 10] };
    assert.equal(getRoomBidIncrement(room), 10);
    assert.deepEqual(getQuickBidCards(100, 5, 10, room).map((card) => card.amount), [110, 120, 130]);
});


test("tier validation accepts only the configured multiplier amounts", () => {
    const room = { bid_increment_mode: "multiplier", base_bid_increment: 5, allowed_bid_multipliers: [2, 3, 5] };
    assert.equal(getRoomBidValidation(15, 10, 5, room).valid, false);
    assert.equal(getRoomBidValidation(20, 10, 5, room).valid, true);
    assert.equal(getRoomBidValidation(25, 10, 5, room).valid, true);
    assert.equal(getRoomBidValidation(30, 10, 5, room).valid, false);
});

test("flexible custom bids use the separate minimum custom increment", () => {
    const room = {
        bid_increment_mode: "multiplier", base_bid_increment: 5,
        allowed_bid_multipliers: [1, 2, 3], flexible_custom_bidding: true,
        minimum_custom_bid_increment: 1,
    };
    assert.equal(getRoomBidValidation(11, 10, 5, room, true).valid, true);
    assert.equal(getRoomBidValidation(11, 10, 5, room, false).valid, false);
});


test("bidder hold allowance is shared per nominated player and not per bidder", () => {
    assert.deepEqual(calculateBidderHoldState({
        bidder_hold_enabled: true, bidder_hold_count: 2, current_lot_holds_used: 1,
        bidder_hold_seconds: 30, status: "AUCTION_LIVE", hold_ends_at: 0,
    }), { enabled: true, maximum: 2, used: 1, remaining: 1, active: false, holdEndsAt: 0, durationSeconds: 30 });
});

test("bidder hold state disables holds and recognises an active server hold", () => {
    assert.equal(calculateBidderHoldState({ bidder_hold_enabled: false, bidder_hold_count: 2 }).remaining, 0);
    const active = calculateBidderHoldState({
        bidder_hold_enabled: true, bidder_hold_count: 2, current_lot_holds_used: 2,
        bidder_hold_seconds: 30, status: "AUCTION_HELD", hold_ends_at: 123456,
    });
    assert.equal(active.remaining, 0);
    assert.equal(active.active, true);
    assert.equal(active.holdEndsAt, 123456);
});

test("bidder holds pause the live lot, preserve its remaining time, and consume the shared allowance", () => {
    const now = 1_800_000_000_000;
    const room = {
        bidder_hold_enabled: true,
        bidder_hold_count: 2,
        bidder_hold_seconds: 30,
        current_lot_holds_used: 1,
        lot_ends_at: now + 4200,
    };
    const holdPatch = createBidderHoldPatch(room, now, "Team B");
    assert.deepEqual(holdPatch, {
        status: "AUCTION_HELD",
        lot_ends_at: now + 4200,
        paused_remaining: 4200,
        hold_ends_at: now + 30_000,
        active_hold_by: "Team B",
        current_lot_holds_used: 2,
        timer_state: "paused",
    });
    assert.equal(calculateBidderHoldState({ ...room, ...holdPatch }).remaining, 0);
    assert.equal(now + 30_000 + holdPatch.paused_remaining, now + 34_200);
    assert.equal(calculateBidderHoldState({ ...room, current_lot_holds_used: 0 }).remaining, 2);
});

test("bidder hold patches normalize legacy lot deadlines before freezing the timer", () => {
    const now = 1_800_000_000_000;
    const patch = createBidderHoldPatch({
        bidder_hold_enabled: true,
        bidder_hold_count: 1,
        bidder_hold_seconds: 5,
        lot_ends_at: (now + 2000) / 1000,
    }, now, "Team A");
    assert.equal(patch.lot_ends_at, now + 2000);
    assert.equal(patch.paused_remaining, 2000);
    assert.equal(patch.hold_ends_at, now + 5000);
});

test("bidder hold requests persist their shared pause state atomically", async () => {
    const source = await readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const requestBidderHold = createServerFn");
    const end = source.indexOf("export const startUnsoldRound = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /createBidderHoldPatch\(room, now/);
    assert.match(handler, /casRoom\(db, room, holdPatch\)/);
});


test("strategic bid recommendations snap to legal increments and affordable ceiling", () => {
    const plan = calculateBidStrategy({ cap: 78, nextMinimum: 15, reference: 10, increment: 5, rawWalkAway: 77 });
    assert.equal(plan.canBid, true);
    assert.equal(plan.walkAway, 75);
    assert.equal(plan.conservative, 50);
    assert.equal(plan.balanced, 65);
    assert.equal(plan.aggressive, 75);
    assert.equal(plan.maximumValid, 75);
});

test("strategic bid assistant disables recommendations when the next valid bid is unaffordable", () => {
    const plan = calculateBidStrategy({ cap: 13, nextMinimum: 15, reference: 10, increment: 5, rawWalkAway: 20 });
    assert.equal(plan.canBid, false);
    assert.equal(plan.walkAway, 0);
    assert.equal(plan.maximumValid, 10);
});
