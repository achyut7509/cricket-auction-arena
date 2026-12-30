import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { calculateBidStrategy } from "@/lib/auction-calculations";
import { playerIntelligence, squadIntelligence, scarcityReport, alternativesFor, purseForecast } from "@/lib/player-intelligence";
import { Activity, ArrowDownRight, ArrowUpRight, BrainCircuit, Coins, Gauge, Shield, Sparkles, Target, Trophy, Users, WandSparkles, X, Radio } from "lucide-react";

const money = (value) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(value || 0));
const num = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const roleOf = (player) => {
    const role = String(player?.playing_role || player?.role || player?.player_role || "").toLowerCase();
    if (/keeper|wicket/.test(role)) return "Wicketkeeper";
    if (/all.?round/.test(role)) return "All-rounder";
    if (/bowl/.test(role)) return "Bowler";
    if (/bat|opener|middle/.test(role)) return "Batsman";
    return "Other";
};
const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, value));
const playerScore = (p) => {
    const role = roleOf(p);
    const batting = clamp(num(p.runs) / 25 + num(p.batting_average) * 1.1 + num(p.strike_rate) / 4 + num(p.sixes) / 2 + num(p.fours) / 5, 0, 100);
    const bowling = clamp(num(p.wickets) * 2.2 + (num(p.economy_rate) ? Math.max(0, 30 - num(p.economy_rate) * 2) : 0) + (num(p.bowling_average) ? Math.max(0, 25 - num(p.bowling_average)) : 0) + (num(p.bowling_strike_rate) ? Math.max(0, 30 - num(p.bowling_strike_rate)) : 0), 0, 100);
    const fielding = clamp(num(p.catches) * 2 + num(p.stumpings) * 3 + num(p.run_outs) * 2, 0, 100);
    const allRound = clamp((batting + bowling) / 2, 0, 100);
    const primary = role === "Bowler" ? bowling : role === "All-rounder" ? allRound : batting;
    const priceEfficiency = clamp(primary / Math.max(1, num(p.base_price) / 10), 0, 100);
    const roleScore = role === "Bowler" ? bowling * .65 + fielding * .1 + priceEfficiency * .25
        : role === "All-rounder" ? batting * .35 + bowling * .35 + fielding * .1 + priceEfficiency * .2
            : role === "Wicketkeeper" ? batting * .55 + fielding * .25 + priceEfficiency * .2
                : batting * .7 + fielding * .1 + priceEfficiency * .2;
    const recent = clamp(num(p.recent_performance_score ?? p.recent_form_score ?? p.last_5_matches_score), 0, 100);
    const score = (p.recent_performance_score != null || p.recent_form_score != null || p.last_5_matches_score != null)
        ? roleScore * .85 + recent * .15 : roleScore;
    return { score: Math.round(score), batting: Math.round(batting), bowling: Math.round(bowling), fielding: Math.round(fielding), recent: Math.round(recent), role };
};
const summarizeSquad = (players = []) => {
    const counts = { Batsman: 0, Bowler: 0, "All-rounder": 0, Wicketkeeper: 0, Other: 0 };
    players.forEach((p) => { counts[roleOf(p)] += 1; });
    const batting = players.reduce((s, p) => s + playerScore(p).batting, 0);
    const bowling = players.reduce((s, p) => s + playerScore(p).bowling, 0);
    const keeper = counts.Wicketkeeper > 0;
    return { counts, batting: players.length ? Math.round(batting / players.length) : 0, bowling: players.length ? Math.round(bowling / players.length) : 0, balance: players.length ? Math.round((Math.min(counts.Batsman + counts["All-rounder"], counts.Bowler + counts["All-rounder"]) / players.length) * 100) : 0, keeper };
};
const maxAffordable = (purse, slots, minPrice) => Math.max(0, Math.min(purse, purse - Math.max(0, slots - 1) * minPrice));
const currentPlayerForRole = (players, room, fallback) => {
    const current = (room?.current_lot_key && players.find((p) => p.player_key === room.current_lot_key)) || null;
    const role = roleOf(current || fallback || {});
    return players.filter((p) => roleOf(p) === role).sort((a, b) => b._score.score - a._score.score)[0] || fallback;
};

function buildSquadScenario(mode, team, availablePlayers, room) {
    if (!team) return { candidates: [], cost: 0, valid: false };
    const targets = mode === "Batting-focused"
        ? { Batsman: 3, Bowler: 1, "All-rounder": 1, Wicketkeeper: 1 }
        : mode === "Bowling-focused"
            ? { Batsman: 1, Bowler: 3, "All-rounder": 1, Wicketkeeper: 1 }
            : { Batsman: 2, Bowler: 2, "All-rounder": 1, Wicketkeeper: 1 };
    const deficits = Object.fromEntries(Object.entries(targets).map(([role, target]) => [role, Math.max(0, target - team.composition.counts[role])]));
    const minimum = num(room?.min_player_price);
    const remainingSlots = team.slots;
    const budget = team.remaining;
    const ranked = [...availablePlayers].sort((a, b) => {
        const deficit = (deficits[roleOf(b)] || 0) - (deficits[roleOf(a)] || 0);
        return deficit || b._score.score - a._score.score;
    });
    const candidates = [];
    let budgetLeft = budget;
    for (const player of ranked) {
        if (candidates.length >= remainingSlots) break;
        const price = Math.max(minimum, num(player.base_price));
        const reserveForLater = Math.max(0, remainingSlots - candidates.length - 1) * minimum;
        if (price + reserveForLater <= budgetLeft) {
            candidates.push(player);
            budgetLeft -= price;
            deficits[roleOf(player)] = Math.max(0, (deficits[roleOf(player)] || 0) - 1);
        }
    }
    const cost = candidates.reduce((sum, player) => sum + Math.max(minimum, num(player.base_price)), 0);
    return { candidates, cost, valid: candidates.length === remainingSlots && cost <= budget };
}

function RecommendationCard({ title, player, reason, accent = "" }) {
    if (!player) return <div className="rounded-lg border border-border/50 bg-background/40 p-3"><p className="text-[11px] font-semibold">{title}</p><p className="mt-1 text-[10px] text-muted-foreground">No eligible player currently available.</p></div>;
    const score = playerScore(player);
    return <div className={`rounded-lg border border-border/60 bg-background/40 p-3 ${accent}`}><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{title}</p><p className="mt-1 truncate text-[12px] font-semibold">{player.full_name}</p><p className="text-[10px] text-muted-foreground">{score.role} · base ₹{money(player.base_price)}</p></div><span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-bold text-primary">{score.score}/100</span></div><p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">{reason || `Role-adjusted value score ${score.score}/100 from available statistical fields.`}</p></div>;
}

export function LiveAnalytics({ room, participants = [], poolStats, events = [], analyticsData }) {
    const [expanded, setExpanded] = useState(false);
    const [activeTab, setActiveTab] = useState("OVERVIEW");
    const [activeTeamId, setActiveTeamId] = useState("");
    useEffect(() => {
        const onEdgeStart = (event) => { window.__auctionIntelTouchX = event.touches[0]?.clientX ?? 0; };
        const onEdgeEnd = (event) => {
            const start = Number(window.__auctionIntelTouchX || 0);
            const end = event.changedTouches[0]?.clientX ?? start;
            if (!expanded && start > window.innerWidth - 28 && end - start < -65) setExpanded(true);
        };
        window.addEventListener("touchstart", onEdgeStart, { passive: true });
        window.addEventListener("touchend", onEdgeEnd, { passive: true });
        if (!expanded) return () => { window.removeEventListener("touchstart", onEdgeStart); window.removeEventListener("touchend", onEdgeEnd); };
        const previous = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        const onKeyDown = (event) => { if (event.key === "Escape") setExpanded(false); };
        window.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = previous;
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("touchstart", onEdgeStart);
            window.removeEventListener("touchend", onEdgeEnd);
        };
    }, [expanded]);
    const touchStart = (event) => { event.currentTarget.dataset.touchX = String(event.touches[0]?.clientX ?? 0); };
    const touchEnd = (event) => {
        const start = Number(event.currentTarget.dataset.touchX || 0);
        const delta = (event.changedTouches[0]?.clientX ?? start) - start;
        if (delta < -65) setExpanded(true);
        if (delta > 65) setExpanded(false);
    };
    const jumpTo = (tab) => {
        setActiveTab(tab);
        const ids = { OVERVIEW: "intelligence-overview", TEAMS: "intelligence-teams", PICKS: "intelligence-picks", RECOMMENDATIONS: "intelligence-recommendations" };
        document.getElementById(ids[tab])?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const data = analyticsData || {};
    const pool = data.playerPool || [];
    const intelligentPool = useMemo(() => playerIntelligence(pool), [pool]);
    const intelligenceByKey = useMemo(() => new Map(intelligentPool.map((p) => [p.player_key, p.intelligence])), [intelligentPool]);
    const squadRows = data.teamSquads || [];
    const bidHistory = data.bidHistory || [];
    const teams = useMemo(() => participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator").map((p) => {
        const squad = squadRows.find((row) => row.participant_id === p.id)?.players || [];
        const composition = summarizeSquad(squad);
        const spent = num(p.purse_spent);
        const remaining = num(p.purse_remaining ?? (num(p.purse_total) - spent));
        const slots = Math.max(0, num(room?.max_squad_size || room?.squad_size) - num(p.players_count));
        return { ...p, squad, composition, strengths: squadIntelligence(squad), spent, remaining, slots, average: squad.length ? spent / squad.length : 0, forecast: purseForecast({ startingPurse: p.purse_total, spent, squadSize: num(room?.max_squad_size || room?.squad_size), purchased: num(p.players_count), minPlayerPrice: num(room?.min_player_price) }) };
    }), [participants, squadRows, room?.max_squad_size, room?.squad_size]);
    const activeTeam = teams.find((t) => t.id === activeTeamId) || teams[0] || null;
    const available = pool.filter((p) => ["available", "nominated"].includes(String(p.status || "").toLowerCase()) && p.player_key !== room?.current_lot_key);
    const scoredAvailable = useMemo(() => available.map((p) => ({ ...p, _score: playerScore(p) })).sort((a, b) => b._score.score - a._score.score), [available]);
    const sold = num(poolStats?.sold ?? room?.sold_count);
    const unsold = num(poolStats?.unsold ?? room?.unsold_count);
    const totalSpent = teams.reduce((s, t) => s + t.spent, 0);
    const totalPurchased = teams.reduce((s, t) => s + num(t.players_count), 0);
    const avgPurchase = totalPurchased ? totalSpent / totalPurchased : 0;
    const highestPurchase = Math.max(0, ...teams.map((t) => num(t.highest_purchase)));
    const topRemaining = [...teams].sort((a, b) => b.remaining - a.remaining)[0];
    const lowRemaining = [...teams].sort((a, b) => a.remaining - b.remaining)[0];
    const roleOptions = ["Batsman", "Bowler", "All-rounder", "Wicketkeeper"];
    const recommendations = activeTeam ? (() => {
        const counts = activeTeam.composition.counts;
        const gaps = { Batsman: Math.max(0, 2 - counts.Batsman), Bowler: Math.max(0, 2 - counts.Bowler), "All-rounder": Math.max(0, 1 - counts["All-rounder"]), Wicketkeeper: Math.max(0, 1 - counts.Wicketkeeper) };
        const affordable = scoredAvailable.filter((p) => num(p.base_price) <= maxAffordable(activeTeam.remaining, activeTeam.slots, num(room?.min_player_price)));
        const bestFor = (role) => affordable.filter((p) => roleOf(p) === role).sort((a, b) => b._score.score - a._score.score)[0];
        const bestOverall = affordable[0];
        const bestBudget = [...affordable].sort((a, b) => (b._score.score / Math.max(1, num(b.base_price))) - (a._score.score / Math.max(1, num(a.base_price))))[0];
        const bestMatchWinner = [...affordable].sort((a, b) => (num(b.player_of_match_awards) * 8 + b._score.score) - (num(a.player_of_match_awards) * 8 + a._score.score))[0];
        const bestAlternative = currentPlayerForRole(affordable, room, bestOverall);
        return { gaps, affordable, bestFor, bestOverall, bestBudget, bestMatchWinner, bestAlternative };
    })() : null;
    const currentPlayer = pool.find((p) => p.player_key === room?.current_lot_key) || {};
    const currentStats = playerScore(currentPlayer);
    const bidIncrement = room?.bid_increment_mode === "fixed" ? num(room?.fixed_bid_increment) : num(room?.base_bid_increment) * Math.min(...(Array.isArray(room?.allowed_bid_multipliers) ? room.allowed_bid_multipliers : [1]));
    const nextMinimum = num(room?.current_high_bid) > 0 ? num(room.current_high_bid) + Math.max(1, bidIncrement) : num(room?.current_lot_base);
    const strategy = activeTeam ? (() => {
        const cap = maxAffordable(activeTeam.remaining, activeTeam.slots, num(room?.min_player_price));
        const roleGap = recommendations?.gaps?.[currentStats.role] > 0;
        const alternatives = scoredAvailable.filter((p) => roleOf(p) === currentStats.role).length;
        const scarcity = alternatives <= 2 ? 1.15 : alternatives <= 5 ? 1.05 : .9;
        const needFactor = roleGap ? 1.12 : .82;
        const quality = currentStats.score / 100;
        const reference = num(room?.current_high_bid) > 0 ? num(room.current_high_bid) : num(currentPlayer.base_price);
        const rawWalkAway = num(currentPlayer.base_price) + quality * Math.max(0, cap - num(currentPlayer.base_price)) * needFactor * scarcity;
        const bidPlan = calculateBidStrategy({ cap: activeTeam.slots > 0 ? cap : 0, nextMinimum, reference, increment: bidIncrement, rawWalkAway });
        return { cap, ...bidPlan, alternatives, roleGap };
    })() : null;
    const bidPatterns = teams.map((t) => {
        const bids = bidHistory.filter((b) => b.bidder_id === t.id || b.participant_id === t.id);
        const valid = bids.filter((b) => !["rejected", "invalid", "cancelled"].includes(String(b.status || "").toLowerCase()));
        return { ...t, bidCount: valid.length, avgBid: valid.length ? valid.reduce((s, b) => s + num(b.bid_amount), 0) / valid.length : 0, premiumBuys: t.squad.filter((p) => num(p.purchase_price) > num(p.base_price)).length };
    });
    const scarcity = roleOptions.map((role) => ({ role, count: available.filter((p) => roleOf(p) === role).length, teamsNeed: teams.filter((t) => {
        const c = t.composition.counts;
        return role === "Batsman" ? c.Batsman < 2 : role === "Bowler" ? c.Bowler < 2 : role === "All-rounder" ? c["All-rounder"] < 1 : c.Wicketkeeper < 1;
    }).length })).sort((a, b) => (a.count - a.teamsNeed) - (b.count - b.teamsNeed));
    const topAssets = scoredAvailable.slice(0, 5);
    const completedCount = teams.filter((t) => t.slots === 0).length;
    const moneyText = (v) => `₹${money(v)}`;

    return (
        <>
            <button type="button" onClick={() => setExpanded(true)} aria-label="Open live auction intelligence" className="fixed bottom-24 right-3 z-40 flex min-h-11 items-center gap-2 rounded-full border border-emerald-400/40 bg-slate-950/95 px-3 py-2 text-[10px] font-bold tracking-[0.08em] text-white shadow-[0_8px_28px_rgba(16,185,129,0.18)] ring-1 ring-white/10 backdrop-blur transition hover:border-emerald-300 sm:bottom-6 sm:right-5">
                <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300"><BrainCircuit className="h-4 w-4"/><span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-400 ring-2 ring-slate-950"/></span>
                <span>LIVE INTELLIGENCE</span><span className="rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[8px] text-emerald-300">LIVE</span>
            </button>
            <AnimatePresence>
            {expanded ? <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="fixed inset-0 z-[70] flex justify-end" onTouchStart={touchStart} onTouchEnd={touchEnd}>
                <button type="button" aria-label="Close intelligence panel" onClick={() => setExpanded(false)} className="absolute inset-0 cursor-default bg-black/60 backdrop-blur-[2px]" />
                <motion.aside initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "tween", duration: 0.24, ease: "easeOut" }} role="dialog" aria-modal="true" aria-label="Live auction intelligence" className="relative z-10 flex h-[100dvh] w-[min(92vw,440px)] max-w-full flex-col border-l border-emerald-400/20 bg-[#080f1d] text-slate-100 shadow-2xl sm:w-[420px]" onClick={(event) => event.stopPropagation()}>
                    <header className="shrink-0 border-b border-white/10 bg-[#0b1526]/95 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
                        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="flex items-center gap-2 text-[11px] font-bold tracking-[0.12em] text-emerald-300"><BrainCircuit className="h-4 w-4"/> LIVE AUCTION INTELLIGENCE <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[8px]"><Radio className="h-2.5 w-2.5"/> LIVE</span></p><p className="mt-1 text-[10px] text-slate-400">Real-time insights powered by live auction activity.</p><p className="mt-1 truncate text-[9px] text-slate-500">{room?.current_lot_name || room?.last_sold_name || (room?.status ? String(room.status).replaceAll("_", " ") : "Auction room")}</p></div><button type="button" onClick={() => setExpanded(false)} aria-label="Close" className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/10"><X className="h-4 w-4"/></button></div>
                        <nav className="mt-3 flex gap-1 overflow-x-auto pb-0.5" aria-label="Intelligence sections">{["OVERVIEW", "TEAMS", "PICKS", "RECOMMENDATIONS"].map((tab) => <button key={tab} type="button" onClick={() => jumpTo(tab)} className={`shrink-0 rounded-md px-2.5 py-1.5 text-[9px] font-bold tracking-wide transition ${activeTab === tab ? "bg-emerald-400/15 text-emerald-300" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}>{tab}</button>)}</nav>
                    </header>
                    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-3 pb-[max(16px,env(safe-area-inset-bottom))]" onScroll={(event) => { const y = event.currentTarget.scrollTop; const ids = ["intelligence-recommendations", "intelligence-picks", "intelligence-teams", "intelligence-overview"]; const visible = ids.find((id) => { const el = document.getElementById(id); return el && el.offsetTop - event.currentTarget.offsetTop <= y + 100; }); if (visible) setActiveTab(({ "intelligence-overview": "OVERVIEW", "intelligence-teams": "TEAMS", "intelligence-picks": "PICKS", "intelligence-recommendations": "RECOMMENDATIONS" })[visible]); }}>
                <div id="intelligence-overview" className="scroll-mt-2">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border/50 bg-border/50 sm:grid-cols-4 lg:grid-cols-6">
                    {[["Teams", teams.length, Users], ["Pool left", poolStats?.available ?? available.length, Activity], ["Sold", sold, Trophy], ["Unsold", unsold, ArrowDownRight], ["Avg. purchase", money(avgPurchase), Coins], ["Highest buy", money(highestPurchase), ArrowUpRight]].map(([label, value, Icon]) => <div key={label} className="bg-card p-3"><p className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-muted-foreground"><Icon className="h-3 w-3"/>{label}</p><p className="num mt-1 text-base font-bold">{value}</p></div>)}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-border/60 bg-background/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted-foreground">Total expenditure</p><p className="num mt-1 text-lg font-bold">{moneyText(totalSpent)}</p><p className="mt-1 text-[10px] text-muted-foreground">{sold} sold · {avgPurchase ? moneyText(avgPurchase) : "—"} average purchase</p></div>
                    <div className="rounded-lg border border-border/60 bg-background/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted-foreground">Purse leaders</p><p className="mt-1 text-[11px]">Most remaining: <strong>{topRemaining?.team_name || "—"}</strong> ({moneyText(topRemaining?.remaining || 0)})</p><p className="mt-1 text-[11px]">Least remaining: <strong>{lowRemaining?.team_name || "—"}</strong> ({moneyText(lowRemaining?.remaining || 0)})</p><p className="mt-1 text-[10px] text-muted-foreground">Squads complete: {completedCount}/{teams.length}</p></div>
                </div>

                </div>
                <details id="intelligence-picks" open className="scroll-mt-2 rounded-lg border border-primary/30 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><BrainCircuit className="mr-1 inline h-3.5 w-3.5 text-primary"/> Statistical intelligence (no player-role dependency)</summary><div className="space-y-3 p-3"><p className="text-[10px] text-muted-foreground">Percentile-normalized scores are calculated from the current auction's player-stat snapshots. A missing metric is excluded rather than treated as zero. These are analytical comparisons, not actual playing-position labels.</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{[["Batting strength","batting"],["Bowling strength","bowling"],["Consistency","consistency"],["Power hitting","power"],["Bowling impact","impact"],["Bowling economy","economy"],["Leadership","leadership"]].map(([label,key])=><div key={key} className="rounded-lg border border-border/60 bg-card p-2"><p className="text-[9px] uppercase text-muted-foreground">{label}</p><p className="num text-lg font-bold">{activeTeam?.strengths?.[key] ?? 0}/100</p></div>)}</div><div className="grid gap-2 md:grid-cols-2"><div><p className="mb-1 text-[10px] font-semibold">Player statistical profiles</p><div className="max-h-48 space-y-1 overflow-auto">{intelligentPool.filter(p=>["available","nominated"].includes(String(p.status||"").toLowerCase())).slice(0,30).map(p=><div key={p._key} className="flex justify-between gap-2 border-b border-border/40 py-1 text-[10px]"><span className="truncate">{p.full_name || p.player_name || p._key}</span><span className="shrink-0 text-primary">{p.intelligence.profile.join(" · ")}</span></div>)}</div></div><div><p className="mb-1 text-[10px] font-semibold">Player scarcity</p>{scarcityReport(available, teams.map(t=>({strengths:t.strengths}))).map(x=><div key={x.profile} className="flex items-center justify-between gap-2 border-b border-border/40 py-1 text-[10px]"><span>{x.profile}</span><span className="shrink-0">{x.available} available · {x.teamsRequiring} teams · <b>{x.level}</b></span></div>)}</div></div>{activeTeam && <div><p className="mb-1 text-[10px] font-semibold">Purse survival – {activeTeam.team_name}</p><p className="text-[10px] text-muted-foreground">Reserve {moneyText(activeTeam.forecast.reserve)} · Strategic budget {moneyText(activeTeam.forecast.strategic)} · Next bid ceiling {moneyText(activeTeam.forecast.maxNext)} · {activeTeam.forecast.health}</p></div>}{room?.current_lot_key && <div><p className="mb-1 text-[10px] font-semibold">Statistical alternatives to current player</p><div className="grid gap-1 sm:grid-cols-3">{alternativesFor(currentPlayer, available, 3).map(p=><div key={p._key} className="rounded border border-border/50 p-2 text-[10px]"><b>{p.full_name || p.player_name}</b><p>{p.similarity}% similarity · base {moneyText(p.base_price)}</p><p>Bat {Math.round(p.intelligence.batting||0)} · Bowl {Math.round(p.intelligence.bowling||0)}</p></div>)}</div></div>}</div></details>

                <details id="intelligence-teams" open className="scroll-mt-2 rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Users className="mr-1 inline h-3.5 w-3.5 text-primary"/> Team comparison & squad composition</summary><div className="overflow-hidden"><table className="w-full table-fixed text-left text-[9px]"><thead className="bg-secondary/40 text-muted-foreground"><tr>{["Team", "Spent", "Purse left", "Squad", "Batting", "Bowling", "Consistency", "Power", "Impact"].map((x) => <th key={x} className="px-2 py-2 font-medium">{x}</th>)}</tr></thead><tbody>{teams.map((t) => <tr key={t.id} className="border-t border-border/40"><td className="px-2 py-2"><button className="font-semibold text-primary" onClick={() => setActiveTeamId(t.id)}>{t.team_name}</button><div className="text-[9px] text-muted-foreground">{t.display_name || "Participant"}</div></td><td className="num px-2">{moneyText(t.spent)}</td><td className="num px-2">{moneyText(t.remaining)}</td><td className="num px-2">{t.players_count}/{room?.max_squad_size || room?.squad_size}</td><td className="px-2">{t.strengths.batting}</td><td className="px-2">{t.strengths.bowling}</td><td className="px-2">{t.strengths.consistency}</td><td className="px-2">{t.strengths.power}</td><td className="px-2">{t.strengths.impact}</td></tr>)}</tbody></table></div></details>

                <details open className="rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Sparkles className="mr-1 inline h-3.5 w-3.5 text-primary"/> Suggested player picks – team-specific</summary><div className="p-3"><label className="text-[10px] text-muted-foreground">Analyse team</label><select value={activeTeam?.id || ""} onChange={(e) => setActiveTeamId(e.target.value)} className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-[11px]">{teams.map((t) => <option key={t.id} value={t.id}>{t.team_name}</option>)}</select>{activeTeam && recommendations ? <><p className="mt-2 text-[10px] text-muted-foreground">Budget ceiling per next purchase while preserving minimum-price reserves: {moneyText(maxAffordable(activeTeam.remaining, activeTeam.slots, num(room?.min_player_price)))} · {activeTeam.slots} slots remaining.</p><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{roleOptions.map((role) => <RecommendationCard key={role} title={`Best ${role}`} player={recommendations.bestFor(role)} reason={recommendations.gaps[role] > 0 ? `Team currently has ${activeTeam.composition.counts[role]} ${role.toLowerCase()} players and still has a role gap.` : `Available depth option; this role is currently less urgent for the squad.`}/>)}</div><div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><RecommendationCard title="Best overall fit" player={recommendations.bestOverall} reason="Highest role-adjusted statistical score among players affordable within this team's squad and purse constraints."/><RecommendationCard title="Best budget value" player={recommendations.bestBudget} reason="Highest role-adjusted score relative to base price among affordable available players."/><RecommendationCard title="Match-impact pick" player={recommendations.bestMatchWinner} reason="Combines the role-adjusted score with recorded player-of-the-match awards where those records exist."/><RecommendationCard title="Best role alternative" player={recommendations.bestAlternative} reason="An available alternative in the leading recommended player's role, useful when a target becomes too expensive."/></div></> : <p className="mt-2 text-[11px] text-muted-foreground">No bidder team data available.</p>}</div></details>

                <details id="intelligence-recommendations" className="scroll-mt-2 rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Trophy className="mr-1 inline h-3.5 w-3.5 text-primary"/> Best assets to buy</summary><div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">{topAssets.map((p) => <RecommendationCard key={p.id} title={`Value asset · ${p._score.role}`} player={p} reason={`Role-adjusted value ${p._score.score}/100. Base price ${moneyText(p.base_price)}; compare with your remaining squad budget and role needs.`}/>)}</div><p className="px-3 pb-3 text-[9.5px] text-muted-foreground">Scores are estimates derived from available auction snapshot statistics; they are not guaranteed future performance.</p></details>

                <details className="rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><WandSparkles className="mr-1 inline h-3.5 w-3.5 text-primary"/> Best squad combination</summary><div className="p-3"><div className="grid gap-2 sm:grid-cols-3">{["Balanced", "Batting-focused", "Bowling-focused"].map((mode) => { const scenario = buildSquadScenario(mode, activeTeam, scoredAvailable, room); return <div key={mode} className="rounded-lg border border-border/60 bg-background/40 p-3"><p className="text-[11px] font-semibold">{mode} squad</p><p className="mt-1 text-[10px] text-muted-foreground">{scenario.valid ? "Within current purse and squad capacity" : "No complete affordable combination found from the available pool"}</p><ul className="mt-2 space-y-1">{scenario.candidates.map((p) => <li key={p.id} className="text-[10px]">{p.full_name} <span className="text-muted-foreground">· {roleOf(p)} · {moneyText(p.base_price)}</span></li>)}</ul><p className="mt-2 border-t border-border/40 pt-2 text-[10px]">Indicative total: <strong>{moneyText(scenario.cost)}</strong></p></div>; })}</div></div></details>

                <details className="rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Shield className="mr-1 inline h-3.5 w-3.5 text-primary"/> Competitor analysis & buying behaviour</summary><div className="grid gap-2 p-3 sm:grid-cols-2">{bidPatterns.map((t) => <div key={t.id} className="rounded-lg border border-border/50 p-3"><div className="flex justify-between gap-2"><strong className="text-[11px]">{t.team_name}</strong><span className="text-[10px] text-muted-foreground">{t.bidCount} recorded bids</span></div><p className="mt-1 text-[10px] text-muted-foreground">Spent {moneyText(t.spent)} · remaining {moneyText(t.remaining)} · {t.slots} slots</p><p className="mt-1 text-[10px]">Squad: {Object.entries(t.composition.counts).filter(([k, v]) => k !== "Other" && v).map(([k, v]) => `${v} ${k}`).join(", ") || "No purchases"}</p><p className="mt-1 text-[10px] text-muted-foreground">Average recorded bid {moneyText(t.avgBid)} · {t.premiumBuys} purchases above base price.</p><p className="mt-1 text-[10px]">{t.slots === 0 ? "Squad complete; no further player slots." : t.remaining > (num(room?.purse_limit) * .45) ? "Higher remaining purchasing power than most teams." : "Limited remaining budget; future purchases need careful allocation."}</p></div>)}</div><p className="px-3 pb-3 text-[9.5px] text-muted-foreground">Buying-behaviour notes describe recorded bids and purchases only; they do not claim to know another team's intentions.</p></details>

                <details open className="rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Target className="mr-1 inline h-3.5 w-3.5 text-primary"/> Strategic bid assistant</summary><div className="p-3">{activeTeam && strategy && room?.current_lot_key ? <><p className="text-[11px] font-semibold">{currentPlayer.full_name || room.current_lot_name} · {currentStats.role} · score {currentStats.score}/100</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Next minimum", moneyText(nextMinimum)], ["Your purse", moneyText(activeTeam.remaining)], ["Maximum affordable", moneyText(strategy.cap)], ["Role alternatives", strategy.alternatives]].map(([label, value]) => <div key={label} className="rounded-md border border-border/50 p-2"><p className="text-[9px] text-muted-foreground">{label}</p><p className="num mt-1 text-[12px] font-semibold">{value}</p></div>)}</div><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Conservative", strategy.conservative], ["Balanced", strategy.balanced], ["Aggressive", strategy.aggressive], ["Walk-away", strategy.walkAway]].map(([label, value]) => <div key={label} className="rounded-md border border-border/50 bg-secondary/20 p-2"><p className="text-[9px] text-muted-foreground">{label}</p><p className="num mt-1 text-[13px] font-bold">{moneyText(value)}</p></div>)}</div>{!strategy.canBid ? <p className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-[10px] text-destructive">Your remaining purse or squad capacity does not support the next valid bid.</p> : num(room.current_high_bid) >= strategy.walkAway ? <p className="mt-2 rounded-md border border-accent/40 bg-accent/10 p-2 text-[10px] text-accent">This player is approaching or above your estimated walk-away price. Consider preserving purse for alternatives.</p> : <p className="mt-2 text-[10px] text-muted-foreground">Estimate considers role need, available same-role alternatives, role-adjusted statistics and minimum-price reserve. Suggested amounts follow the configured increment and never place a bid.</p>}</> : <p className="text-[11px] text-muted-foreground">Select a team and nominate a player to calculate a bid strategy.</p>}</div></details>

                <details className="rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Gauge className="mr-1 inline h-3.5 w-3.5 text-primary"/> Player scarcity & nomination strategy</summary><div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">{scarcity.map((item) => <div key={item.role} className="rounded-lg border border-border/50 p-3"><p className="text-[11px] font-semibold">{item.role}</p><p className="num mt-1 text-lg font-bold">{item.count}</p><p className="text-[9.5px] text-muted-foreground">available · {item.teamsNeed} teams still below target</p><p className="mt-1 text-[10px]">{item.count <= item.teamsNeed ? "Scarce – likely role competition." : item.count <= item.teamsNeed + 2 ? "Limited depth – compare alternatives." : "More options currently available."}</p></div>)}</div></details>

                <details className="rounded-lg border border-border/60 bg-background/30"><summary className="cursor-pointer px-3 py-2 text-[11px] font-semibold"><Activity className="mr-1 inline h-3.5 w-3.5 text-primary"/> Live activity signals</summary><div className="space-y-2 p-3">{events.slice(0, 6).map((event) => <div key={event.id} className="border-l-2 border-primary/40 pl-2"><p className="text-[10.5px]">{event.message}</p><p className="text-[9px] text-muted-foreground">{event.actor_name || "Auction system"}</p></div>)}{!events.length ? <p className="text-[10px] text-muted-foreground">No recent auction events.</p> : null}</div></details>
                    </div>
                </motion.aside>
            </motion.div> : null}
            </AnimatePresence>
        </>
    );
}
