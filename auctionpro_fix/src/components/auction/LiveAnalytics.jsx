import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Activity, BrainCircuit, Coins, Radio, Sparkles, X } from "lucide-react";
import { calculateAuctionIntelligence } from "@/lib/auction-intelligence-engine";

const money = (value) => `₹${Math.round(Number(value || 0)).toLocaleString("en-IN")}`;
const pct = (value) => value == null ? "—" : `${Number(value).toFixed(1)}%`;
const roleLabel = (player) => player?.playing_role || player?.role || player?.player_role || "Role not recorded";

function Metric({ label, value, accent = false }) {
  return <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.035] p-2.5"><p className="truncate text-[9px] uppercase tracking-wider text-slate-500">{label}</p><p className={`mt-1 truncate text-[14px] font-bold tabular-nums ${accent ? "text-emerald-300" : "text-slate-100"}`}>{value}</p></div>;
}
function InsightCard({ item }) {
  const critical = item.priority === "high";
  return <article className={`rounded-lg border p-3 ${critical ? "border-amber-400/25 bg-amber-300/[0.045]" : "border-white/10 bg-white/[0.025]"}`}><div className="flex items-center gap-2"><span className={`h-1.5 w-1.5 rounded-full ${critical ? "bg-amber-300" : "bg-emerald-300"}`} /><p className="text-[10px] font-bold uppercase tracking-wider text-slate-300">{item.title}</p><span className="ml-auto text-[8px] uppercase text-slate-500">{critical ? "Priority" : "Signal"}</span></div><p className="mt-1.5 text-[11px] leading-relaxed text-slate-200">{item.text}</p></article>;
}
function PlayerCard({ pick, index, showReasons = true }) {
  const player = pick.player || pick;
  const score = pick.score ?? player.quality ?? player.value;
  return <article className="rounded-lg border border-white/10 bg-white/[0.025] p-3"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-[9px] uppercase tracking-wider text-slate-500">{index != null ? `#${index + 1} · ` : ""}{roleLabel(player)}</p><p className="mt-0.5 truncate text-[12px] font-semibold text-slate-100">{player.full_name || player.player_name || "Unnamed player"}</p><p className="mt-0.5 text-[10px] text-slate-400">Base {money(player.base_price)}</p></div>{score != null ? <span className="shrink-0 rounded-md bg-emerald-400/10 px-2 py-1 text-[10px] font-bold text-emerald-300">{Math.round(score)}/100</span> : <span className="text-[9px] text-slate-500">Stats limited</span>}</div>{showReasons && pick.reasons?.length ? <p className="mt-2 text-[10px] leading-relaxed text-slate-400">{pick.reasons.join(" ")}</p> : null}{player.value != null && <p className="mt-1 text-[9px] text-amber-300">Value score {Math.round(player.value)}/100</p>}</article>;
}

export function LiveAnalytics({ room, participants = [], poolStats, events = [], analyticsData }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("OVERVIEW");
  const [teamId, setTeamId] = useState("");
  const touchX = useRef(null);
  const data = analyticsData || {};
  const intelligence = useMemo(() => calculateAuctionIntelligence({ room, participants, playerPool: data.playerPool || [], teamSquads: data.teamSquads || [], bidHistory: data.bidHistory || [] }), [room, participants, data]);
  const activeTeamId = teamId || intelligence.teams[0]?.id || "";
  const activeRecommendations = intelligence.teamRecommendations.find(row => row.team.id === activeTeamId);
  const activeTeam = intelligence.teams.find(team => team.id === activeTeamId);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = event => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", onKey); };
  }, [open]);
  useEffect(() => {
    const onStart = event => { touchX.current = event.touches?.[0]?.clientX ?? null; };
    const onEnd = event => {
      const start = touchX.current, end = event.changedTouches?.[0]?.clientX ?? start;
      if (!open && start != null && start >= window.innerWidth - 24 && start - end > 65) setOpen(true);
      touchX.current = null;
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    return () => { window.removeEventListener("touchstart", onStart); window.removeEventListener("touchend", onEnd); };
  }, [open]);

  const startSwipe = event => { touchX.current = event.touches?.[0]?.clientX ?? null; };
  const endSwipe = event => {
    const start = touchX.current, end = event.changedTouches?.[0]?.clientX ?? start;
    if (start != null && end - start > 70) setOpen(false);
    touchX.current = null;
  };
  const tabs = ["OVERVIEW", "TEAM PICKS", "PLAYER VALUE", "BID ADVISOR"];
  const summary = intelligence.summary;
  const availableCount = intelligence.availablePlayers.length;
  const soldCount = poolStats?.sold ?? summary.soldCount;
  const latestEvents = events.slice(0, 4);

  return <>
    <button type="button" onClick={() => setOpen(true)} aria-label="Open live AI intelligence" className="fixed bottom-24 right-3 z-40 flex min-h-11 items-center gap-2 rounded-full border border-emerald-300/35 bg-[#07111f]/95 px-3 py-2 text-[10px] font-bold tracking-wide text-white shadow-[0_8px_28px_rgba(16,185,129,.16)] backdrop-blur transition hover:border-emerald-200 sm:bottom-6 sm:right-5"><span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300"><BrainCircuit className="h-4 w-4"/><i className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-400 ring-2 ring-[#07111f]"/></span><span>LIVE AI</span><span className="rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[8px] text-emerald-300">LIVE</span></button>
    <AnimatePresence>
      {open && <motion.div className="fixed inset-0 z-[70] flex justify-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .16 }}>
        <button type="button" aria-label="Close intelligence drawer" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/65 backdrop-blur-[2px]" />
        <motion.aside role="dialog" aria-modal="true" aria-label="Live auction intelligence" initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "tween", duration: .23, ease: "easeOut" }} onTouchStart={startSwipe} onTouchEnd={endSwipe} className="relative z-10 flex h-[100dvh] w-[min(92vw,440px)] max-w-full flex-col border-l border-emerald-300/20 bg-[#07111f] text-slate-100 shadow-2xl sm:w-[420px]">
          <header className="shrink-0 border-b border-white/10 bg-[#0b1728] px-3.5 pb-3 pt-[max(12px,env(safe-area-inset-top))]"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="flex items-center gap-2 text-[10px] font-bold tracking-[.11em] text-emerald-300"><BrainCircuit className="h-4 w-4"/> LIVE AUCTION INTELLIGENCE <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[8px]"><Radio className="h-2.5 w-2.5"/> LIVE</span></p><p className="mt-1 text-[10px] text-slate-400">Real-time insights powered by live auction activity.</p><p className="mt-1 truncate text-[9px] text-slate-500">{room?.current_lot_name || room?.last_sold_name || room?.status || "Auction room"}</p></div><button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/5"><X className="h-4 w-4"/></button></div><nav className="mt-3 flex gap-1 overflow-x-auto" aria-label="Intelligence navigation">{tabs.map(name => <button key={name} type="button" onClick={() => setTab(name)} className={`shrink-0 rounded-md px-2.5 py-2 text-[9px] font-bold tracking-wide ${tab === name ? "bg-emerald-400/15 text-emerald-300" : "text-slate-500 hover:bg-white/5 hover:text-slate-200"}`}>{name}</button>)}</nav></header>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3.5 py-3 pb-[max(16px,env(safe-area-inset-bottom))]">
            {tab === "OVERVIEW" && <>
              <div className="grid grid-cols-2 gap-2"><Metric label="Teams" value={summary.teamCount}/><Metric label="Players sold" value={soldCount}/><Metric label="Total spent" value={money(summary.totalSpent)} accent/><Metric label="Available players" value={availableCount}/><Metric label="Total purchases" value={summary.totalPurchased}/><Metric label="Purse used" value={pct(summary.utilisation)}/></div>
              <section><div className="mb-2 flex items-center gap-2"><Sparkles className="h-3.5 w-3.5 text-emerald-300"/><h3 className="text-[10px] font-bold tracking-wider text-slate-300">TOP LIVE INSIGHTS</h3></div>{intelligence.insights.length ? <div className="space-y-2">{intelligence.insights.map((item, index) => <InsightCard key={`${item.title}-${index}`} item={item}/>)}</div> : <p className="rounded-lg border border-white/10 p-3 text-[10px] text-slate-500">Insufficient confirmed auction data to generate live insights.</p>}</section>
              <section><h3 className="mb-2 flex items-center gap-2 text-[10px] font-bold tracking-wider text-slate-300"><Coins className="h-3.5 w-3.5 text-amber-300"/> PURSE LEADERS</h3>{intelligence.teams.length ? <div className="space-y-2">{[...intelligence.teams].sort((a,b) => b.remaining-a.remaining).slice(0,3).map(team => <div key={team.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2"><div className="min-w-0"><p className="truncate text-[11px] font-semibold">{team.team_name}</p><p className="text-[9px] text-slate-500">{team.squad.length} bought · {team.slots} slots left · {pct(team.utilisation)} used</p></div><b className="shrink-0 text-[11px] text-emerald-300">{money(team.remaining)}</b></div>)}</div> : <p className="text-[10px] text-slate-500">No participating teams available.</p>}</section>
              <section><h3 className="mb-2 flex items-center gap-2 text-[10px] font-bold tracking-wider text-slate-300"><Activity className="h-3.5 w-3.5"/> RECENT AUCTION ACTIVITY</h3>{latestEvents.length ? latestEvents.map(event => <div key={event.id} className="border-l border-emerald-400/40 py-1 pl-2"><p className="text-[10px] text-slate-300">{event.message}</p><p className="text-[9px] text-slate-500">{event.actor_name || "Auction system"}</p></div>) : <p className="text-[10px] text-slate-500">No recent activity records.</p>}</section>
            </>}
            {tab === "TEAM PICKS" && <>
              <label className="block text-[9px] font-semibold uppercase tracking-wider text-slate-500">Analyse team</label><select value={activeTeamId} onChange={event => setTeamId(event.target.value)} className="w-full rounded-lg border border-white/10 bg-[#101e30] px-3 py-2 text-[11px] text-white">{intelligence.teams.map(team => <option key={team.id} value={team.id}>{team.team_name}</option>)}</select>
              {activeTeam ? <><div className="grid grid-cols-2 gap-2"><Metric label="Remaining purse" value={money(activeTeam.remaining)} accent/><Metric label="Spent" value={money(activeTeam.spent)}/><Metric label="Slots left" value={activeTeam.slots}/><Metric label="Budget / slot" value={money(activeTeam.budgetPerSlot)}/></div><div className="rounded-lg border border-white/10 p-3"><p className="text-[10px] font-bold text-slate-300">CURRENT SQUAD COMPOSITION</p><div className="mt-2 grid grid-cols-2 gap-2">{Object.entries(activeTeam.counts).filter(([role]) => role !== "Other").map(([role,count]) => <p key={role} className="text-[10px] text-slate-400">{role}: <b className="text-slate-100">{count}</b></p>)}</div><p className="mt-2 text-[9px] text-slate-500">Overseas: {activeTeam.overseasCount}{activeTeam.overseasKnown < activeTeam.squad.length ? ` · nationality recorded for ${activeTeam.overseasKnown}/${activeTeam.squad.length}` : ""}</p></div><h3 className="text-[10px] font-bold tracking-wider text-slate-300">TOP AFFORDABLE TEAM-SPECIFIC PICKS</h3>{activeRecommendations?.picks.length ? <div className="space-y-2">{activeRecommendations.picks.map((pick,index) => <PlayerCard key={pick.player._key} pick={pick} index={index}/>)}</div> : <p className="rounded-lg border border-white/10 p-3 text-[10px] text-slate-500">No eligible player can currently be recommended from the confirmed available pool and purse reserve.</p>}<div className="mt-3 rounded-lg border border-emerald-300/15 bg-emerald-300/[.035] p-3"><p className="text-[10px] font-bold tracking-wider text-emerald-300">AFFORDABLE SQUAD COMPLETION COMBINATION</p>{activeRecommendations?.completionPlan?.length ? <><div className="mt-2 space-y-1.5">{activeRecommendations.completionPlan.map((pick,index) => <div key={`plan-${pick.player._key}`} className="flex items-center justify-between gap-2 text-[10px]"><span className="min-w-0 truncate text-slate-200">{index+1}. {pick.player.full_name || pick.player.player_name} · {roleLabel(pick.player)}</span><b className="shrink-0 text-slate-300">{money(pick.player.base_price)}</b></div>)}</div><p className="mt-2 border-t border-white/10 pt-2 text-[9px] text-slate-400">Indicative plan cost {money(activeRecommendations.estimatedPlanCost)}. It is a shortlist, not a guaranteed optimal XI.</p></> : <p className="mt-2 text-[9px] text-slate-500">No affordable completion combination can be formed from the current player pool and purse reserve.</p>}</div></> : <p className="text-[10px] text-slate-500">No team data is available.</p>}
              <h3 className="text-[10px] font-bold tracking-wider text-slate-300">OBSERVED BUYING BEHAVIOUR</h3>{intelligence.bidsByTeam.map(row => <div key={row.team.id} className="rounded-lg border border-white/10 p-2.5"><div className="flex justify-between gap-2"><b className="text-[10px]">{row.team.team_name}</b><span className="text-[9px] text-slate-500">{row.bidCount} accepted/recorded bids</span></div><p className="mt-1 text-[9px] text-slate-400">Average bid {money(row.averageBid)} · Highest bid {money(row.highestBid)} · Spent {money(row.team.spent)}</p></div>)}
            </>}
            {tab === "PLAYER VALUE" && <><p className="text-[10px] leading-relaxed text-slate-500">Rankings use recorded player statistics where available. Market comparisons appear only when sold players of the same recorded role provide comparable prices.</p><h3 className="text-[10px] font-bold tracking-wider text-slate-300">BEST OVERALL AVAILABLE ASSETS</h3>{intelligence.bestOverall.length ? intelligence.bestOverall.map((player,index) => <PlayerCard key={player._key} player={player} index={index} showReasons={false}/>) : <p className="text-[10px] text-slate-500">No available players have sufficient statistics for an overall quality ranking.</p>}<h3 className="pt-1 text-[10px] font-bold tracking-wider text-amber-300">VALUE-FOR-MONEY OPPORTUNITIES</h3>{intelligence.bestValue.length ? intelligence.bestValue.map((player,index) => <PlayerCard key={`value-${player._key}`} player={player} index={index} showReasons={false}/>) : <p className="text-[10px] text-slate-500">Insufficient statistics or comparable purchase data to calculate player value.</p>}<h3 className="pt-1 text-[10px] font-bold tracking-wider text-slate-300">ROLE SUPPLY VS TEAM NEED</h3>{intelligence.roleSupply.map(row => <div key={row.role} className="flex items-center justify-between border-b border-white/5 py-2 text-[10px]"><span>{row.role}</span><span className="text-slate-400">{row.available} available · {row.teamsNeeding} relative gaps</span></div>)}</>}
            {tab === "BID ADVISOR" && <><div className="rounded-lg border border-white/10 bg-white/[.025] p-3"><p className="text-[10px] font-bold text-slate-300">CURRENT PLAYER</p><p className="mt-1 text-[12px] font-semibold">{summary.currentPlayer?.full_name || summary.currentPlayer?.player_name || "No active player"}</p><p className="mt-1 text-[10px] text-slate-500">{summary.currentPlayer ? `${roleLabel(summary.currentPlayer)} · Current bid ${money(summary.currentBid)}` : "Bid guidance appears when a player is active."}</p></div>{intelligence.bidAdvice.length ? intelligence.bidAdvice.map(row => <article key={row.team.id} className="rounded-lg border border-white/10 p-3"><div className="flex items-center justify-between gap-2"><b className="text-[11px]">{row.team.team_name}</b><span className={`rounded px-2 py-1 text-[8px] font-bold ${row.recommendation === "STRONG TARGET" ? "bg-emerald-400/10 text-emerald-300" : row.recommendation === "AVOID OVERPAYING" ? "bg-rose-400/10 text-rose-300" : "bg-amber-300/10 text-amber-200"}`}>{row.recommendation}</span></div><div className="mt-2 grid grid-cols-2 gap-2"><Metric label="Advisory max" value={money(row.advisoryMax)} accent/><Metric label="Hard affordable cap" value={money(row.hardCap)}/></div><p className="mt-2 text-[9px] text-slate-500">Role need {row.need}/100 · Similar-role alternatives {row.alternatives}. Advisory only; actual bid validation remains unchanged.</p></article>) : <p className="text-[10px] text-slate-500">No participating teams are available for bid analysis.</p>}</>}
          </div>
          <footer className="shrink-0 border-t border-white/10 bg-[#0b1728] px-3.5 py-2 text-[8px] text-slate-500">Insights derive from the latest auction snapshot. Missing source fields are not invented.</footer>
        </motion.aside>
      </motion.div>}
    </AnimatePresence>
  </>;
}
