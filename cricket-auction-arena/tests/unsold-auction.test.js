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
    assert.match(source, /auction_round: currentRound \+ 1/);
    assert.match(source, /first_round_sold_count/);
    assert.match(source, /second_round_sold_count/);
    assert.match(source, /unsold_round_total/);
    assert.match(source, /status: "available",\s*auction_round: currentRound \+ 1/);
});

test("second-round player nomination rejects sold and already nominated players", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const nominatePlayer = createServerFn");
    const end = source.indexOf("export const skipOrUnsoldPlayer = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /player\.status === "sold"/);
    assert.match(handler, /player\.status === "nominated"/);
});

test("End Auction force-ends without minimum-squad validation", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("export const finalizeAuction = createServerFn");
    const end = source.indexOf("export const setLineup = createServerFn", start);
    const handler = source.slice(start, end);
    assert.match(handler, /authorized force-end operation/i);
    assert.match(handler, /canForceEndAuction\(room, authorizedActor\)/);
    assert.match(handler, /isGlobalSuperAdminAccount\(context\.user\.id\)/);
    assert.doesNotMatch(handler, /SQUADS_INCOMPLETE/);
    assert.doesNotMatch(handler, /summarizeSquadCompletion|SQUADS_INCOMPLETE|min_squad_size/);
    assert.match(handler, /event_type: "auction_completed"/);
    assert.match(handler, /type: "auction_completed"/);
});

test("completion policy offers round two when incomplete teams and unsold players remain", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 5 }], unsoldCount: 4 }).action, "offer_unsold_round");
});

test("incomplete squads never block termination after all player lots are processed", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 5 }], unsoldCount: 0, unsoldRoundStarted: true }).action, "complete");
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 5 }], unsoldCount: 0 }).action, "complete");
});

test("unsold players are offered as another round even after an earlier unsold round", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 2 }], unsoldCount: 2, unsoldRoundStarted: true }).action, "offer_unsold_round");
});

test("completion policy requires active lots and remaining players to be resolved", () => {
    assert.equal(evaluateAuctionCompletion({ unprocessedCount: 3 }).action, "continue_auction");
    assert.equal(evaluateAuctionCompletion({ activeLot: true }).action, "close_active_lot");
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 5 }] }).action, "complete");
});

test("completion policy finishes the active round queue before offering the unsold round", () => {
    assert.equal(evaluateAuctionCompletion({ incompleteTeams: [{ team: "Demo", missing: 1 }], unsoldCount: 3, unprocessedCount: 2 }).action, "continue_auction");
});

test("unsold auction can repeat for third and later rounds", async () => {
    const source = await fs.readFile(new URL("../src/lib/server-fns.js", import.meta.url), "utf8");
    const start = source.indexOf("async function reactivateUnsoldPlayers");
    const end = source.indexOf("async function openLot", start);
    const handler = source.slice(start, end);
    assert.match(handler, /currentRound \+ 1/);
    assert.doesNotMatch(handler, /if \\(room\\.unsold_round_started\\) return/);
    assert.match(handler, /Unsold auction round/);
});
