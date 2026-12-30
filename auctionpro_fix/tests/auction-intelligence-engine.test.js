import test from "node:test";
import assert from "node:assert/strict";
import { calculateAuctionIntelligence } from "../src/lib/auction-intelligence-engine.js";

const players = [
  { id: "p1", player_key: "p1", full_name: "Batter One", playing_role: "Batsman", base_price: 10, status: "available", runs: 900, batting_average: 42, strike_rate: 145, fifties: 5, sixes: 30 },
  { id: "p2", player_key: "p2", full_name: "Spin One", playing_role: "Bowler", base_price: 5, status: "available", wickets: 45, economy_rate: 6.5, bowling_average: 18, bowling_strike_rate: 16 },
  { id: "p3", player_key: "p3", full_name: "Sold Player", playing_role: "Bowler", base_price: 5, status: "sold", sold_price: 7, sold_to: "T2", wickets: 20, economy_rate: 7 },
];
const teams = [
  { id: "T1", team_name: "Alpha", purse_total: 100, purse_remaining: 80, players_count: 1 },
  { id: "T2", team_name: "Beta", purse_total: 100, purse_remaining: 93, players_count: 1 },
];
const squads = [
  { participant_id: "T1", players: [{ player_key: "old1", full_name: "Keeper", playing_role: "Wicketkeeper", purchase_price: 20, nationality: "India" }] },
  { participant_id: "T2", players: [{ player_key: "p3", full_name: "Sold Player", playing_role: "Bowler", purchase_price: 7, nationality: "Australia" }] },
];

test("team recommendations only include currently available and affordable players", () => {
  const result = calculateAuctionIntelligence({ room: { squad_size: 4, min_player_price: 2 }, participants: teams, playerPool: players, teamSquads: squads });
  assert.ok(result.teamRecommendations.every(row => row.picks.every(pick => ["p1", "p2"].includes(pick.player.player_key))));
  assert.equal(result.summary.soldCount, 1);
});

test("purse and remaining slots derive from confirmed squad purchase records", () => {
  const result = calculateAuctionIntelligence({ room: { squad_size: 4, min_player_price: 2 }, participants: teams, playerPool: players, teamSquads: squads });
  const alpha = result.teams.find(team => team.id === "T1");
  assert.equal(alpha.spent, 20);
  assert.equal(alpha.remaining, 80);
  assert.equal(alpha.slots, 3);
  assert.equal(alpha.budgetPerSlot, 80 / 3);
});

test("current player bid advice is advisory and never exceeds financial reserve cap", () => {
  const result = calculateAuctionIntelligence({ room: { squad_size: 4, min_player_price: 5, current_lot_key: "p2", current_high_bid: 12 }, participants: teams, playerPool: players, teamSquads: squads });
  for (const advice of result.bidAdvice) assert.ok(advice.advisoryMax <= advice.hardCap);
});

test("empty or incomplete data produces safe empty recommendations", () => {
  const result = calculateAuctionIntelligence({ room: {}, participants: [], playerPool: [], teamSquads: [] });
  assert.equal(result.teams.length, 0);
  assert.equal(result.teamRecommendations.length, 0);
  assert.equal(result.availablePlayers.length, 0);
});
