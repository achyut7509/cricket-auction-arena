import test from "node:test";
import assert from "node:assert/strict";
import { getNextMinimumBid, getSuggestedBids, getQuickBidCards, getBidIncrementValidation, isValidIncrementBid, isFinalRequiredSlot, getLotEndAfterBid, getInitialOpenBidDeadline, OPEN_BID_TIMER_SECONDS, resolveIncrementForAmount, parseBidIncrementSchedule } from "../src/lib/bid-rules.js";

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

test("each open-bid lot starts with a server deadline exactly 60 seconds ahead", () => {
    assert.equal(OPEN_BID_TIMER_SECONDS, 60);
    assert.equal(getInitialOpenBidDeadline(1_000), 61_000);
});

test("host-configured 60, 80 and 100 second durations are preserved for each new player", () => {
    const now = 1_000_000;
    assert.equal(getInitialOpenBidDeadline(now, 60), now + 60_000);
    assert.equal(getInitialOpenBidDeadline(now, 80), now + 80_000);
    assert.equal(getInitialOpenBidDeadline(now, 100), now + 100_000);
});

test("bids at 55, 48, 40, 30, 20 and 16 seconds remaining never reset the original deadline", () => {
    const end = 60_000;
    for (const remainingSeconds of [55, 48, 40, 30, 20, 16]) {
        const acceptedAt = end - remainingSeconds * 1000;
        assert.equal(getLotEndAfterBid(end, acceptedAt, 15, 15), end, `${remainingSeconds}s remaining`);
    }
});

test("a bid at exactly 15 seconds does not extend; bids below 15 seconds add exactly 15 seconds", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 45_000, 15, 15), end, "exactly 15s remaining does not extend");
    assert.equal(getLotEndAfterBid(end, 46_000, 15, 15), 75_000, "14s remaining adds 15s");
    assert.equal(getLotEndAfterBid(end, 50_000, 15, 15), 75_000, "10s remaining adds 15s");
    assert.equal(getLotEndAfterBid(end, 55_000, 15, 15), 75_000, "5s remaining adds 15s");
    assert.equal(getLotEndAfterBid(end, 58_000, 15, 15), 75_000, "2s remaining adds 15s");
    assert.equal(getLotEndAfterBid(75_000, 61_000, 15, 15), 90_000, "a subsequent late bid adds another 15s");
    assert.equal(getLotEndAfterBid(75_000, 59_000, 15, 15), 75_000, "more than 15s remaining does not extend");
    assert.equal(getLotEndAfterBid(75_000, 75_000, 15, 15), 75_000, "expired lot does not extend");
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

test("timer extension is unchanged above 15 seconds and adds exactly 15 seconds to the existing deadline in final window", () => {
    const originalDeadline = 60_000;
    assert.equal(getLotEndAfterBid(originalDeadline, 12_000, 15, 15), originalDeadline); // 48s remain
    assert.equal(getLotEndAfterBid(originalDeadline, 30_000, 15, 15), originalDeadline); // 30s remain
    assert.equal(getLotEndAfterBid(originalDeadline, 40_000, 15, 15), originalDeadline); // 20s remain
    assert.equal(getLotEndAfterBid(originalDeadline, 44_000, 15, 15), originalDeadline); // 16s remain
    const atBoundary = getLotEndAfterBid(originalDeadline, 45_000, 15, 15);
    assert.equal(atBoundary, originalDeadline); // exactly 15s does not extend
    const firstExtension = getLotEndAfterBid(originalDeadline, 46_000, 15, 15);
    assert.equal(firstExtension, 75_000); // 14s remaining + exactly 15s
    assert.equal(getLotEndAfterBid(firstExtension, 61_000, 15, 15), 90_000);
    assert.equal(getLotEndAfterBid(90_000, 76_000, 15, 15), 105_000);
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


test("host-configured open timer is used for the initial lot deadline", () => {
    assert.equal(getInitialOpenBidDeadline(1_000, 60), 61_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 80), 81_000);
    assert.equal(getInitialOpenBidDeadline(1_000, 100), 101_000);
});

test("tiered schedule resolves increment by current bid band", () => {
    const room = {
        base_bid_increment: 5,
        bid_increment_schedule: [
            { upTo: 50, increment: 5 },
            { upTo: 100, increment: 10 },
            { upTo: 200, increment: 20 },
            { upTo: null, increment: 25 },
        ],
    };
    assert.equal(resolveIncrementForAmount(room, 0), 5);
    assert.equal(resolveIncrementForAmount(room, 45), 5);
    assert.equal(resolveIncrementForAmount(room, 50), 10);
    assert.equal(resolveIncrementForAmount(room, 99), 10);
    assert.equal(resolveIncrementForAmount(room, 150), 20);
    assert.equal(resolveIncrementForAmount(room, 250), 25);
});

test("tiered schedule drives next minimum and validation", () => {
    const room = {
        base_bid_increment: 5,
        bid_increment_schedule: [
            { upTo: 50, increment: 5 },
            { upTo: 100, increment: 10 },
            { upTo: null, increment: 25 },
        ],
    };
    assert.equal(getNextMinimumBid(45, 20, room), 50);
    assert.equal(getNextMinimumBid(50, 20, room), 60);
    assert.equal(getBidIncrementValidation(60, 50, 20, room).valid, true);
    assert.equal(getBidIncrementValidation(55, 50, 20, room).valid, false);
    assert.equal(getBidIncrementValidation(20, 0, 20, room).valid, true);
});

test("flat increment still works when schedule is absent", () => {
    const room = { base_bid_increment: 7 };
    assert.equal(resolveIncrementForAmount(room, 100), 7);
    assert.equal(getNextMinimumBid(14, 7, room), 21);
    assert.equal(getBidIncrementValidation(21, 14, 7, room).valid, true);
    assert.equal(getBidIncrementValidation(20, 14, 7, room).valid, false);
});

test("parseBidIncrementSchedule rejects invalid rows", () => {
    assert.equal(parseBidIncrementSchedule(null), null);
    assert.equal(parseBidIncrementSchedule([]), null);
    assert.equal(parseBidIncrementSchedule([{ upTo: 50, increment: 0 }]), null);
    assert.ok(parseBidIncrementSchedule([{ upTo: 50, increment: 5 }]));
});
