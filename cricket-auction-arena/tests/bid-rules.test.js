import test from "node:test";
import assert from "node:assert/strict";
import { getNextMinimumBid, getSuggestedBids, getQuickBidCards, isValidIncrementBid, normalizeCustomBid, isFinalRequiredSlot, getLotEndAfterBid, getInitialOpenBidDeadline, OPEN_BID_TIMER_SECONDS } from "../src/lib/bid-rules.js";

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

test("custom increment validation also supports a different base price", () => {
    assert.equal(isValidIncrementBid(20, 0, 20, 5), true);
    assert.equal(isValidIncrementBid(25, 0, 20, 5), true);
    assert.equal(isValidIncrementBid(22, 0, 20, 5), false);
});

test("suggested bids respect the bidder's maximum affordable amount", () => {
    assert.deepEqual(getSuggestedBids(5, 5, 5, 15), [10, 15]);
});

test("invalid custom bids round upward to the next valid increment", () => {
    assert.equal(normalizeCustomBid(12, 10, 5, 5), 15);
    assert.equal(normalizeCustomBid(17, 10, 5, 5), 20);
    assert.equal(normalizeCustomBid(7, 0, 5, 5), 10);
    assert.equal(normalizeCustomBid(10, 10, 5, 5), 15);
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

test("bids at 55, 48, 40, 30, 20 and 16 seconds remaining never reset the original deadline", () => {
    const end = 60_000;
    for (const remainingSeconds of [55, 48, 40, 30, 20, 16]) {
        const acceptedAt = end - remainingSeconds * 1000;
        assert.equal(getLotEndAfterBid(end, acceptedAt, 15, 15), end, `${remainingSeconds}s remaining`);
    }
});

test("a bid in the final 15 seconds resets the deadline to exactly 15 seconds from server acceptance", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 45_000, 15, 15), 60_000);
    assert.equal(getLotEndAfterBid(end, 46_000, 15, 15), 61_000);
    assert.equal(getLotEndAfterBid(61_000, 51_000, 15, 15), 66_000);
    assert.equal(getLotEndAfterBid(61_000, 30_000, 15, 15), 61_000);
    assert.equal(getLotEndAfterBid(61_000, 61_000, 15, 15), 61_000);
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

test("timer extension is unchanged by bids above 15 seconds and resets on every accepted final-window bid", () => {
    const originalDeadline = 60_000;
    assert.equal(getLotEndAfterBid(originalDeadline, 12_000, 15, 15), originalDeadline); // 48s remain
    assert.equal(getLotEndAfterBid(originalDeadline, 30_000, 15, 15), originalDeadline); // 30s remain
    assert.equal(getLotEndAfterBid(originalDeadline, 40_000, 15, 15), originalDeadline); // 20s remain
    assert.equal(getLotEndAfterBid(originalDeadline, 44_000, 15, 15), originalDeadline); // 16s remain
    const firstExtension = getLotEndAfterBid(originalDeadline, 45_000, 15, 15);
    assert.equal(firstExtension, 60_000);
    assert.equal(getLotEndAfterBid(firstExtension, 50_000, 15, 15), 65_000);
    assert.equal(getLotEndAfterBid(65_000, 60_000, 15, 15), 75_000);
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


test("required production bid validation matrix uses the actual backend rule function", async () => {
    const { getBidIncrementValidation } = await import("../src/lib/bid-rules.js");
    const cases = [
        [5, 0, 5, 5, true],
        [10, 5, 5, 5, true],
        [15, 5, 5, 5, true],
        [15, 10, 5, 5, true],
        [20, 10, 5, 5, true],
        [20, 15, 5, 5, true],
        [22, 20, 5, 5, false],
        [25, 20, 5, 5, true],
        [11, 6, 5, 5, true],
        [16, 6, 5, 5, true],
    ];
    for (const [amount, current, base, increment, expected] of cases) {
        assert.equal(
            getBidIncrementValidation(amount, current, base, increment).valid,
            expected,
            `amount=${amount}, current=${current}, base=${base}, increment=${increment}`,
        );
    }
});

test("60-second timer deadline and final 15-second anti-sniping window", async () => {
    const { getInitialOpenBidDeadline, getLotEndAfterBid } = await import("../src/lib/bid-rules.js");
    const start = 1_800_000_000_000;
    const deadline = getInitialOpenBidDeadline(start);
    assert.equal(deadline, start + 60_000);
    for (const secondsLeft of [55, 48, 40, 30, 20, 16]) {
        assert.equal(getLotEndAfterBid(deadline, deadline - secondsLeft * 1000), deadline);
    }
    const at15 = deadline - 15_000;
    assert.equal(getLotEndAfterBid(deadline, at15), at15 + 15_000);
    const at10 = deadline - 10_000;
    assert.equal(getLotEndAfterBid(at15 + 15_000, at10), at10 + 15_000);
    assert.equal(getLotEndAfterBid(deadline, deadline), deadline);
});
