import test from "node:test";
import assert from "node:assert/strict";
import {
    canonicalPlayerAttribute,
    getPlayerDetailAttributes,
    getPlayerStatistics,
    isRefreshableSnapshotStatus,
    importedAttributeType,
    inferImportedValue,
    normalizePlayerAttributes,
    projectPlayerSnapshotAttributes,
} from "../src/lib/player-attributes.js";
import { playerIntelligence } from "../src/lib/player-intelligence.js";

test("imported headers map common aliases and retain custom values", () => {
    assert.equal(canonicalPlayerAttribute("Wkts"), "wickets");
    assert.equal(canonicalPlayerAttribute("Matches Played"), "matches");
    assert.equal(inferImportedValue("1,250", "runs"), 1250);
    assert.equal(importedAttributeType(["12", "8.5"]), "number");

    const player = normalizePlayerAttributes({
        custom_attributes: {
            Country: "India",
            Wkts: "17",
            "Scouting note": "Strong recent form",
        },
    });
    assert.equal(player.nationality, "India");
    assert.equal(player.wickets, "17");
    assert.deepEqual(getPlayerStatistics(player).find((item) => item.label === "Wickets"), {
        label: "Wickets",
        value: "17",
    });
    assert.deepEqual(getPlayerDetailAttributes(player), [["Scouting note", "Strong recent form"]]);
});

test("player statistics include relevant numeric custom columns in comparisons", () => {
    const rows = playerIntelligence([
        { player_key: "a", custom_attributes: { "Impact points": 90 } },
        { player_key: "b", custom_attributes: { "Impact points": 20 } },
    ]);

    assert.equal(rows[0].intelligence.customMetrics, 1);
    assert.ok(rows[0].intelligence.overall > rows[1].intelligence.overall);
});

test("active auction refresh projection updates player fields without touching price or lot status", () => {
    const snapshot = projectPlayerSnapshotAttributes({
        full_name: "Player A",
        runs: 800,
        batting_avg: 42.5,
        base_price: 75,
        custom_attributes: { "Impact points": 90 },
    });

    assert.equal(snapshot.runs, 800);
    assert.equal(snapshot.batting_average, 42.5);
    assert.deepEqual(snapshot.custom_attributes, { "Impact points": 90 });
    assert.equal(Object.hasOwn(snapshot, "base_price"), false);
    assert.equal(Object.hasOwn(snapshot, "status"), false);
});

test("active auction refresh is limited to open and unsold lots", () => {
    assert.equal(isRefreshableSnapshotStatus("AVAILABLE"), true);
    assert.equal(isRefreshableSnapshotStatus("nominated"), true);
    assert.equal(isRefreshableSnapshotStatus("unsold"), true);
    assert.equal(isRefreshableSnapshotStatus("sold"), false);
    assert.equal(isRefreshableSnapshotStatus("skipped"), false);
});
