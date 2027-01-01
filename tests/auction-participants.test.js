import test from "node:test";
import assert from "node:assert/strict";
import { getUniqueActiveBidders } from "../src/lib/auction-participants.js";

test("unique active bidders count one team per account and prefer the host record", () => {
    const bidders = getUniqueActiveBidders([
        { id: "host", user_id: "host-user", is_host: true, joined_at: "2026-01-01T00:00:00Z" },
        { id: "duplicate-host", user_id: "host-user", joined_at: "2026-01-02T00:00:00Z" },
        { id: "member-old", user_id: "member-user", joined_at: "2026-01-03T00:00:00Z" },
        { id: "member-new", user_id: "member-user", joined_at: "2026-01-04T00:00:00Z" },
    ]);

    assert.deepEqual(bidders.map((participant) => participant.id), ["host", "member-old"]);
});

test("bidder capacity ignores spectators and participants who already left", () => {
    const bidders = getUniqueActiveBidders([
        { id: "host", user_id: "host-user", is_host: true },
        { id: "left", user_id: "left-user", leave_status: "left" },
        { id: "spectator", user_id: "spectator-user", is_spectator: true },
        { id: "member", user_id: "member-user", participant_role: "bidder" },
        { id: "overflow", user_id: "overflow-user", participant_role: "bidder" },
    ], 2);

    assert.deepEqual(bidders.map((participant) => participant.id), ["host", "member"]);
});
