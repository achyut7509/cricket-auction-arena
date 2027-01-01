import { useEffect, useMemo, useRef, useState } from "react";
import { BrainCircuit, RefreshCw, Sparkles, X } from "lucide-react";
import { calculateBidStrategy, calculateMaximumAffordableBid } from "@/lib/auction-calculations";
import { getNextMinimumBid, getRoomBidIncrement } from "@/lib/bid-rules";
import { playerIntelligence, purseForecast, squadIntelligence } from "@/lib/player-intelligence";
import { cn } from "@/lib/utils";

const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const money = (value) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(number(value))}`;
const roleOf = (player) => {
    const role = String(player?.playing_role || player?.role || player?.player_role || "").toLowerCase();
    if (/keep|wicket/.test(role)) return "Wicketkeeper";
    if (/all.?round/.test(role)) return "All-rounder";
    if (/bowl/.test(role)) return "Bowler";
    if (/bat|opener|middle/.test(role)) return "Batter";
    return "";
};
const teamPlayers = (teamId, rows) => rows.find((row) => row.participant_id === teamId)?.players || [];
const playerName = (player) => player?.full_name || player?.player_name || "Player";

function Details({ title, children, defaultOpen = false }) {
    return (
        <details open={defaultOpen} className="rounded-lg border border-border/70 bg-background/45">
            <summary className="cursor-pointer px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-foreground/90">{title}</summary>
            <div className="space-y-2 border-t border-border/50 p-3">{children}</div>
        </details>
    );
}

function Metric({ label, value }) {
    return (
        <div className="rounded-md border border-border/60 bg-card/60 px-2 py-1.5">
            <p className="text-[8px] uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className="num mt-0.5 truncate text-[11px] font-semibold">{value}</p>
        </div>
    );
}

export function LiveAuctionAssistant({ room, participants = [], analyticsData, poolStats, me, maxBid, availablePoolCount, onRefresh }) {
    const [open, setOpen] = useState(false);
    const [pinned, setPinned] = useState(false);
    const [pulse, setPulse] = useState(false);
    const version = `${room?.event_sequence || 0}:${room?.auction_version || 0}:${room?.current_lot_key || ""}:${room?.current_high_bid || 0}`;
    const lastVersion = useRef("");

    useEffect(() => {
        if (!lastVersion.current) {
            lastVersion.current = version;
            return undefined;
        }
        if (lastVersion.current === version) return undefined;
        lastVersion.current = version;
        setPulse(true);
        const timer = setTimeout(() => setPulse(false), 3500);
        return () => clearTimeout(timer);
    }, [version]);

    useEffect(() => {
        if (!open) return undefined;
        const closeOnEscape = (event) => {
            if (event.key === "Escape") {
                setOpen(false);
                setPinned(false);
            }
        };
        window.addEventListener("keydown", closeOnEscape);
        return () => window.removeEventListener("keydown", closeOnEscape);
    }, [open]);

    const pool = analyticsData?.playerPool || [];
    const squadRows = analyticsData?.teamSquads || [];
    const intelligencePool = useMemo(() => playerIntelligence(pool), [pool]);
    const intelligenceByKey = useMemo(
        () => new Map(intelligencePool.map((player) => [player.player_key, player])),
        [intelligencePool],
    );
    const teams = useMemo(() => participants
        .filter((team) => !team.is_spectator && team.participant_role !== "spectator")
        .map((team) => {
            const players = teamPlayers(team.id, squadRows);
            const maxSlots = Math.max(0, number(room?.max_squad_size || room?.squad_size) - number(team.players_count));
            const remaining = number(team.purse_remaining);
            const hasFuturePlayers = availablePoolCount == null || availablePoolCount >= Math.max(0, maxSlots - 1);
            const maxNextBid = team.id === me?.id && maxBid != null
                ? number(maxBid)
                : maxSlots > 0 && hasFuturePlayers
                    ? calculateMaximumAffordableBid({
                        remainingPurse: remaining,
                        remainingSlots: maxSlots,
                        minimumPlayerPrice: number(room?.min_player_price),
                    })
                    : 0;
            const playerScores = players
                .map((player) => intelligenceByKey.get(player.player_key)?.intelligence)
                .filter((score) => score?.overall != null);
            const composition = squadIntelligence(players);
            return {
                ...team,
                players,
                maxSlots,
                remaining,
                maxNextBid,
                composition,
                squadScore: playerScores.length
                    ? Math.round(playerScores.reduce((total, score) => total + score.overall, 0) / playerScores.length)
                    : null,
                roleCounts: players.reduce((counts, player) => {
                    const role = roleOf(player);
                    if (role) counts[role] = (counts[role] || 0) + 1;
                    return counts;
                }, {}),
            };
        }), [participants, squadRows, room?.max_squad_size, room?.squad_size, room?.min_player_price, intelligenceByKey, availablePoolCount, maxBid, me?.id]);
    const ownTeam = teams.find((team) => team.id === me?.id) || null;
    const currentPlayer = intelligenceByKey.get(room?.current_lot_key) || pool.find((player) => player.player_key === room?.current_lot_key) || null;
    const currentScore = currentPlayer ? intelligenceByKey.get(currentPlayer.player_key)?.intelligence : null;
    const isOpenLot = ["live", "sealed"].includes(String(room?.current_lot_status || "").toLowerCase());
    const available = intelligencePool.filter((player) =>
        ["available", "nominated"].includes(String(player.status || "").toLowerCase())
        && player.player_key !== room?.current_lot_key,
    );
    const currentRole = roleOf(currentPlayer);
    const sameRoleAvailable = currentRole ? available.filter((player) => roleOf(player) === currentRole) : [];
    const currentBid = number(room?.current_high_bid);
    const basePrice = number(currentPlayer?.base_price || room?.current_lot_base);
    const nextMinimum = getNextMinimumBid(currentBid, basePrice, getRoomBidIncrement(room));
    const myRoleCount = ownTeam && currentRole ? number(ownTeam.roleCounts[currentRole]) : 0;
    const rolePriority = Boolean(currentRole && myRoleCount === 0);
    const cap = ownTeam?.maxNextBid || 0;
    const enoughSlots = Boolean(ownTeam?.maxSlots);
    const score = currentScore?.overall;
    const budgetCeiling = Math.max(basePrice, Math.min(cap, basePrice + Math.max(0, cap - basePrice) * (number(score) / 100) * (rolePriority ? 1.12 : 0.88) * (sameRoleAvailable.length <= 2 ? 1.08 : 1)));
    const bidPlan = ownTeam && currentPlayer && score != null && enoughSlots
        ? calculateBidStrategy({
            cap,
            nextMinimum,
            reference: currentBid || basePrice,
            increment: getRoomBidIncrement(room),
            rawWalkAway: budgetCeiling,
        })
        : null;
    const recommendedCeiling = score == null
        ? Math.min(cap, basePrice)
        : budgetCeiling < (currentBid || basePrice)
            ? Math.floor(budgetCeiling)
            : bidPlan?.walkAway ?? Math.floor(budgetCeiling);
    const overCeiling = currentBid > recommendedCeiling || nextMinimum > recommendedCeiling;
    const dataLimited = score == null || !currentScore?.evidence;
    const category = !isOpenLot
        ? "WAIT FOR NEXT PLAYER"
        : !ownTeam || me?.is_spectator || me?.participant_role === "spectator"
            ? "OBSERVE LIVE AUCTION"
            : !enoughSlots || nextMinimum > cap
                ? "BUDGET PROTECTION"
                : dataLimited
                    ? "WATCH PRICE"
                    : overCeiling
                        ? "AVOID OVERBIDDING"
                        : rolePriority && number(score) >= 65
                            ? "PRIORITISE THIS PLAYER"
                            : number(score) >= 75
                                ? "STRONG BUY"
                                : "BUY IF VALUE";
    const categoryTone = ["STRONG BUY", "PRIORITISE THIS PLAYER"].includes(category)
        ? "text-emerald-300 border-emerald-400/30 bg-emerald-400/10"
        : ["AVOID OVERBIDDING", "BUDGET PROTECTION"].includes(category)
            ? "text-rose-300 border-rose-400/30 bg-rose-400/10"
            : "text-amber-200 border-amber-300/30 bg-amber-300/10";
    const reasons = [];
    if (score != null) reasons.push(`Statistical score ${score}/100 across available fields.`);
    if (rolePriority) reasons.push(`Adds ${currentRole} depth to your current squad.`);
    if (currentRole && sameRoleAvailable.length <= 2) reasons.push(`Only ${sameRoleAvailable.length} other ${currentRole.toLowerCase()} options remain.`);
    if (ownTeam) reasons.push(`${money(ownTeam.remaining)} purse left; ${ownTeam.maxSlots} squad slots remain.`);
    if (dataLimited) reasons.push("Imported performance data is limited; avoid treating this estimate as a player valuation.");

    const suggestedPicks = ownTeam?.maxSlots
        ? available
            .filter((player) => player.intelligence.overall != null && number(player.base_price) <= ownTeam.maxNextBid)
            .map((player) => ({
                player,
                score: player.intelligence.overall,
                role: roleOf(player),
                fit: Math.round(number(player.intelligence.overall) * (ownTeam.roleCounts[roleOf(player)] ? 0.85 : 1)),
            }))
            .sort((a, b) => b.fit - a.fit || number(a.player.base_price) - number(b.player.base_price))
            .slice(0, 3)
        : [];
    const scoredAvailable = available
        .filter((player) => player.intelligence.overall != null)
        .sort((a, b) => b.intelligence.overall - a.intelligence.overall);
    const bestValue = [...scoredAvailable].sort((a, b) =>
        (b.intelligence.overall / Math.max(1, number(b.base_price))) - (a.intelligence.overall / Math.max(1, number(a.base_price))),
    )[0];
    const premiumPick = scoredAvailable.find((player) => !ownTeam || number(player.base_price) <= ownTeam.maxNextBid);
    const budgetPick = [...scoredAvailable]
        .filter((player) => !ownTeam || number(player.base_price) <= ownTeam.maxNextBid)
        .sort((a, b) => number(a.base_price) - number(b.base_price) || b.intelligence.overall - a.intelligence.overall)[0];
    const alternative = scoredAvailable.find((player) =>
        player.player_key !== currentPlayer?.player_key
        && (!ownTeam || number(player.base_price) <= ownTeam.maxNextBid)
        && (!currentRole || roleOf(player) === currentRole),
    );
    const teamRanking = [...teams].filter((team) => team.squadScore != null).sort((a, b) => b.squadScore - a.squadScore);
    const ownForecast = ownTeam ? purseForecast({
        startingPurse: ownTeam.purse_total,
        spent: ownTeam.purse_spent,
        squadSize: number(room?.max_squad_size || room?.squad_size),
        purchased: ownTeam.players_count,
        minPlayerPrice: number(room?.min_player_price),
    }) : null;
    const opened = () => {
        setOpen(true);
        setPinned(false);
    };

    return (
        <div
            className="fixed bottom-4 right-4 z-[60]"
            onMouseEnter={() => { if (!pinned) setOpen(true); }}
            onMouseLeave={() => { if (!pinned) setOpen(false); }}
        >
            {open ? (
                <section
                    role="dialog"
                    aria-label="Live auction intelligence"
                    className="mb-3 flex max-h-[min(78vh,720px)] w-[min(370px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-primary/30 bg-[hsl(222_40%_8%/0.98)] shadow-[0_24px_80px_hsl(222_70%_2%/0.7)] backdrop-blur-xl"
                >
                    <header className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3">
                        <div className="min-w-0">
                            <p className="flex items-center gap-1.5 text-[10px] font-bold tracking-[0.14em] text-primary"><BrainCircuit className="h-3.5 w-3.5" /> LIVE AUCTION INTELLIGENCE</p>
                            <p className="mt-1 text-[10px] text-muted-foreground">Your real-time auction strategy assistant.</p>
                            <p className="mt-1.5 flex items-center gap-1.5 text-[9px] text-emerald-300"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> Analysing live auction data</p>
                        </div>
                        <button type="button" onClick={() => { setOpen(false); setPinned(false); }} className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Close intelligence assistant"><X className="h-4 w-4" /></button>
                    </header>
                    <div className="min-h-0 space-y-3 overflow-y-auto p-3">
                        <section className="rounded-xl border border-border/60 bg-background/45 p-3">
                            <p className="text-[9px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Current player</p>
                            <p className="mt-1 truncate font-display text-sm font-semibold">{isOpenLot ? playerName(currentPlayer) : "Waiting for the next nomination"}</p>
                            {isOpenLot ? <p className="mt-0.5 text-[10px] text-muted-foreground">{currentPlayer?.nationality || "Nationality not imported"}{currentRole ? ` · ${currentRole}` : ""}</p> : null}
                            <div className="mt-3 rounded-lg border p-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Live recommendation</p>
                                    <span className={cn("rounded-md border px-1.5 py-0.5 text-[8px] font-bold", categoryTone)}>{category}</span>
                                </div>
                                <p className="mt-2 text-[11px] font-semibold">
                                    {ownTeam && isOpenLot
                                        ? overCeiling ? "Stop bidding above your strategy ceiling." : `Recommended maximum: ${money(recommendedCeiling)}`
                                        : ownTeam ? "Analysis will update on the next player." : "Join as a bidder for team-specific guidance."}
                                </p>
                                {ownTeam && isOpenLot ? (
                                    <div className="mt-2 grid grid-cols-2 gap-2">
                                        <Metric label="Current bid" value={money(currentBid || basePrice)} />
                                        <Metric label="Next minimum" value={money(nextMinimum)} />
                                        <Metric label="Legal max" value={money(cap)} />
                                        <Metric label="Data confidence" value={dataLimited ? "Limited" : currentScore.evidence >= 5 ? "Higher" : "Moderate"} />
                                        <Metric label="Risk" value={!enoughSlots || overCeiling ? "High" : dataLimited || sameRoleAvailable.length <= 2 ? "Moderate" : "Low"} />
                                    </div>
                                ) : null}
                                <ul className="mt-2 space-y-1">
                                    {reasons.slice(0, 3).map((reason) => <li key={reason} className="text-[9px] leading-relaxed text-muted-foreground">• {reason}</li>)}
                                    {dataLimited && isOpenLot ? <li className="text-[9px] leading-relaxed text-amber-200">Statistical evidence is insufficient for a reliable value estimate.</li> : null}
                                </ul>
                                {alternative && isOpenLot ? <p className="mt-2 text-[9px] text-muted-foreground">Alternative: <span className="font-semibold text-foreground">{playerName(alternative)}</span> · base {money(alternative.base_price)}</p> : null}
                                {ownTeam && isOpenLot ? <p className="mt-1 text-[8px] text-muted-foreground">Strategy estimate only; legal bids remain server-validated.</p> : null}
                                {ownTeam && isOpenLot && !overCeiling && nextMinimum <= cap ? (
                                    <p className="mt-2 text-[9px] font-semibold text-primary">Suggested action: {currentBid > 0 && room.current_high_bidder_id === ownTeam.id ? "Hold your lead" : "Continue only within the recommended maximum"}.</p>
                                ) : null}
                            </div>
                        </section>

                        <Details title="Statistical intelligence">
                            {currentScore?.profile?.length ? <p className="text-[10px] text-muted-foreground">{currentScore.profile.join(" · ")}</p> : null}
                            {currentScore?.overall != null ? <Metric label="Available-data score" value={`${currentScore.overall}/100`} /> : <p className="text-[10px] text-amber-200">Insufficient statistical data for a reliable comparison.</p>}
                            <p className="text-[9px] text-muted-foreground">Scores compare the imported numeric performance fields available in this auction; missing values are excluded.</p>
                            {currentPlayer && currentScore?.customMetrics > 0 ? <p className="text-[9px] text-muted-foreground">{currentScore.customMetrics} additional imported statistical field(s) included.</p> : null}
                        </Details>

                        <Details title="Team comparison">
                            {teamRanking.length ? teamRanking.slice(0, 4).map((team, index) => (
                                <div key={team.id} className="flex items-center justify-between gap-2 text-[10px]">
                                    <span className="truncate">{index + 1}. {team.team_name}</span>
                                    <span className="shrink-0 text-muted-foreground">{team.squadScore}/100 · {team.maxSlots} slots</span>
                                </div>
                            )) : <p className="text-[10px] text-muted-foreground">Team performance comparison needs imported player statistics.</p>}
                            {teams.length ? <p className="text-[9px] text-muted-foreground">Remaining budgets: {teams.slice(0, 4).map((team) => `${team.team_name} ${money(team.remaining)}`).join(" · ")}</p> : null}
                        </Details>

                        <Details title="Suggested picks for your team">
                            {suggestedPicks.length ? suggestedPicks.map(({ player, fit, role }) => (
                                <div key={player.player_key} className="flex items-center justify-between gap-2 border-b border-border/40 pb-1.5 last:border-0">
                                    <div className="min-w-0"><p className="truncate text-[10px] font-semibold">{playerName(player)}</p><p className="text-[8px] text-muted-foreground">{role || "Role not imported"} · base {money(player.base_price)}</p></div>
                                    <span className="num shrink-0 text-[9px] text-primary">{fit}/100 fit</span>
                                </div>
                            )) : <p className="text-[10px] text-muted-foreground">No available player has both a recorded statistical score and an affordable base price.</p>}
                        </Details>

                        <Details title="Best available assets">
                            {[["Best value", bestValue], ["Premium", premiumPick], ["Budget", budgetPick]].map(([label, player]) => (
                                <div key={label} className="flex items-center justify-between gap-2 text-[9px]">
                                    <span className="text-muted-foreground">{label}</span>
                                    <span className="min-w-0 truncate text-right">{player ? `${playerName(player)} · ${money(player.base_price)}` : "Insufficient comparable data"}</span>
                                </div>
                            ))}
                        </Details>

                        <Details title="Best squad combination">
                            {ownTeam ? (
                                <>
                                    <p className="text-[10px]">{ownTeam.team_name}: {ownTeam.players_count || 0}/{number(room?.max_squad_size || room?.squad_size)} bought · {ownTeam.maxSlots} slots open.</p>
                                    <p className="text-[9px] text-muted-foreground">Current role mix: {Object.entries(ownTeam.roleCounts).length ? Object.entries(ownTeam.roleCounts).map(([role, count]) => `${role} ${count}`).join(" · ") : "role data not imported"}.</p>
                                    <p className="text-[9px] text-muted-foreground">Budget reserve for remaining slots: {money(ownForecast?.reserve)} · strategic budget: {money(ownForecast?.strategic)}.</p>
                                    <p className="text-[9px] text-muted-foreground">No role minimums are configured in this auction, so the role mix is descriptive rather than an invented optimal lineup.</p>
                                </>
                            ) : <p className="text-[10px] text-muted-foreground">Team-specific purse planning is available to bidder teams.</p>}
                        </Details>
                    </div>
                    <footer className="flex items-center justify-between border-t border-border/70 px-3 py-2">
                        <span className="text-[8px] text-muted-foreground">{poolStats?.available ?? available.length} available · {poolStats?.sold ?? 0} sold</span>
                        <button type="button" onClick={() => onRefresh?.()} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[9px] hover:bg-secondary">
                            <RefreshCw className="h-3 w-3" /> Refresh analysis
                        </button>
                    </footer>
                </section>
            ) : null}
            <button
                type="button"
                aria-label={open ? "Close live auction intelligence" : "Open live auction intelligence"}
                aria-expanded={open}
                onMouseEnter={opened}
                onClick={() => {
                    if (open && pinned) {
                        setOpen(false);
                        setPinned(false);
                    } else {
                        setOpen(true);
                        setPinned(true);
                    }
                    setPulse(false);
                }}
                className={cn(
                    "ml-auto grid h-12 w-12 place-items-center rounded-full border border-primary/40 bg-gradient-to-br from-primary/30 via-card to-violet-500/30 text-primary shadow-[0_8px_30px_hsl(222_70%_2%/0.45)] transition hover:scale-105",
                    pulse && "animate-live",
                )}
            >
                {open ? <X className="h-5 w-5" /> : <><Sparkles className="h-5 w-5" /><span className="sr-only">AI assistant</span></>}
            </button>
        </div>
    );
}
