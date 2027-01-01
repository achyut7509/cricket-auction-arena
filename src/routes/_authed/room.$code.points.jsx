import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Medal, Trophy } from "lucide-react";
import { getRoomLeaderboard } from "@/lib/server-fns";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_authed/room/$code/points")({
    head: () => ({ meta: [{ title: "Points table — Cricket Auction Arena" }] }),
    component: PointsPage,
});

function PointsPage() {
    const { code } = Route.useParams();
    const load = useServerFn(getRoomLeaderboard);
    const [state, setState] = useState(null);
    const [error, setError] = useState("");
    const [selectedBidder, setSelectedBidder] = useState(null);
    const [playerRole, setPlayerRole] = useState("all");
    const [playerSort, setPlayerSort] = useState("fantasy");

    const playerRows = useMemo(() => {
        const roleMatches = (role) => {
            const value = String(role || "").toLowerCase().replace(/[^a-z]/g, "");
            if (playerRole === "all") return true;
            if (playerRole === "batter") return value.includes("bat") || value.includes("opener");
            if (playerRole === "bowler") return value.includes("bowl") || value.includes("spin") || value.includes("pace");
            if (playerRole === "allrounder") return value.includes("allround") || value === "ar";
            if (playerRole === "wicketkeeper") return value.includes("keeper") || value === "wk";
            return true;
        };
        const sorters = {
            fantasy: (a, b) => b.totalFantasyPoints - a.totalFantasyPoints,
            runs: (a, b) => b.runs - a.runs,
            wickets: (a, b) => b.wickets - a.wickets,
            average: (a, b) => (b.battingAverage ?? -1) - (a.battingAverage ?? -1),
            strikeRate: (a, b) => (b.strikeRate ?? -1) - (a.strikeRate ?? -1),
            economy: (a, b) => (a.economy ?? Number.POSITIVE_INFINITY) - (b.economy ?? Number.POSITIVE_INFINITY),
            rating: (a, b) => b.playerRating - a.playerRating,
        };
        return (state?.playerLeaderboard || [])
            .filter((player) => roleMatches(player.role))
            .slice()
            .sort(sorters[playerSort] || sorters.fantasy);
    }, [state, playerRole, playerSort]);

    useEffect(() => {
        let alive = true;
        const refresh = () => load({ data: { roomCode: code } })
            .then((res) => { if (!alive) return; if (res.ok) { setState(res); setError(""); } else setError(res.error); })
            .catch((e) => { if (alive) setError(e.message || "Could not load the leaderboards."); });
        refresh();
        const timer = setInterval(refresh, 3000);
        return () => { alive = false; clearInterval(timer); };
    }, [load, code]);

    if (error) return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;
    if (!state) return <div className="space-y-3"><Skeleton className="h-12 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div>;

    const testTournament = (state.matches || []).some((match) => match.format === "Test");
    const rows = (state.pointsTable || []).slice().sort(
        (a, b) => (b.points || 0) - (a.points || 0)
            || (testTournament ? (b.wins || 0) - (a.wins || 0) : (b.net_run_rate || 0) - (a.net_run_rate || 0)),
    );
    const fantasyRows = state.leaderboard || [];
    const fantasyPointsRows = fantasyRows.slice().sort((a, b) => b.totalFantasyPoints - a.totalFantasyPoints);
    const podium = fantasyRows.slice(0, 3);
    const scoreCategories = [
        ["playerPerformance", "Player performance"],
        ["teamMatch", "Team match performance"],
        ["squadComposition", "Squad composition"],
        ["auctionEfficiency", "Auction efficiency"],
        ["leadership", "Captain & vice-captain"],
        ["consistency", "Match consistency"],
    ];

    return (
        <div>
            <Link to="/room/$code" params={{ code }} className="mb-3 inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to room
            </Link>
            <PageHeader
                eyebrow="Tournament standings"
                title="Leaderboards"
                description="Cricket standings and bidder fantasy performance are ranked separately."
                actions={<Button asChild size="sm" variant="outline"><Link to="/room/$code/match" params={{ code }}>Match centre</Link></Button>}
            />

            <SectionCard title="Cricket points table" subtitle={testTournament ? "Win 2, draw or tie 1. Test standings do not use net run rate." : "Win 2, tie 1. Ranked by points, then net run rate."}>
                {rows.length === 0 ? (
                    <div className="py-8 text-center">
                        <Trophy className="mx-auto h-6 w-6 text-muted-foreground/60" />
                        <p className="mt-3 text-[13px] text-muted-foreground">No matches have been simulated yet.</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[720px] text-[12.5px]">
                            <thead>
                                <tr className="border-b border-border/60 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                                    <th className="px-4 py-2">#</th><th className="px-2 py-2">Team</th>
                                    <th className="px-2 py-2 text-right">P</th><th className="px-2 py-2 text-right">W</th>
                                    <th className="px-2 py-2 text-right">L</th><th className="px-2 py-2 text-right">T</th>
                                    <th className="px-2 py-2 text-right">D</th><th className="px-2 py-2 text-right">NR</th>
                                    <th className="px-2 py-2 text-right">Pts</th>
                                    <th className="px-2 py-2 text-right">For</th><th className="px-2 py-2 text-right">Against</th>
                                    <th className="px-4 py-2 text-right">{testTournament ? "Tie-break" : "NRR"}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/50">
                                {rows.map((r, i) => (
                                    <tr key={r.id} className={i === 0 ? "bg-primary/[0.06]" : ""}>
                                        <td className="px-4 py-2 num text-muted-foreground">{i + 1}</td>
                                        <td className="px-2 py-2 font-medium">{r.team_name}</td>
                                        <td className="px-2 py-2 text-right num">{r.played || 0}</td>
                                        <td className="px-2 py-2 text-right num">{r.wins || 0}</td>
                                        <td className="px-2 py-2 text-right num">{r.losses || 0}</td>
                                        <td className="px-2 py-2 text-right num">{r.ties || 0}</td>
                                        <td className="px-2 py-2 text-right num">{r.draws || 0}</td>
                                        <td className="px-2 py-2 text-right num">{r.no_results || 0}</td>
                                        <td className="px-2 py-2 text-right num font-semibold text-primary">{r.points || 0}</td>
                                        <td className="px-2 py-2 text-right num text-muted-foreground">{r.runs_for || 0}</td>
                                        <td className="px-2 py-2 text-right num text-muted-foreground">{r.runs_against || 0}</td>
                                        <td className="px-4 py-2 text-right num">{testTournament ? r.wins || 0 : (r.net_run_rate || 0).toFixed(3)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </SectionCard>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <SectionCard
                    title="Squad performance leaderboard"
                    subtitle="Dynamic overall squad rating out of 100, based on individual match performances."
                >
                    {fantasyRows.length === 0 ? (
                        <p className="py-6 text-center text-[12px] text-muted-foreground">Squad ratings appear after the first completed match.</p>
                    ) : (
                        <ol className="divide-y divide-border/50">
                            {fantasyRows.map((row) => (
                                <li key={row.participantId} className="flex items-center justify-between gap-3 py-2.5">
                                    <span className="min-w-0">
                                        <span className="mr-2 num text-muted-foreground">{row.rank}.</span>
                                        <span className="font-medium">{row.teamName}</span>
                                        <span className="ml-2 text-[10.5px] text-muted-foreground">{row.bidderName}</span>
                                    </span>
                                    <span className="num shrink-0 font-semibold text-primary">{row.performanceScore.toFixed(2)} / 100</span>
                                </li>
                            ))}
                        </ol>
                    )}
                </SectionCard>
                <SectionCard
                    title="Bidder points leaderboard"
                    subtitle="Cumulative fantasy points earned by each bidder's squad across completed matches."
                >
                    {fantasyPointsRows.length === 0 ? (
                        <p className="py-6 text-center text-[12px] text-muted-foreground">Bidder points appear after the first completed match.</p>
                    ) : (
                        <ol className="divide-y divide-border/50">
                            {fantasyPointsRows.map((row, index) => (
                                <li key={row.participantId} className="flex items-center justify-between gap-3 py-2.5">
                                    <span className="min-w-0">
                                        <span className="mr-2 num text-muted-foreground">{index + 1}.</span>
                                        <span className="font-medium">{row.bidderName}</span>
                                        <span className="ml-2 text-[10.5px] text-muted-foreground">{row.teamName}</span>
                                    </span>
                                    <span className="num shrink-0 font-semibold">{row.totalFantasyPoints.toFixed(1)} pts</span>
                                </li>
                            ))}
                        </ol>
                    )}
                </SectionCard>
            </div>

            <SectionCard
                title="Bidder performance leaderboard"
                subtitle="Separate from cricket standings: team fantasy points are normalized out of 100."
                className="mt-4"
            >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/20 px-3 py-2">
                    <p className="text-[11px] font-semibold tracking-wide">
                        {state.isFinal ? "FINAL BIDDER PERFORMANCE RANKINGS" : "PROVISIONAL RANKINGS — TOURNAMENT IN PROGRESS"}
                    </p>
                    <p className="num text-[11px] text-muted-foreground">
                        {state.completedMatches || 0} / {state.expectedMatches || 0} fixtures
                    </p>
                </div>
                <p className="mb-3 text-[11.5px] text-muted-foreground">
                    Performance = team fantasy points normalized against the highest team score. While fixtures are incomplete, per-match averages account for different match counts; once the tournament is complete, the rating uses tournament totals. Weighted team-building categories remain available in the detail view.
                </p>
                {fantasyRows.length === 0 ? (
                    <div className="py-8 text-center">
                        <Medal className="mx-auto h-6 w-6 text-muted-foreground/60" />
                        <p className="mt-3 text-[13px] text-muted-foreground">Bidder ratings appear after the first completed simulation match.</p>
                    </div>
                ) : (
                    <>
                        <div className="mb-4 grid gap-2 sm:grid-cols-3">
                            {podium.map((row) => {
                                const podiumStyle = row.rank === 1
                                    ? "border-amber-400/50 bg-amber-400/10"
                                    : row.rank === 2
                                        ? "border-slate-300/40 bg-slate-300/10"
                                        : "border-orange-500/40 bg-orange-500/10";
                                return (
                                    <button
                                        key={row.participantId}
                                        type="button"
                                        onClick={() => setSelectedBidder(row)}
                                        className={`rounded-xl border p-3 text-left transition hover:-translate-y-0.5 ${podiumStyle}`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                                                {row.rank === 1 ? "Gold · 1st" : row.rank === 2 ? "Silver · 2nd" : "Bronze · 3rd"}
                                            </span>
                                            <Medal className="h-4 w-4 text-accent" />
                                        </div>
                                        <p className="mt-2 truncate font-semibold">{row.bidderName}</p>
                                        <p className="truncate text-[11px] text-muted-foreground">{row.teamName}</p>
                                        <p className="num mt-2 text-xl font-bold">{row.performanceScore.toFixed(2)}<span className="text-xs font-normal text-muted-foreground"> / 100</span></p>
                                        <p className="text-[10.5px] text-muted-foreground">{row.totalFantasyPoints.toFixed(1)} fantasy points</p>
                                    </button>
                                );
                            })}
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[1280px] text-[12px]">
                                <thead>
                                    <tr className="border-b border-border/60 text-left text-[9.5px] uppercase tracking-wider text-muted-foreground">
                                        <th className="px-3 py-2">Rank</th><th className="px-2 py-2">Bidder / team</th>
                                        <th className="px-2 py-2 text-right">Rating</th><th className="px-2 py-2 text-right">Fantasy pts</th>
                                        <th className="px-2 py-2 text-right">Players scoring</th><th className="px-2 py-2 text-right">Played</th>
                                        <th className="px-2 py-2 text-right">Avg / match</th><th className="px-2 py-2">Best player</th>
                                        <th className="px-2 py-2">Lowest player</th><th className="px-2 py-2">Recent trend</th>
                                        <th className="px-2 py-2 text-right">League pos.</th><th className="px-3 py-2 text-right">Movement</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-border/50">
                                    {fantasyRows.map((row) => (
                                        <tr key={row.participantId} className={row.rank === 1 ? "bg-primary/[0.06]" : ""}>
                                            <td className="px-3 py-2 num font-semibold">{row.rank}</td>
                                            <td className="px-2 py-2">
                                                <button type="button" className="text-left hover:text-primary" onClick={() => setSelectedBidder(row)}>
                                                    <span className="block font-medium">{row.bidderName}</span>
                                                    <span className="block text-[10.5px] text-muted-foreground">{row.teamName}</span>
                                                </button>
                                            </td>
                                            <td className="px-2 py-2 text-right">
                                                <span className="num font-semibold text-primary">{row.performanceScore.toFixed(2)}</span>
                                                <div className="mt-1 h-1 w-20 overflow-hidden rounded-full bg-secondary">
                                                    <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${row.performanceScore}%` }} />
                                                </div>
                                            </td>
                                            <td className="px-2 py-2 text-right num">{row.totalFantasyPoints.toFixed(1)}</td>
                                            <td className="px-2 py-2 text-right num">{row.contributingPlayers}</td>
                                            <td className="px-2 py-2 text-right num">{row.matchesPlayed}</td>
                                            <td className="px-2 py-2 text-right num">{row.averageFantasyPoints.toFixed(1)}</td>
                                            <td className="px-2 py-2 truncate">{row.topPerformer?.name || "—"}</td>
                                            <td className="px-2 py-2 truncate">{row.lowestPerformer?.name || "—"}</td>
                                            <td className="px-2 py-2 num text-muted-foreground">{row.performanceTrend.slice(-3).map((match) => match.fantasyPoints.toFixed(0)).join(" · ") || "—"}</td>
                                            <td className="px-2 py-2 text-right num">{row.tournamentPosition ?? "—"}</td>
                                            <td className="px-3 py-2 text-right num text-muted-foreground">
                                                {row.rankMovement == null ? "—" : row.rankMovement > 0 ? `+${row.rankMovement}` : row.rankMovement}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>
                )}
            </SectionCard>

            <SectionCard title="Tournament player leaderboard" subtitle="Only players with recorded match participation are listed." className="mt-4">
                <div className="mb-3 flex flex-wrap gap-2">
                    <select aria-label="Filter players by role" value={playerRole} onChange={(event) => setPlayerRole(event.target.value)} className="rounded-md border border-border bg-background px-2 py-1.5 text-[11.5px]">
                        <option value="all">All roles</option>
                        <option value="batter">Batters</option>
                        <option value="bowler">Bowlers</option>
                        <option value="allrounder">All-rounders</option>
                        <option value="wicketkeeper">Wicketkeepers</option>
                    </select>
                    <select aria-label="Sort player leaderboard" value={playerSort} onChange={(event) => setPlayerSort(event.target.value)} className="rounded-md border border-border bg-background px-2 py-1.5 text-[11.5px]">
                        <option value="fantasy">Highest fantasy points</option>
                        <option value="runs">Most runs</option>
                        <option value="wickets">Most wickets</option>
                        <option value="average">Best batting average</option>
                        <option value="strikeRate">Best strike rate</option>
                        <option value="economy">Best economy</option>
                        <option value="rating">Highest player rating</option>
                    </select>
                </div>
                {playerRows.length === 0 ? (
                    <p className="py-6 text-center text-[12px] text-muted-foreground">No player performances match this filter yet.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[900px] text-[11.5px]">
                            <thead><tr className="border-b border-border/60 text-left text-[9px] uppercase tracking-wider text-muted-foreground">
                                <th className="px-2 py-2">#</th><th className="px-2 py-2">Player</th><th className="px-2 py-2">Team</th>
                                <th className="px-2 py-2">Role</th><th className="px-2 py-2 text-right">M</th><th className="px-2 py-2 text-right">Runs</th>
                                <th className="px-2 py-2 text-right">Wkts</th><th className="px-2 py-2 text-right">Catches</th>
                                <th className="px-2 py-2 text-right">Fantasy pts</th><th className="px-2 py-2 text-right">Avg pts</th>
                                <th className="px-2 py-2 text-right">Rating</th>
                            </tr></thead>
                            <tbody className="divide-y divide-border/50">
                                {playerRows.map((player) => (
                                    <tr key={`${player.participantId}:${player.playerKey}`}>
                                        <td className="px-2 py-2 num text-muted-foreground">{player.rank}</td>
                                        <td className="px-2 py-2 font-medium">{player.name}</td>
                                        <td className="px-2 py-2">{player.teamName}</td>
                                        <td className="px-2 py-2 text-muted-foreground">{player.role}</td>
                                        <td className="px-2 py-2 text-right num">{player.matchesPlayed}</td>
                                        <td className="px-2 py-2 text-right num">{player.runs}</td>
                                        <td className="px-2 py-2 text-right num">{player.wickets}</td>
                                        <td className="px-2 py-2 text-right num">{player.catches}</td>
                                        <td className="px-2 py-2 text-right num">{player.totalFantasyPoints.toFixed(1)}</td>
                                        <td className="px-2 py-2 text-right num">{player.averageFantasyPoints.toFixed(1)}</td>
                                        <td className="px-2 py-2 text-right num font-semibold text-primary">{player.playerRating.toFixed(2)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </SectionCard>

            <Dialog open={!!selectedBidder} onOpenChange={(open) => { if (!open) setSelectedBidder(null); }}>
                <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
                    {selectedBidder ? (
                        <>
                            <DialogHeader>
                                <DialogTitle>{selectedBidder.bidderName} · {selectedBidder.teamName}</DialogTitle>
                                <DialogDescription>Bidder performance breakdown · {selectedBidder.performanceScore.toFixed(2)} / 100</DialogDescription>
                            </DialogHeader>
                            <div className="space-y-4">
                                <SectionCard title={`Weighted team-building diagnostic · ${selectedBidder.weightedPerformanceScore.toFixed(2)} / 100`}>
                                    <div className="space-y-2">
                                        {scoreCategories.map(([key, label]) => {
                                            const entry = selectedBidder.scoreBreakdown[key];
                                            return (
                                                <div key={key} className="flex items-center justify-between gap-2 text-[11.5px]">
                                                    <span>{label}</span>
                                                    <span className="num text-muted-foreground">{entry.contribution.toFixed(2)} / {entry.weight} <span className="text-[10px]">({entry.score.toFixed(1)} × {entry.weight}%)</span></span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </SectionCard>
                                <SectionCard title="Match performance">
                                    <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                                        {[["Played", selectedBidder.played], ["Wins", selectedBidder.wins], ["Losses", selectedBidder.losses], ["Draws / ties", selectedBidder.draws + selectedBidder.ties], ["Avg fantasy", selectedBidder.averageFantasyPoints.toFixed(1)], ["Highest match", selectedBidder.highestMatchPoints.toFixed(1)], ["Lowest match", selectedBidder.lowestMatchPoints.toFixed(1)], ["Top-rated players", selectedBidder.topPerformingPlayers], ["League position", selectedBidder.tournamentPosition ?? "—"]].map(([label, value]) => (
                                            <div key={label} className="rounded-md border border-border/60 px-2 py-1.5"><p className="text-muted-foreground">{label}</p><p className="num font-semibold">{value}</p></div>
                                        ))}
                                    </div>
                                </SectionCard>
                                <SectionCard title="Auction performance">
                                    <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
                                        {[["Purse spent", selectedBidder.totalSpent], ["Purse left", selectedBidder.purseRemaining], ["Players bought", selectedBidder.playersPurchased], ["Average price", selectedBidder.averagePurchasePrice], ["Highest-priced player", selectedBidder.highestPricedPlayer || "—"], ["Best-value buy", selectedBidder.bestValuePurchase || "—"]].map(([label, value]) => (
                                            <div key={label} className="rounded-md border border-border/60 px-2 py-1.5"><p className="text-muted-foreground">{label}</p><p className="truncate font-semibold">{value}</p></div>
                                        ))}
                                    </div>
                                </SectionCard>
                                <SectionCard title="Leadership performance">
                                    <p className="text-[11.5px]">Captain: {selectedBidder.captainContribution?.name || "Not selected"} · {selectedBidder.captainContribution?.rawPoints ?? "—"} raw / {selectedBidder.captainContribution?.multiplierAdjustedPoints ?? "—"} adjusted points</p>
                                    <p className="mt-1 text-[11.5px]">Vice-captain: {selectedBidder.viceCaptainContribution?.name || "Not selected"} · {selectedBidder.viceCaptainContribution?.rawPoints ?? "—"} raw / {selectedBidder.viceCaptainContribution?.multiplierAdjustedPoints ?? "—"} adjusted points</p>
                                </SectionCard>
                                <SectionCard title="Player contributions" bodyClassName="p-0">
                                    <div className="px-3 py-2 text-[10.5px] text-muted-foreground">
                                        {selectedBidder.contributingPlayers} players scored points · average {selectedBidder.averagePlayerPoints.toFixed(1)} points per appearing player
                                        {selectedBidder.lowestPerformer ? ` · lowest: ${selectedBidder.lowestPerformer.name}` : ""}
                                    </div>
                                    <div className="overflow-x-auto">
                                        <table className="w-full min-w-[480px] text-[11px]">
                                            <thead><tr className="border-b border-border/60 text-left text-[9px] uppercase text-muted-foreground"><th className="px-3 py-2">Player</th><th className="px-2 py-2">Role</th><th className="px-2 py-2 text-right">Matches</th><th className="px-2 py-2 text-right">Fantasy pts</th><th className="px-3 py-2 text-right">Rating</th></tr></thead>
                                            <tbody className="divide-y divide-border/50">{selectedBidder.playerContributions.map((player) => (
                                                <tr key={player.playerKey}><td className="px-3 py-2">{player.name}{player.captain ? " · C" : player.viceCaptain ? " · VC" : ""}</td><td className="px-2 py-2 text-muted-foreground">{player.role}</td><td className="px-2 py-2 text-right num">{player.matchesPlayed}</td><td className="px-2 py-2 text-right num">{player.fantasyPoints.toFixed(1)}</td><td className="px-3 py-2 text-right num">{player.contributionScore.toFixed(1)}</td></tr>
                                            ))}</tbody>
                                        </table>
                                    </div>
                                </SectionCard>
                            </div>
                        </>
                    ) : null}
                </DialogContent>
            </Dialog>
        </div>
    );
}   