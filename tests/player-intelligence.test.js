import test from "node:test";
import assert from "node:assert/strict";
import { buildPlayerIntelligence, calculatePurseSurvival, calculateScarcity, comparePlayers, marketSummary, optimizeSquad, parseBowlingBest, recommendForTeam, strategicBidPlan, summarizeIntelligence } from "../src/lib/player-intelligence.js";

const rows = [
  { player_key: "bat", full_name: "Bat Strong", runs: 1200, highest: 110, batting_avg: 42, batting_sr: 155, thirties: 8, fifties: 9, fours: 110, sixes: 70, not_outs: 12, ducks: 1, base_price: 40, wickets: 1 },
  { player_key: "bowl", full_name: "Bowl Strong", runs: 90, highest: 20, batting_avg: 8, batting_sr: 70, wickets: 55, bowling_best: "5/20", three_wickets: 9, five_wickets: 3, economy: 6.1, bowling_sr: 13, bowling_avg: 14, base_price: 35 },
  { player_key: "dual", full_name: "Dual Skill", runs: 700, highest: 75, batting_avg: 30, batting_sr: 130, fifties: 5, fours: 70, sixes: 25, wickets: 25, three_wickets: 3, five_wickets: 1, economy: 7.2, bowling_sr: 20, bowling_avg: 22, base_price: 50 },
  { player_key: "sparse", full_name: "Sparse Data", runs: null, batting_avg: null, wickets: null, bowling_best: "bad", base_price: 10 },
];
const scored = buildPlayerIntelligence(rows);

test("parses bowling best figures without treating them as decimals", () => {
  assert.deepEqual(parseBowlingBest("5/20"), { wickets: 5, runsConceded: 20 });
  assert.equal(parseBowlingBest("not known"), null);
});

test("builds role-free scores and preserves missing evidence", () => {
  const bat = scored.find((p) => p.player_key === "bat");
  const bowl = scored.find((p) => p.player_key === "bowl");
  const sparse = scored.find((p) => p.player_key === "sparse");
  assert.ok(bat.intelligence.batting > bat.intelligence.bowling);
  assert.ok(bowl.intelligence.bowling > bowl.intelligence.batting);
  assert.ok(sparse.intelligence.batting === null || sparse.intelligence.bowling === null);
  assert.ok(sparse.profile.includes("Insufficient Statistical Evidence"));
  assert.ok(!scored.some((p) => p.role || p.playing_role));
});

test("summarizes team dimensions without converting missing metrics into zeros", () => {
  const summary = summarizeIntelligence(scored.slice(0, 2));
  assert.equal(summary.count, 2);
  assert.ok(summary.batting > 0);
});

test("calculates purse reserve, strategic budget and max next bid", () => {
  const team = { purse_total: 1000, purse_spent: 600, purse_remaining: 400, players_count: 3 };
  const result = calculatePurseSurvival(team, { squad_size: 5, min_player_price: 20 }, rows);
  assert.equal(result.reserve, 40);
  assert.equal(result.strategic, 360);
  assert.equal(result.maxNext, 380);
});

test("scarcity excludes sold players when caller supplies only available pool", () => {
  const teams = [{ team_name: "A", strength: { batting: 40, bowling: 40 } }];
  const scarcity = calculateScarcity(teams, scored.filter((p) => p.player_key !== "bat"));
  assert.ok(scarcity.every((s) => s.available <= 3));
});

test("finds comparable alternatives and market prices from sold records", () => {
  const alternatives = comparePlayers(scored[0], scored.slice(1));
  assert.equal(alternatives.length, 2);
  const sold = [{ ...scored[1], status: "sold", purchase_price: 60 }, { ...scored[2], status: "sold", purchase_price: 80 }];
  const market = marketSummary(sold, scored[0], [...sold, scored[0]]);
  assert.equal(market.average, 70);
  assert.equal(market.median, 70);
});

test("team recommendations and squad optimization respect purse and slots", () => {
  const team = { team_name: "A", purse_total: 100, purse_spent: 0, purse_remaining: 100, players_count: 0, squad: [], strength: { batting: 30, bowling: 60, consistency: 30, power: 30, impact: 60, economy: 60 } };
  const room = { squad_size: 2, min_player_price: 10 };
  const rec = recommendForTeam(team, scored.filter((p) => p.player_key !== "sparse"), room);
  assert.ok(rec.bestOverall);
  const plan = optimizeSquad(team, scored.filter((p) => p.player_key !== "sparse"), "balanced", room);
  assert.equal(plan.picks.length, 2);
  assert.ok(plan.estimatedCost <= 100);
});

test("strategic bids never exceed maximum affordable bid", () => {
  const team = { purse_total: 100, purse_spent: 50, purse_remaining: 50, players_count: 1, strength: { batting: 30, bowling: 30 } };
  const room = { squad_size: 3, min_player_price: 10, current_high_bid: 20, current_lot_base: 10 };
  const plan = strategicBidPlan({ team, room, player: scored[0], alternatives: [], market: { average: 20 }, increment: 5 });
  assert.ok(plan.conservative <= plan.maxAffordable);
  assert.ok(plan.balanced <= plan.maxAffordable);
  assert.ok(plan.aggressive <= plan.maxAffordable);
  assert.ok(plan.walkAway <= plan.maxAffordable);
});

test("scarcity excludes sold and unavailable players even if present in input", () => {
  const sold = { ...scored[1], status: "sold" };
  const available = { ...scored[2], status: "available" };
  const teams = [{ team_name: "A", strength: { batting: 20, bowling: 20, power: 20, consistency: 20, impact: 20, economy: 20 } }];
  const result = calculateScarcity(teams, [sold, available]);
  const wicketTaking = result.find((x) => x.name === "High wicket-taking");
  assert.equal(wicketTaking.available, available.intelligence.impact >= 70 ? 1 : 0);
});

test("leadership score is confidence-adjusted by captaincy sample size", () => {
  const leaders = buildPlayerIntelligence([
    { player_key: "few", captaincy_matches: 1, captaincy_win_percentage: 100, base_price: 10 },
    { player_key: "many", captaincy_matches: 30, captaincy_win_percentage: 70, base_price: 10 },
  ]);
  assert.ok(leaders.find((p) => p.player_key === "few").intelligence.leadership < leaders.find((p) => p.player_key === "many").intelligence.leadership);
});
