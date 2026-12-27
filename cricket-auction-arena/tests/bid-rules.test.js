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
    assert.deepEqual(getQuickBidCards(0, 5, 5).map((card) => card.amounts), [
        [5, 10, 15], [10, 15, 20], [15, 20, 25],
    ]);
    assert.deepEqual(getQuickBidCards(5, 5, 5).map((card) => card.amounts), [
        [5, 10, 15], [10, 15, 20], [15, 20, 25],
    ]);
    assert.deepEqual(getQuickBidCards(10, 5, 5).map((card) => card.amounts), [
        [10, 15, 20], [15, 20, 25], [20, 25, 30],
    ]);
    assert.deepEqual(getQuickBidCards(15, 5, 5).map((card) => card.amounts), [
        [15, 20, 25], [20, 25, 30], [25, 30, 35],
    ]);
});

test("quick-bid cards use the configured increment rather than a hardcoded amount", () => {
    assert.deepEqual(getQuickBidCards(100, 100, 25).map((card) => card.amounts), [
        [100, 125, 150], [125, 150, 175], [150, 175, 200],
    ]);
});

test("consecutive accepted bids move all three cards from the latest accepted bid", () => {
    const states = [5, 10, 15, 20].map((bid) => getQuickBidCards(bid, 5, 5).map((card) => card.amounts));
    assert.deepEqual(states[1][0], [10, 15, 20]);
    assert.deepEqual(states[2][1], [20, 25, 30]);
    assert.deepEqual(states[3][2], [30, 35, 40]);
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

test("bids at 50, 48 and 20 seconds remaining do not reset a 60-second timer", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 10_000, 15, 15), end);
    assert.equal(getLotEndAfterBid(end, 12_000, 15, 15), end);
    assert.equal(getLotEndAfterBid(end, 40_000, 15, 15), end);
});

test("a bid in the final 15 seconds resets the deadline to exactly 15 seconds from server acceptance", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 45_000, 15, 15), 60_000);
    assert.equal(getLotEndAfterBid(end, 46_000, 15, 15), 61_000);
    assert.equal(getLotEndAfterBid(61_000, 51_000, 15, 15), 66_000);
    assert.equal(getLotEndAfterBid(61_000, 30_000, 15, 15), 61_000);
    assert.equal(getLotEndAfterBid(61_000, 61_000, 15, 15), 61_000);
});
