import test from "node:test";
import assert from "node:assert/strict";
import { selectRandomAvailablePlayer } from "../src/lib/auction-player-selection.js";

test("random nomination excludes the current player and selects from available players", () => {
    const players = [
        { player_key: "current" },
        { player_key: "first" },
        { player_key: "second" },
    ];

    assert.equal(selectRandomAvailablePlayer(players, "current", () => 0).player_key, "first");
    assert.equal(selectRandomAvailablePlayer(players, "current", () => 0.99).player_key, "second");
});

test("random nomination returns null when no eligible player remains", () => {
    assert.equal(selectRandomAvailablePlayer([{ player_key: "current" }], "current"), null);
});
