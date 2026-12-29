/**
 * Role-free statistical intelligence for Cricket Auction Arena.
 * Scores are percentile-based within the current auction's frozen player pool.
 * Missing values are omitted (never silently converted to zero). No playing
 * position or wicketkeeping ability is inferred from these statistics.
 */
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const round = (n, places = 1) => Number.isFinite(n) ? Number(n.toFixed(places)) : null;
const finite = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
const first = (p, keys) => { for (const k of keys) if (finite(p?.[k])) return Number(p[k]); return null; };
const keyOf = (p) => String(p?.player_key ?? p?.player_id ?? p?.id ?? p?.full_name ?? p?.player_name ?? "");
const METRICS = {
  runs: ["runs"], average: ["batting_avg", "batting_average"], sr: ["batting_sr", "strike_rate", "batting_strike_rate"],
  highest: ["highest", "highest_score"], thirties: ["thirties", "30s", "thirties_count"], fifties: ["fifties", "50s"],
  fours: ["fours", "4s"], sixes: ["sixes", "6s"], notOuts: ["not_outs", "not outs"], ducks: ["ducks"],
  wickets: ["wickets"], three: ["three_wickets", "3_wickets", "3 Wickets"], five: ["five_wickets", "5_wickets"],
  economy: ["economy", "economy_rate"], bowlSr: ["bowling_sr", "bowling_strike_rate"], bowlAvg: ["bowling_avg", "bowling_average"],
  captainMatches: ["captaincy_matches", "captaincy_matches_count"], captainWin: ["captaincy_win_percentage", "captaincy_win_pct"],
  runsConceded: ["runs_conceded"],
};
const get = (p, metric) => {
  const v = first(p, METRICS[metric]);
  if (v === null || v < 0) return null;
  if (metric === "captainWin" && v > 100) return null;
  return v;
};

export function parseBowlingBest(raw) {
  if (raw == null || String(raw).trim() === "") return null;
  const m = String(raw).trim().match(/^(\d+)\s*[/\-:]\s*(\d+)$/);
  return m ? { wickets: Number(m[1]), runsConceded: Number(m[2]) } : null;
}

function percentileMap(players, metric, lowerBetter = false) {
  const rows = players.map((p) => ({ key: keyOf(p), v: get(p, metric) })).filter((x) => x.key && x.v !== null);
  const result = new Map();
  if (!rows.length) return result;
  for (const row of rows) {
    const better = rows.filter((x) => lowerBetter ? x.v > row.v : x.v < row.v).length;
    const equal = rows.filter((x) => x.v === row.v).length;
    result.set(row.key, (better + equal * 0.5) / rows.length * 100);
  }
  return result;
}
function weighted(pcts, weights) {
  let sum = 0, used = 0;
  for (const [metric, weight] of Object.entries(weights)) {
    if (pcts[metric] == null) continue;
    sum += pcts[metric] * weight; used += weight;
  }
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  return { score: used ? sum / used : null, coverage: total ? used / total : 0 };
}

export function buildPlayerIntelligence(inputPlayers = []) {
  const players = Array.isArray(inputPlayers) ? inputPlayers : [];
  const bestParsed = new Map(players.map((p) => [keyOf(p), parseBowlingBest(p.bowling_best ?? p.best)]));
  const specs = { runs: false, average: false, sr: false, highest: false, thirties: false, fifties: false, fours: false, sixes: false, notOuts: false, ducks: true, wickets: false, three: false, five: false, economy: true, bowlSr: true, bowlAvg: true };
  const pct = Object.fromEntries(Object.entries(specs).map(([m, lower]) => [m, percentileMap(players, m, lower)]));
  const bestWickets = percentileMap(players.map((p) => ({ ...p, wickets: bestParsed.get(keyOf(p))?.wickets ?? null })), "wickets");
  const bestRunsConceded = percentileMap(players.map((p) => ({ ...p, runs_conceded: bestParsed.get(keyOf(p))?.runsConceded ?? null })), "runsConceded", true);
  return players.map((p) => {
    const k = keyOf(p);
    const pcts = Object.fromEntries(Object.entries(pct).map(([m, map]) => [m, map.get(k) ?? null]));
    pcts.bestWickets = bestWickets.get(k) ?? null;
    pcts.bestRunsConceded = bestRunsConceded.get(k) ?? null;
    if (pcts.wickets == null) pcts.wickets = pcts.bestWickets;
    const batting = weighted(pcts, { runs: .20, average: .20, sr: .15, fifties: .10, thirties: .05, highest: .05, fours: .05, sixes: .10, notOuts: .05, ducks: .05 });
    const bowling = weighted(pcts, { wickets: .25, bowlAvg: .15, economy: .15, bowlSr: .15, three: .10, five: .15, bestWickets: .025, bestRunsConceded: .025 });
    const consistency = weighted(pcts, { average: .30, thirties: .15, fifties: .20, ducks: .20, notOuts: .15 });
    const power = weighted(pcts, { sr: .30, sixes: .25, fours: .15, highest: .15, runs: .15 });
    const impact = weighted(pcts, { wickets: .35, three: .20, five: .25, bowlSr: .10, bestWickets: .05, bestRunsConceded: .05 });
    const economy = weighted(pcts, { economy: .50, bowlAvg: .25, bowlSr: .25 });
    const captainMatches = get(p, "captainMatches"), captainWin = get(p, "captainWin");
    const leadershipCoverage = captainMatches === null || captainWin === null ? 0 : Math.min(1, captainMatches / 20);
    const leadership = leadershipCoverage ? clamp(captainWin, 0, 100) * leadershipCoverage : null;
    const dims = { batting: batting.score, bowling: bowling.score, consistency: consistency.score, power: power.score, impact: impact.score, economy: economy.score, leadership };
    const available = Object.values(dims).filter((v) => v !== null);
    const overall = available.length ? available.reduce((a, b) => a + b, 0) / available.length : null;
    const coverage = (batting.coverage + bowling.coverage + consistency.coverage + power.coverage + impact.coverage + economy.coverage + leadershipCoverage) / 7;
    const profile = [];
    if (batting.score !== null && batting.score >= 70) profile.push("Batting-Dominant");
    if (consistency.score !== null && consistency.score >= 70) profile.push("Consistent Run Scorer");
    if (power.score !== null && power.score >= 70) profile.push("Power-Hitting Profile");
    if (bowling.score !== null && bowling.score >= 70) profile.push("Bowling-Dominant");
    if (impact.score !== null && impact.score >= 70) profile.push("Wicket-Taking Profile");
    if (economy.score !== null && economy.score >= 70) profile.push("Economical Bowling Profile");
    if (batting.score !== null && bowling.score !== null && batting.score >= 60 && bowling.score >= 60) profile.push("Dual-Strength Contributor");
    if (!profile.length) profile.push(available.length >= 3 ? "Mixed Statistical Profile" : "Insufficient Statistical Evidence");
    return { ...p, player_key: k, intelligence: Object.fromEntries(Object.entries(dims).map(([d, v]) => [d, round(v)]).concat([["overall", round(overall)], ["coverage", round(coverage * 100)]])), profile, bestParsed: bestParsed.get(k), dataConfidence: coverage >= .75 ? "Good coverage" : coverage >= .4 ? "Partial coverage" : "Limited evidence" };
  });
}

export function summarizeIntelligence(players = []) {
  const dims = ["batting", "consistency", "power", "bowling", "impact", "economy", "leadership"];
  const out = { count: players.length };
  for (const d of dims) { const xs = players.map((p) => p.intelligence?.[d]).filter(finite).map(Number); out[d] = xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null; }
  out.coverage = players.length ? round(players.reduce((s, p) => s + Number(p.intelligence?.coverage || 0), 0) / players.length) : 0;
  return out;
}

export function calculatePurseSurvival(team, room, available = []) {
  const starting = Math.max(0, Number(team?.purse_total ?? team?.starting_purse ?? room?.purse_limit ?? 0));
  const spent = Math.max(0, Number(team?.purse_spent ?? team?.spent ?? 0));
  const remaining = Math.max(0, Number(team?.purse_remaining ?? starting - spent));
  const capacity = Math.max(0, Number(room?.max_squad_size ?? room?.squad_size ?? 0));
  const purchased = Math.max(0, Number(team?.players_count ?? team?.squad?.length ?? 0));
  const slots = Math.max(0, capacity - purchased);
  const minPrice = Math.max(0, Number(room?.min_player_price || 0));
  const reserve = slots * minPrice;
  const strategic = Math.max(0, remaining - reserve);
  const maxNext = slots ? Math.max(0, remaining - Math.max(0, slots - 1) * minPrice) : 0;
  const affordable = available.filter((p) => finite(p.base_price) && Math.max(minPrice, Number(p.base_price)) <= maxNext).length;
  let health = "Healthy";
  if (remaining < reserve || (slots > 0 && affordable < slots)) health = "Critical";
  else if (slots && (strategic < reserve || remaining / slots < minPrice * 2)) health = "High Risk";
  else if (slots && strategic / Math.max(1, remaining) < .35) health = "Moderate Risk";
  return { starting, spent, remaining, capacity, purchased, slots, minPrice, reserve, strategic, maxNext, averageAffordable: slots ? remaining / slots : 0, utilization: starting ? round(spent / starting * 100) : 0, affordablePlayers: affordable, health };
}

const SCARCITY_PROFILES = [
  ["High batting average", "batting", (p) => get(p, "average") !== null && p.intelligence?.batting >= 70],
  ["High strike rate", "power", (p) => get(p, "sr") !== null && p.intelligence?.power >= 70],
  ["Power hitters", "power", (p) => get(p, "sixes") !== null && p.intelligence?.power >= 70],
  ["Consistent run scorers", "consistency", (p) => p.intelligence?.consistency >= 70],
  ["High wicket-taking", "impact", (p) => p.intelligence?.impact >= 70],
  ["Economical bowling", "economy", (p) => p.intelligence?.economy >= 70],
  ["Dual-strength contributors", "dual", (p) => p.intelligence?.batting >= 60 && p.intelligence?.bowling >= 60],
];
export function calculateScarcity(teams, available) {
  const eligible = available.filter((p) => !p.status || ["available", "nominated"].includes(String(p.status).toLowerCase()));
  return SCARCITY_PROFILES.map(([name, dim, qualifies]) => {
    const candidates = eligible.filter(qualifies);
    const requiring = teams.filter((t) => dim === "dual" ? (t.strength?.batting ?? 0) < 55 || (t.strength?.bowling ?? 0) < 55 : t.strength?.[dim] == null || t.strength[dim] < 55);
    const demand = requiring.length, ratio = demand ? candidates.length / demand : candidates.length;
    const level = candidates.length === 0 || (demand > 0 && ratio < .5) ? "Critical" : ratio < 1 ? "High" : ratio < 2 ? "Moderate" : "Low";
    return { name, dimension: dim, available: candidates.length, teamsRequiring: demand, competingTeams: demand, level, candidates: [...candidates].sort((a, b) => (b.intelligence?.[dim] || 0) - (a.intelligence?.[dim] || 0)).slice(0, 3), teams: requiring.map((t) => t.team_name) };
  });
}

export function comparePlayers(target, candidates) {
  if (!target?.intelligence) return [];
  const dims = ["batting", "bowling", "consistency", "power", "impact", "economy", "leadership"];
  return candidates.filter((p) => keyOf(p) !== keyOf(target) && p.intelligence?.overall !== null).map((p) => {
    let diff = 0, total = 0;
    for (const d of dims) { const a = target.intelligence[d], b = p.intelligence?.[d]; if (finite(a) && finite(b)) { const w = d === "batting" || d === "bowling" ? 1.4 : 1; diff += Math.abs(Number(a) - Number(b)) * w; total += 100 * w; } }
    return { player: p, similarity: total ? round(100 - diff / total * 100) : 0, priceDifference: Number(p.base_price || 0) - Number(target.base_price || 0) };
  }).sort((a, b) => b.similarity - a.similarity).slice(0, 3);
}

export function marketSummary(soldPlayers = [], currentPlayer = null, scoredPool = []) {
  const priceOf = (p) => first(p, ["final_price", "purchase_price", "sold_price"]);
  const prices = soldPlayers.map(priceOf).filter((x) => x !== null && x >= 0).sort((a, b) => a - b);
  const average = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
  const median = prices.length ? (prices.length % 2 ? prices[(prices.length - 1) / 2] : (prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2) : null;
  const similar = currentPlayer ? comparePlayers(currentPlayer, scoredPool.filter((p) => String(p.status || "").toLowerCase() === "sold")) : [];
  const compPrices = similar.map((x) => priceOf(x.player)).filter((x) => x !== null);
  const comparableAverage = compPrices.length ? compPrices.reduce((a, b) => a + b, 0) / compPrices.length : null;
  const bid = Number(currentPlayer?.current_bid ?? currentPlayer?.current_high_bid ?? 0);
  return { count: prices.length, average, median, highest: prices.length ? prices.at(-1) : null, lowest: prices.length ? prices[0] : null, comparableCount: compPrices.length, comparableAverage, currentBid: bid, overpriced: compPrices.length >= 2 && comparableAverage > 0 && bid > comparableAverage * 1.5, confidence: compPrices.length >= 5 ? "Moderate" : compPrices.length >= 2 ? "Low" : "Insufficient comparable sales" };
}

function strategyScore(p, mode, team = null) {
  const i = p.intelligence || {};
  const w = mode === "batting" ? { batting: 3, consistency: 1.6, power: 2, bowling: .5, impact: .4, economy: .4 }
    : mode === "bowling" ? { batting: .5, consistency: .4, power: .4, bowling: 3, impact: 2, economy: 2 }
      : { batting: 1.5, consistency: 1.2, power: 1.2, bowling: 1.5, impact: 1.2, economy: 1.2 };
  let sum = 0, used = 0;
  for (const [d, weight] of Object.entries(w)) if (finite(i[d])) {
    const teamScore = team?.strength?.[d];
    const gapBoost = finite(teamScore) ? 1 + clamp((60 - Number(teamScore)) / 60, 0, 1) * .75 : 1;
    const adjustedWeight = weight * gapBoost;
    sum += Number(i[d]) * adjustedWeight; used += adjustedWeight;
  }
  return used ? sum / used : 0;
}

/** Bounded beam-search over the best 80 candidates; includes existing players separately. */
export function optimizeSquad(team, available, mode, room) {
  const purse = calculatePurseSurvival(team, room, available), slots = purse.slots;
  if (!slots) return { picks: [], estimatedCost: 0, complete: true, reason: "Configured squad capacity is already complete." };
  const candidates = available.filter((p) => finite(p.base_price) && Number(p.base_price) >= 0).slice().sort((a, b) => strategyScore(b, mode, team) - strategyScore(a, mode, team)).slice(0, 80);
  let beam = [{ picks: [], cost: 0, score: 0 }];
  for (const p of candidates) {
    const price = Math.max(purse.minPrice, Number(p.base_price));
    const next = [...beam];
    for (const state of beam) {
      if (state.picks.length >= slots || state.cost + price + (slots - state.picks.length - 1) * purse.minPrice > purse.remaining) continue;
      if (state.picks.some((x) => keyOf(x) === keyOf(p))) continue;
      next.push({ picks: [...state.picks, p], cost: state.cost + price, score: state.score + strategyScore(p, mode, team) });
    }
    next.sort((a, b) => (b.score / Math.max(1, b.picks.length)) - (a.score / Math.max(1, a.picks.length)) || a.cost - b.cost);
    beam = next.slice(0, 120);
  }
  const best = beam.filter((s) => s.picks.length === slots).sort((a, b) => b.score - a.score || a.cost - b.cost)[0] || beam.sort((a, b) => b.picks.length - a.picks.length || b.score - a.score)[0];
  const picks = best?.picks || [];
  return { picks, estimatedCost: best?.cost || 0, complete: picks.length === slots, reason: picks.length === slots ? "A budget-feasible combination was found from available player snapshots; future winning prices may differ from base-price estimates." : `Only ${picks.length} of ${slots} remaining slots can be filled under the current base-price estimate and reserve.` };
}

export function recommendForTeam(team, available, room) {
  const purse = calculatePurseSurvival(team, room, available);
  const affordable = available.filter((p) => finite(p.base_price) && Number(p.base_price) <= purse.maxNext && finite(p.intelligence?.overall));
  const squad = team.squad || [];
  const strength = team.strength || summarizeIntelligence(squad);
  const gaps = ["batting", "bowling", "consistency", "power", "impact", "economy"].map((d) => ({ dimension: d, gap: strength[d] == null ? 1 : clamp((65 - strength[d]) / 65, 0, 1) }));
  const rank = (p) => {
    const i = p.intelligence || {};
    const fit = gaps.reduce((s, g) => s + (Number(i[g.dimension] || 0) * g.gap), 0) / Math.max(.01, gaps.reduce((s, g) => s + g.gap, 0));
    const value = fit / Math.max(1, Number(p.base_price || purse.minPrice || 1));
    return { fit, value };
  };
  const sorted = [...affordable].sort((a, b) => rank(b).fit - rank(a).fit);
  const by = (dim) => [...affordable].sort((a, b) => (Number(b.intelligence?.[dim] || -1) - Number(a.intelligence?.[dim] || -1)))[0] || null;
  return { affordable, bestOverall: sorted[0] || null, bestValue: [...affordable].sort((a, b) => rank(b).value - rank(a).value)[0] || null, bestBatting: by("batting"), bestBowling: by("bowling"), bestDual: affordable.filter((p) => p.intelligence?.batting >= 60 && p.intelligence?.bowling >= 60).sort((a, b) => (b.intelligence.batting + b.intelligence.bowling) - (a.intelligence.batting + a.intelligence.bowling))[0] || null, bestPower: by("power"), bestImpact: by("impact"), bestEconomy: by("economy"), gaps };
}

export function strategicBidPlan({ team, room, player, alternatives = [], market = null, increment = 1 }) {
  const purse = calculatePurseSurvival(team, room, []);
  const nextMinimum = Number(room?.current_high_bid || 0) > 0 ? Number(room.current_high_bid) + Math.max(1, Number(increment || 1)) : Number(room?.current_lot_base ?? player?.base_price ?? 0);
  const score = Number(player?.intelligence?.overall || 0), base = Number(player?.base_price || room?.current_lot_base || 0);
  const squad = team?.strength || {};
  const needs = ["batting", "bowling", "consistency", "power", "impact", "economy"].reduce((best, d) => squad[d] == null || squad[d] < 55 ? best + 1 : best, 0);
  const marketRef = market?.comparableAverage || market?.average || base;
  const scarcityFactor = alternatives.length <= 1 ? 1.12 : alternatives.length <= 3 ? 1.05 : .92;
  const needFactor = needs >= 4 ? 1.12 : needs >= 2 ? 1.04 : .9;
  const rawWalkAway = Math.max(base, Math.min(purse.maxNext, Math.max(base, marketRef) * (.75 + score / 100 * .55) * scarcityFactor * needFactor));
  const step = Math.max(1, Number(increment || 1));
  const reference = Number(room?.current_high_bid || 0) > 0 ? Number(room.current_high_bid) : Number(room?.current_lot_base ?? player?.base_price ?? 0);
  const snap = (n) => reference + Math.max(0, Math.floor((n - reference) / step)) * step;
  const walkAway = Math.min(purse.maxNext, Math.max(nextMinimum, snap(rawWalkAway)));
  const conservative = Math.min(purse.maxNext, nextMinimum);
  const balanced = Math.min(walkAway, Math.max(nextMinimum, snap((nextMinimum + walkAway) / 2)));
  const aggressive = Math.min(purse.maxNext, Math.max(balanced, walkAway));
  return { nextMinimum, maxAffordable: purse.maxNext, conservative, balanced, aggressive, walkAway, canBid: purse.slots > 0 && purse.remaining >= nextMinimum && purse.maxNext >= nextMinimum, purse };
}
