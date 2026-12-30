import { playerIntelligence } from "./player-intelligence.js";

const n = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const key = (p) => String(p?.player_key ?? p?.id ?? p?.full_name ?? p?.player_name ?? "");
const status = (p) => String(p?.status ?? "").toLowerCase();
const roles = (p) => {
  const r = String(p?.playing_role ?? p?.role ?? p?.player_role ?? "").toLowerCase();
  const out = [];
  if (/keep|wicket/.test(r) || p?.is_keeper) out.push("Wicketkeeper");
  if (/all.?round/.test(r)) out.push("All-rounder");
  if (/bowl|pace|fast|spin/.test(r)) out.push("Bowler");
  if (/bat|opener|middle/.test(r)) out.push("Batsman");
  return out.length ? [...new Set(out)] : ["Other"];
};
const overseas = (p) => {
  const c = String(p?.nationality ?? p?.country ?? "").trim().toLowerCase();
  return c ? !["india", "indian", "ind"].includes(c) : null;
};
const money = (v) => Math.max(0, n(v));

export function calculateAuctionIntelligence({ room = {}, participants = [], playerPool = [], teamSquads = [], bidHistory = [], weights = { roleNeed: 30, quality: 25, affordability: 20, combination: 15, value: 10 } } = {}) {
  const pool = Array.isArray(playerPool) ? playerPool : [];
  const soldKeys = new Set(pool.filter(p => ["sold", "purchased"].includes(status(p)) || p.sold_to || p.winning_participant_id).map(key));
  const available = pool.filter(p => ["available", "nominated"].includes(status(p)) && !soldKeys.has(key(p)));
  const statRows = playerIntelligence(pool);
  const stats = new Map(statRows.map(p => [key(p), p.intelligence]));
  const qualityOf = (p) => {
    const values = ["batting", "bowling", "consistency", "power", "impact", "economy"].map(k => stats.get(key(p))?.[k]).filter(v => v != null && Number.isFinite(v));
    return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  };
  const squadLimit = Math.max(0, n(room.max_squad_size ?? room.squad_size));
  const minPrice = money(room.min_player_price);
  const teams = participants.filter(p => !p.is_spectator && p.participant_role !== "spectator").map(p => {
    const squad = teamSquads.find(row => row.participant_id === p.id)?.players ?? [];
    const spent = squad.reduce((s, player) => s + money(player.purchase_price ?? player.sold_price), 0);
    const initial = money(p.purse_total ?? room.purse_limit);
    const remaining = p.purse_remaining == null ? Math.max(0, initial - spent) : money(p.purse_remaining);
    const slots = Math.max(0, squadLimit - squad.length);
    const counts = { Batsman: 0, Bowler: 0, "All-rounder": 0, Wicketkeeper: 0, Other: 0 };
    squad.forEach(player => roles(player).forEach(role => { counts[role] = (counts[role] ?? 0) + 1; }));
    const purchases = squad.map(player => money(player.purchase_price ?? player.sold_price)).filter(v => v > 0).sort((a, b) => a - b);
    const overseasCount = squad.map(overseas).filter(v => v === true).length;
    const maxNextAffordable = slots ? Math.max(0, remaining - Math.max(0, slots - 1) * minPrice) : 0;
    return { ...p, squad, spent, initial, remaining, slots, counts, overseasCount,
      overseasKnown: squad.filter(player => overseas(player) !== null).length,
      utilisation: initial > 0 ? spent / initial * 100 : null,
      averagePurchase: purchases.length ? purchases.reduce((a, b) => a + b, 0) / purchases.length : 0,
      highestPurchase: purchases.at(-1) ?? 0, lowestPurchase: purchases[0] ?? 0,
      budgetPerSlot: slots ? remaining / slots : 0, maxNextAffordable };
  });
  const roleNames = ["Batsman", "Bowler", "All-rounder", "Wicketkeeper"];
  const peerRatios = Object.fromEntries(roleNames.map(role => {
    const eligible = teams.filter(t => t.squad.length);
    return [role, eligible.length ? eligible.reduce((sum, t) => sum + t.counts[role] / t.squad.length, 0) / eligible.length : 0];
  }));
  const roleNeed = (team, role) => clamp((peerRatios[role] - (team.squad.length ? team.counts[role] / team.squad.length : 0)) * 260 + (!team.counts[role] && team.slots ? 18 : 0), 0, 100);
  const scored = available.map(p => {
    const playerRoles = roles(p), quality = qualityOf(p), base = money(p.base_price);
    const comparable = pool.filter(x => ["sold", "purchased"].includes(status(x)) && roles(x)[0] === playerRoles[0]).map(x => money(x.sold_price ?? x.purchase_price)).filter(Boolean).sort((a, b) => a - b);
    const median = comparable.length ? comparable[Math.floor(comparable.length / 2)] : null;
    const value = quality == null || !median || !base ? null : clamp(quality * Math.min(1.5, median / base), 0, 100);
    return { ...p, _key: key(p), roles: playerRoles, role: playerRoles[0], quality, value, comparableMedian: median };
  });
  const teamRecommendations = teams.map(team => {
    const rankedPicks = scored.map(player => {
      const need = Math.max(...player.roles.map(role => roleNeed(team, role)));
      const price = Math.max(money(player.base_price), minPrice);
      const affordable = team.slots > 0 && price <= team.maxNextAffordable;
      const perSlot = team.slots ? team.remaining / team.slots : 0;
      const affordability = affordable && perSlot ? clamp(100 * Math.min(1, perSlot / Math.max(1, price)), 0, 100) : 0;
      const combination = clamp(need * .65 + Math.min(35, player.roles.filter(r => r !== "Other").length * 12), 0, 100);
      const parts = [[need, weights.roleNeed], [player.quality, weights.quality], [affordability, weights.affordability], [combination, weights.combination], [player.value, weights.value]].filter(([v]) => v != null && n(v) >= 0);
      const totalWeight = parts.reduce((s, [, w]) => s + n(w), 0);
      const score = totalWeight ? parts.reduce((s, [v, w]) => s + v * n(w), 0) / totalWeight : null;
      return { player, score: score == null ? null : Math.round(score), need: Math.round(need), affordable, maxNextAffordable: team.maxNextAffordable,
        reasons: [need >= 55 ? `Addresses a relative ${player.roles.join("/").toLowerCase()} squad gap.` : null, player.quality == null ? "Insufficient player statistics for a quality score." : `Statistical quality ${player.quality}/100.`, affordable ? `Base price fits the next-slot budget (₹${Math.round(team.maxNextAffordable).toLocaleString("en-IN")}).` : "Not affordable within the required squad reserve."].filter(Boolean) };
    }).filter(p => p.score != null && p.affordable).sort((a, b) => b.score - a.score);
    let planBudget = team.remaining;
    const completionPlan = [];
    for (const pick of rankedPicks) {
      if (completionPlan.length >= team.slots) break;
      if (completionPlan.some(item => item.player._key === pick.player._key)) continue;
      const price = Math.max(money(pick.player.base_price), minPrice);
      const reserve = Math.max(0, team.slots - completionPlan.length - 1) * minPrice;
      if (price + reserve <= planBudget) {
        completionPlan.push(pick);
        planBudget -= price;
      }
    }
    return { team, picks: rankedPicks.slice(0, 5), completionPlan, estimatedPlanCost: team.remaining - planBudget };
  });
  const bestOverall = scored.filter(p => p.quality != null).sort((a, b) => b.quality - a.quality).slice(0, 5);
  const bestValue = scored.filter(p => p.value != null).sort((a, b) => b.value - a.value).slice(0, 5);
  const bidsByTeam = teams.map(team => {
    const bids = bidHistory.filter(b => b.bidder_id === team.id || b.participant_id === team.id).filter(b => !["rejected", "invalid", "cancelled"].includes(String(b.status ?? "").toLowerCase()));
    const amounts = bids.map(b => money(b.bid_amount)).filter(Boolean);
    return { team, bidCount: bids.length, averageBid: amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0, highestBid: Math.max(0, ...amounts) };
  });
  const currentPlayer = pool.find(p => key(p) === String(room.current_lot_key ?? "")) ?? null;
  const currentBid = money(room.current_high_bid);
  const currentQuality = currentPlayer ? qualityOf(currentPlayer) : null;
  const currentRoles = currentPlayer ? roles(currentPlayer) : [];
  const bidAdvice = teams.map(team => {
    const need = currentRoles.length ? Math.max(...currentRoles.map(role => roleNeed(team, role))) : 0;
    const alternatives = currentRoles.length ? scored.filter(p => p._key !== key(currentPlayer) && p.roles.some(r => currentRoles.includes(r))).length : 0;
    const reserve = team.slots ? Math.max(0, team.slots - 1) * minPrice : 0;
    const hardCap = team.slots ? Math.max(0, team.remaining - reserve) : 0;
    const advisoryMax = Math.min(hardCap, money(currentPlayer?.base_price) + Math.max(0, hardCap - money(currentPlayer?.base_price)) * ((currentQuality ?? 0) / 100) * (need >= 65 ? 1.12 : need >= 35 ? 1 : .82) * (alternatives <= 1 ? 1.08 : alternatives <= 4 ? 1 : .9));
    const recommendation = !currentPlayer || !team.slots || hardCap <= 0 ? "NOT A PRIORITY" : currentBid > hardCap ? "AVOID OVERPAYING" : need >= 65 && currentBid <= advisoryMax ? "STRONG TARGET" : (currentQuality ?? 0) >= 65 && currentBid <= advisoryMax ? "GOOD VALUE" : currentBid >= advisoryMax ? "BID CAUTIOUSLY" : "NOT A PRIORITY";
    return { team, need: Math.round(need), alternatives, hardCap, advisoryMax: Math.floor(advisoryMax), recommendation };
  });
  const topPurse = [...teams].sort((a, b) => b.remaining - a.remaining)[0] ?? null;
  const tight = [...teams].filter(t => t.slots > 0).sort((a, b) => a.budgetPerSlot - b.budgetPerSlot)[0] ?? null;
  const roleSupply = roleNames.map(role => ({ role, available: scored.filter(p => p.roles.includes(role)).length, teamsNeeding: teams.filter(t => roleNeed(t, role) >= 55).length }));
  const insights = [];
  if (topPurse) insights.push({ priority: "medium", title: "Financial flexibility", text: `${topPurse.team_name} has the highest confirmed remaining purse: ₹${Math.round(topPurse.remaining).toLocaleString("en-IN")}.` });
  if (tight?.slots && tight.budgetPerSlot < minPrice * 1.5) insights.push({ priority: "high", title: "Purse pressure", text: `${tight.team_name} has ₹${Math.round(tight.budgetPerSlot).toLocaleString("en-IN")} per remaining slot.` });
  const scarce = [...roleSupply].filter(x => x.teamsNeeding).sort((a, b) => (a.available - a.teamsNeeding) - (b.available - b.teamsNeeding))[0];
  if (scarce) insights.push({ priority: scarce.available <= scarce.teamsNeeding ? "high" : "medium", title: `${scarce.role} supply`, text: `${scarce.available} available player(s); ${scarce.teamsNeeding} team(s) show a relative squad gap.` });
  if (currentPlayer) insights.push({ priority: "high", title: "Current lot", text: `${currentPlayer.full_name ?? currentPlayer.player_name} is active at ₹${Math.round(currentBid || money(currentPlayer.base_price)).toLocaleString("en-IN")}.` });
  const totalSpent = teams.reduce((s, t) => s + t.spent, 0), totalInitial = teams.reduce((s, t) => s + t.initial, 0);
  return { teams, teamRecommendations, bestOverall, bestValue, bidsByTeam, bidAdvice, insights: insights.slice(0, 5), roleSupply, availablePlayers: scored,
    summary: { teamCount: teams.length, soldCount: soldKeys.size, unsoldCount: pool.filter(p => status(p) === "unsold").length, totalPurchased: teams.reduce((s, t) => s + t.squad.length, 0), totalSpent, totalInitial, utilisation: totalInitial ? totalSpent / totalInitial * 100 : null, highestRemainingTeam: topPurse, currentPlayer, currentBid } };
}
