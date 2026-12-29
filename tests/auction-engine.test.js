import { canDeleteCompletedAuction } from "../src/lib/auction-calculations.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
    bidIncrement,
    maxBidAllowed,
    nextMinBid,
    computePool,
} from "../src/lib/auction-engine.server.js";

test("suggested bid increments remain exact whole-number amounts", () => {
    assert.equal(bidIncrement(95), 5);
    assert.equal(bidIncrement(100), 10);
    assert.equal(bidIncrement(200), 20);
    assert.equal(bidIncrement(400), 25);
    assert.equal(nextMinBid(500000, 200000), 500025);
});

test("maximum bid reserves one base price for each remaining slot after the current player", () => {
    const maximum = maxBidAllowed({
        purseRemaining: 6500000,
        squadSize: 11,
        playersCount: 7,
        minPlayerPrice: 200000,
    });
    assert.equal(maximum, 5900000);
});

test("maximum bid never exceeds zero when the mandatory reserve is larger", () => {
    const maximum = maxBidAllowed({
        purseRemaining: 100,
        squadSize: 11,
        playersCount: 7,
        minPlayerPrice: 500,
    });
    assert.equal(maximum, 0);
});

test("computePool safely handles missing optional statistics", () => {
    const pool = computePool([
        {
            player_key: "p1",
            full_name: "Player One",
            playing_role: "Batter",
            base_price: 100,
            runs: null,
            batting_average: null,
            strike_rate: null,
            highest_score: null,
        },
    ]);
    assert.equal(pool.length, 1);
    assert.equal(pool[0].base_price, 100);
    assert.equal(Number.isFinite(pool[0].performance_score), true);
    assert.equal(Number.isNaN(pool[0].performance_score), false);
});

test("maximum bid reserves mandatory minimum slots rather than optional maximum slots", () => {
    const maximum = maxBidAllowed({
        purseRemaining: 1000,
        squadSize: 15,
        minSquadSize: 11,
        playersCount: 5,
        minPlayerPrice: 20,
    });
    assert.equal(maximum, 900);
});


test("only the original creator can delete their completed auction", () => {
    const room = { created_by: "host-1", status: "AUCTION_COMPLETED" };
    assert.equal(canDeleteCompletedAuction(room, { id: "host-1", role: "user" }), true);
    assert.equal(canDeleteCompletedAuction(room, { id: "host-2", role: "host" }), false);
    assert.equal(canDeleteCompletedAuction(room, { id: "host-2", role: "admin" }), false);
});

test("live, paused and waiting auctions cannot be deleted by their creator", () => {
    for (const status of ["WAITING", "READY", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"]) {
        assert.equal(canDeleteCompletedAuction({ created_by: "host-1", status }, { id: "host-1" }), false);
    }
});


test("computePool performance score does not depend on a declared player role", () => {
    const stats = { runs: 500, batting_average: 32, strike_rate: 140, highest_score: 80, fours: 45, sixes: 25, fifties: 4, wickets: 20, bowling_average: 22, economy_rate: 7, bowling_strike_rate: 19 };
    const pool = computePool([
        { player_key: "role-a", playing_role: "Batter", ...stats },
        { player_key: "role-b", playing_role: "Bowler", ...stats },
    ]);
    assert.equal(pool[0].performance_score, pool[1].performance_score);
    assert.equal("role_used" in pool[0], false);
});
