import test from "node:test";
import assert from "node:assert/strict";
import { getNextMinimumBid, getSuggestedBids, isValidIncrementBid, normalizeCustomBid, isFinalRequiredSlot, getLotEndAfterBid } from "../src/lib/bid-rules.js";

test("base bid options show base, plus one increment, plus two increments", () => {
    assert.deepEqual(getSuggestedBids(0, 5, 5, 100), [5, 10, 15]);
});

test("suggested options move with the current highest bid", () => {
    assert.deepEqual(getSuggestedBids(5, 5, 5, 100), [10, 15, 20]);
    assert.deepEqual(getSuggestedBids(10, 5, 5, 100), [15, 20, 25]);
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

test("early bids do not reset a 60-second timer", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 10_000, 15, 15), end);
    assert.equal(getLotEndAfterBid(end, 44_000, 15, 15), end);
});

test("a bid in the final 15 seconds adds 15 seconds to the existing deadline", () => {
    const end = 60_000;
    assert.equal(getLotEndAfterBid(end, 45_000, 15, 15), 75_000);
    assert.equal(getLotEndAfterBid(75_000, 65_000, 15, 15), 90_000);
});
