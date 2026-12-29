import { canDeleteCompletedAuction, canDeleteAuction, canForceEndAuction, canEndAuction } from "../src/lib/auction-calculations.js";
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


test("Super Admin can delete any public/private room in any lifecycle state", () => {
    for (const status of ["WAITING", "READY", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD", "AUCTION_COMPLETED", "CANCELLED"]) {
        for (const visibility of ["public", "private"]) {
            const room = { created_by: "another-user", status, visibility };
            assert.equal(canDeleteAuction(room, { id: "super-admin", role: "GLOBAL_SUPER_ADMIN" }), true);
        }
    }
});

test("ordinary users cannot delete another creator's room or active rooms", () => {
    assert.equal(canDeleteAuction({ created_by: "other", status: "AUCTION_COMPLETED" }, { id: "user-1", role: "user" }), false);
    assert.equal(canDeleteAuction({ created_by: "user-1", status: "AUCTION_LIVE" }, { id: "user-1", role: "user" }), false);
    assert.equal(canDeleteAuction({ created_by: "user-1", status: "AUCTION_COMPLETED" }, { id: "user-1", role: "user" }), true);
});

test("legacy host and platform admin roles do not receive global deletion privileges", () => {
    const room = { created_by: "someone-else", status: "AUCTION_LIVE", visibility: "private" };
    assert.equal(canDeleteAuction(room, { id: "legacy-host", role: "host" }), false);
    assert.equal(canDeleteAuction(room, { id: "platform-admin", role: "admin" }), false);
    assert.equal(canDeleteAuction(room, { id: "global", role: "GLOBAL_SUPER_ADMIN" }), true);
});


test("only Global Super Admin receives force-end authority; creator retains normal end access", () => {
    const room = { created_by: "creator-1", host_user_id: "assigned-host" };
    assert.equal(canForceEndAuction(room, { id: "creator-1", role: "user" }), false);
    assert.equal(canForceEndAuction(room, { id: "global-admin", role: "GLOBAL_SUPER_ADMIN" }), true);
    assert.equal(canForceEndAuction(room, { id: "assigned-host", role: "host" }), false);
    assert.equal(canForceEndAuction(room, { id: "bidder", role: "user" }), false);
    assert.equal(canEndAuction(room, { id: "creator-1", role: "user" }), true);
    assert.equal(canEndAuction(room, { id: "global-admin", role: "GLOBAL_SUPER_ADMIN" }), true);
    assert.equal(canEndAuction(room, { id: "bidder", role: "user" }), false);
});

test("Super Admin force-end authorization is independent of auction lifecycle and squad completion", () => {
    for (const status of ["WAITING", "READY", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD", "AUCTION_COMPLETED"]) {
        assert.equal(canForceEndAuction({ created_by: "someone-else", status, min_squad_size: 5 }, { id: "admin", role: "GLOBAL_SUPER_ADMIN" }), true);
        assert.equal(canForceEndAuction({ created_by: "creator-1", status, min_squad_size: 5 }, { id: "creator-1", role: "user" }), false);
    }
});


test("force-end server path bypasses squad and queue validation and preserves player-pool statuses", async () => {
    const fs = await import("node:fs/promises");
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf('export const finalizeAuction = createServerFn');
    const end = source.indexOf('export const setLineup = createServerFn', start);
    const handler = source.slice(start, end);
    assert.ok(start >= 0 && end > start, "finalizeAuction handler should exist");
    assert.match(handler, /isGlobalSuperAdminAccount\(context\.user\.id\)/);
    assert.match(handler, /if \(!isSuperAdmin\)/);
    assert.match(handler, /SQUADS_INCOMPLETE|UNSOLD_ROUND_AVAILABLE|PLAYERS_REMAIN/);
    assert.match(handler, /reauction_available: true/);
    assert.match(handler, /status: "AUCTION_COMPLETED"/);
    assert.match(handler, /end_mode: endMode/);
    assert.match(handler, /timer_state: "stopped"/);
    assert.match(handler, /compareAndSwap|casRoom/);
});
