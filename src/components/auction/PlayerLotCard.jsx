import { Gavel } from "lucide-react";
import { TierBadge, RoleTag } from "@/components/common/Badges";
import { cn } from "@/lib/utils";

export function recordLabel(player) {
    return player ? "Host-managed player statistics" : "";
}
const fmt = (v, digits) => (v == null || v === "" ? "—" : digits ? Number(v).toFixed(digits) : v);

export function PlayerLotCard({ player, compact = false, children }) {
    if (!player) return <div className="grid h-full min-h-[300px] place-items-center rounded-xl border border-dashed border-border/70 bg-card/30 p-6 text-center"><div><Gavel className="mx-auto h-6 w-6 text-muted-foreground/50"/><p className="mt-3 font-heading text-sm font-semibold">No player on the block</p><p className="mt-1 text-[12px] text-muted-foreground">The host nominates the next lot.</p></div></div>;
    const avg = player.batting_avg ?? player.batting_average;
    const sr = player.batting_sr ?? player.strike_rate;
    const economy = player.economy ?? player.economy_rate;
    const bowlAvg = player.bowling_avg ?? player.bowling_average;
    const bowlSr = player.bowling_sr ?? player.bowling_strike_rate;
    const stats = [["RUNS", player.runs], ["BATTING AVG", fmt(avg, 1)], ["BATTING SR", fmt(sr, 1)], ["WICKETS", player.wickets]];
    const detailStats = [["HIGHEST", player.highest ?? player.highest_score], ["30s", player.thirties], ["50s", player.fifties], ["4s", player.fours], ["6s", player.sixes], ["DUCKS", player.ducks], ["BOWL BEST", player.bowling_best], ["3 WKT", player.three_wickets], ["5 WKT", player.five_wickets], ["ECONOMY", fmt(economy, 2)], ["BOWL SR", fmt(bowlSr, 1)], ["BOWL AVG", fmt(bowlAvg, 1)]];
    return <div className={cn("overflow-hidden rounded-xl border border-border/80 bg-gradient-to-b from-secondary/40 to-card", compact && "text-sm")}>
        <div className="flex items-start gap-4 p-4"><div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-secondary/80 font-display text-xl font-semibold ring-1 ring-border">{(player.full_name || "?").split(" ").map((p) => p[0]).slice(0, 2).join("")}</div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-lg font-semibold leading-tight tracking-tight">{player.full_name}</h3><TierBadge tier={player.price_tier} score={Math.round(player.performance_score || 0)}/></div><p className="mt-0.5 text-[12px] text-muted-foreground">{player.nationality || "Nationality not supplied"} · Statistical profile, not a declared playing role</p><div className="mt-1.5 flex flex-wrap items-center gap-1.5">{player.batting_style ? <RoleTag role={player.batting_style}/> : null}{player.bowling_style ? <RoleTag role={player.bowling_style}/> : null}{player.data_quality && player.data_quality !== "complete" ? <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-accent">{player.data_quality} data</span> : null}</div></div></div>
        <div className="border-y border-border/60 bg-background/30 px-4 py-2"><p className="text-[10px] uppercase tracking-[0.16em] text-primary/90">{recordLabel(player)} · {player.tournament || player.tournament_name || "Career snapshot"}</p></div>
        <div className="grid grid-cols-2 gap-2 bg-background/20 p-3 sm:grid-cols-4">{stats.map(([k, v]) => <div key={k} className="rounded-lg border border-primary/20 bg-primary/[0.07] px-2 py-2.5"><p className="text-[9px] font-semibold uppercase tracking-wider text-primary/80">{k}</p><p className="num mt-1 text-lg font-bold tracking-tight">{v ?? "—"}</p></div>)}</div>
        <div className="grid grid-cols-3 gap-px bg-border/40 sm:grid-cols-4">{detailStats.map(([k, v]) => <div key={k} className="bg-card px-2.5 py-2"><p className="text-[9px] uppercase tracking-wider text-muted-foreground">{k}</p><p className="num text-[13px] font-semibold">{v ?? "—"}</p></div>)}</div>
        <div className="grid grid-cols-3 gap-2 border-t border-border/60 px-4 py-2.5 text-[10px] uppercase tracking-wider text-muted-foreground"><span>Bat {Math.round(player.batting_score || 0)}</span><span>Bowl {Math.round(player.bowling_score || 0)}</span><span>Overall {Math.round(player.performance_score || 0)}</span></div>
        {children}
    </div>;
}
