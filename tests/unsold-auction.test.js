import test from "node:test";
import assert from "node:assert/strict";
import { summarizeSquadCompletion, evaluateAuctionCompletion } from "../src/lib/auction-calculations.js";
import fs from "node:fs/promises";

const teams = [
    { id: "a", team_name: "Team A", purse_remaining: 1000, participant_role: "bidder" },
    { id: "b", team_name: "Team B", purse_remaining: 700, participant_role: "bidder" },
    { id: "c", team_name: "Team C", purse_remaining: 500, participant_role: "bidder" },
    { id: "d", team_name: "Spectators", is_spectator: true, participant_role: "spectator" },
];
const squad = (participant_id, count) => Array.from({ length: count }, (_, i) => ({ participant_id, player_key: `${participant_id}-${i}` }));

test("squad completion uses actual TeamSquad composition and identifies exact missing slots", () => {
    const result = summarizeSquadCompletion(teams, [...squad("a", 11), ...squad("b", 8), ...squad("c", 5), ...squad("d", 0)], 5, 15);
    assert.deepEqual(result.incomplete.map((team) => [team.team, team.count, team.missing]), []);
    assert.equal(result.complete.length, 3);
});

test("multiple incomplete teams report missing players using the configured minimum", () => {
    const result = summarizeSquadCompletion(teams, [...squad("a", 11), ...squad("b", 2), ...squad("c", 3)], 5, 15);
    assert.deepEqual(result.incomplete.map((team) => [team.team, team.missing]), [["Team B", 3], ["Team C", 2]]);
});

test("maximum squad slots and remaining purse are exposed for second-round eligibility", () => {
    const result = summarizeSquadCompletion(teams, [...squad("a", 15), ...squad("b", 4), ...squad("c", 5)], 5, 15);
    assert.equal(result.teams.find((team) => team.team === "Team A").slots, 0);
    assert.equal(result.teams.find((team) => team.team === "Team B").slots, 11);
    assert.equal(result.teams.find((team) => team.team === "Team B").purse, 700);
});

test("unsold round persists round identity and second-round sold counters", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    assert.match(source, /const nextRound = currentRound \+ 1/);
    assert.match(source, /auction_round: nextRound/);
    assert.match(source, /first_round_sold_count/);
    assert.match(source, /second_round_sold_count/);
    assert.match(source, /unsold_round_total/);
    assert.match(source, /selectedPlayerIds/);
    assert.match(source, /invalid_selection/);
    assert.match(source, /status: selectedSet\.has\(String\(player\.id\)\) \? "available" : "unsold",\s*auction_round: nextRound/);
});

test("second-round player nomination rejects sold and already nominated players", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const nominatePlayer = createServerFn");
    const end = source.indexOf("export const skipOrUnsoldPlayer = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /player\.status === "sold"/);
    assert.match(handler, /player\.status === "nominated"/);
});

test("Super Admin force-end is separated from normal creator completion validation", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const finalizeAuction = createServerFn");
    const end = source.indexOf("export const setLineup = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /const isSuperAdmin = await isGlobalSuperAdminAccount/);
    assert.match(handler, /if \(!isSuperAdmin\)/);
    assert.match(handler, /SQUADS_INCOMPLETE|UNSOLD_ROUND_AVAILABLE|PLAYERS_REMAIN/);
    assert.match(handler, /const eventType = isSuperAdmin \? "auction_force_ended" : "auction_completed"/);
    assert.match(handler, /was_force_ended: isSuperAdmin/);
    assert.match(handler, /reauction_available: true/);
});


test("Super Admin can force-end pre-start, live and paused auctions while normal completion stays live/paused only", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const finalizeAuction = createServerFn");
    const end = source.indexOf("export const setLineup = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /forceEndEligibleStatuses = \["WAITING", "READY", "SCHEDULED", "UPCOMING", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"\]/);
    assert.match(handler, /isSuperAdmin \? !forceEndEligibleStatuses\.includes\(currentStatus\) : !\["AUCTION_LIVE", "AUCTION_PAUSED"\]\.includes\(currentStatus\)/);
    assert.match(handler, /status: \"unsold\"/);
    assert.match(source, /const forceEndStateEligible = \["WAITING", "READY", "SCHEDULED", "UPCOMING", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"\]\.includes/);
});

test("completion policy offers round two when incomplete teams and unsold players remain", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 5 }], unsoldCount: 4 }).action, "conduct_unsold_auction");
});

test("completion policy blocks incomplete squads after round two with no unprocessed lots", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 2 }], unsoldCount: 2, unsoldRoundStarted: true }).action, "blocked_incomplete_squads");
});

test("completion policy requires active lots and remaining players to be resolved", () => {
    assert.equal(evaluateAuctionCompletion({ unprocessedCount: 3 }).action, "continue_auction");
    assert.equal(evaluateAuctionCompletion({ activeLot: true }).action, "close_active_lot");
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [] }).action, "complete");
});

test("completion policy finishes the active round queue before offering the unsold round", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 1 }], unsoldCount: 3, unprocessedCount: 2 }).action, "continue_auction");
});


test("unsold rounds can repeat and only carry forward unsold players from the immediately prior round", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("async function reactivateUnsoldPlayers(");
    const end = source.indexOf("\nasync function openLot(", start);
    const handler = source.slice(start, end);
    assert.match(handler, /const nextRound = currentRound \+ 1/);
    assert.match(handler, /Number\(player\.auction_round \|\| 1\) === currentRound/);
    assert.match(handler, /!player\.sold_to && !player\.winning_participant_id/);
    assert.doesNotMatch(handler, /if \(room\.unsold_round_started\)/);
    assert.match(handler, /unsold_round_history: nextHistory/);
});

test("completed auctions can reopen for selected unsold players without admitting old available lots", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const startUnsoldRound = createServerFn");
    const end = source.indexOf("export const setBidderHold = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /selectedPlayerIds: z\.array\(z\.string\(\)\)/);
    assert.match(handler, /AUCTION_COMPLETED/);
    assert.match(source, /status: "AUCTION_LIVE"/);
    assert.match(source, /auction_round: Math\.max\(1, Number\(room\.auction_round \|\| 1\)\)/);
});

test("each completed re-auction round receives a separate persistent result and audit history", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    assert.match(source, /auction-result-\$\{room\.id\}-round-/);
    assert.match(source, /completed_round_history/);
    assert.match(source, /auditEventType/);
    assert.match(source, /auctionResults,/);
});
