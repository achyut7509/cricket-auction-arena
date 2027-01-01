import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Activity, ArrowLeft, CheckCircle2, Clock3, Loader2, Trophy } from "lucide-react";
import { getRoomLeaderboard, getRoomState, setLineup } from "@/lib/server-fns";
import { getLeadershipDeadline } from "@/lib/auction-calculations";
import { PageHeader, SectionCard, EmptyState } from "@/components/common/Kit";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_authed/room/$code/match")({
    head: () => ({ meta: [{ title: "Match simulation — Cricket Auction Arena" }] }),
    component: MatchHubPage,
});

function MatchHubPage() {
    const { code } = Route.useParams();
    const load = useServerFn(getRoomState);
    const loadLeaderboard = useServerFn(getRoomLeaderboard);
    const saveLineup = useServerFn(setLineup);
    const [state, setState] = useState(null);
    const [captainKey, setCaptainKey] = useState("");
    const [viceCaptainKey, setViceCaptainKey] = useState("");
    const [lineupBusy, setLineupBusy] = useState(false);
    const [error, setError] = useState("");
    const [now, setNow] = useState(Date.now());

    const refresh = async () => {
        const [roomState, leaderboard] = await Promise.all([
            load({ data: { roomCode: code } }),
            loadLeaderboard({ data: { roomCode: code } }),
        ]);
        if (!roomState.ok) throw new Error(roomState.error || "Could not load the room.");
        if (!leaderboard.ok) throw new Error(leaderboard.error || "Could not load tournament progress.");
        setState({ ...roomState, ...leaderboard });
    };

    useEffect(() => {
        refresh().catch((e) => setError(e.message || "Could not load the room."));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [code]);

    useEffect(() => {
        if (!state?.mySquad) return;
        setCaptainKey(state.mySquad.find((player) => player.is_captain)?.player_key || "");
        setViceCaptainKey(state.mySquad.find((player) => player.is_vice_captain)?.player_key || "");
    }, [state?.mySquad]);

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);

    useEffect(() => {
        if (!["AUCTION_COMPLETED", "MATCH_SIMULATION"].includes(state?.room?.status)) return undefined;
        const timer = setInterval(() => {
            refresh().catch((e) => setError(e.message || "Could not refresh tournament progress."));
        }, 2000);
        return () => clearInterval(timer);
        // refresh is stable for the current room and intentionally omitted to avoid resetting the poll interval.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [code, state?.room?.status]);

    const saveLeadership = async () => {
        setError("");
        const orderedKeys = [...(state?.mySquad || [])]
            .sort((a, b) => Number(a.batting_order || 0) - Number(b.batting_order || 0))
            .map((player) => player.player_key);
        if (!captainKey || !viceCaptainKey) { setError("Select both a captain and vice-captain."); return; }
        if (captainKey === viceCaptainKey) { setError("Captain and vice-captain must be different players."); return; }
        setLineupBusy(true);
        try {
            const result = await saveLineup({
                data: { roomCode: code, orderedKeys, captainKey, viceCaptainKey },
            });
            if (!result.ok) { setError(result.error || "Could not save your leadership selections."); return; }
            toast.success("Captain and vice-captain saved.");
            await refresh();
        } catch (e) {
            setError(e.message || "Could not save your lineup.");
        } finally {
            setLineupBusy(false);
        }
    };

    if (!state) return <div className="space-y-3"><Skeleton className="h-12 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div>;
    const { room, participants, matches = [] } = state;
    const ready = ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status);
    const fullTeams = participants.filter((p) => (p.players_count || 0) === room.squad_size);
    const tournamentComplete = state.isFinal || room.tournament_status === "COMPLETED";
    const mySquad = state.mySquad || [];
    const selectionSeconds = Math.max(0, Math.ceil((getLeadershipDeadline(room) - now) / 1000));
    const completedFixtures = new Set(matches
        .filter((match) => String(match.status || "").toLowerCase() === "completed")
        .map((match) => [match.team_a_id, match.team_b_id].sort().join(":")));
    const activeMatch = matches.find((match) => String(match.status || "").toLowerCase() !== "completed");
    const fixtures = fullTeams.flatMap((first, index) => fullTeams.slice(index + 1).map((second) => ({
        key: [first.id, second.id].sort().join(":"),
        first: first.team_name,
        second: second.team_name,
    })));
    const completedCount = state.completedMatches || completedFixtures.size;
    const expectedCount = state.expectedMatches || fixtures.length;
    const progress = expectedCount ? Math.min(100, (completedCount / expectedCount) * 100) : 0;

    return (
        <div>
            <Link to="/room/$code" params={{ code }} className="mb-3 inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to room
            </Link>
            <PageHeader
                eyebrow="Simulation"
                title="Match centre"
                description="Every delivery is simulated on the server from the player statistics imported and maintained by the Host."
                actions={
                    <div className="flex gap-2">
                        <Button asChild size="sm" variant="outline"><Link to="/room/$code/scoring" params={{ code }}>Scoring rules</Link></Button>
                        <Button asChild size="sm" variant="outline"><Link to="/room/$code/points" params={{ code }}><Trophy className="h-3.5 w-3.5" /> Leaderboards</Link></Button>
                    </div>
                }
            />

            {!ready ? (
                <EmptyState icon={Activity} title="Finish the auction first" description="Matches can be simulated once every squad is complete and the auction is locked." action={<Button asChild size="sm"><Link to="/room/$code" params={{ code }}>Back to auction</Link></Button>} />
            ) : (
                <div className="space-y-4">
                    <p className={`rounded-lg border px-3 py-2 text-[11px] font-semibold tracking-wide ${tournamentComplete ? "border-primary/40 bg-primary/10 text-primary" : "border-accent/40 bg-accent/10 text-accent"}`}>
                        {tournamentComplete
                            ? "FINAL TOURNAMENT — ALL ROUND-ROBIN FIXTURES COMPLETED"
                            : `LIVE TOURNAMENT PROGRESS — ${completedCount} / ${expectedCount} MATCHES COMPLETED`}
                    </p>
                    <div className="grid gap-4 lg:grid-cols-2">
                    {state.me && !state.me.is_spectator && room.status === "AUCTION_COMPLETED" ? (
                        <SectionCard title="Captain and vice-captain" subtitle="Choose your leaders before the 60-second window closes; missing choices are assigned automatically.">
                            {mySquad.length < 2 ? (
                                <p className="py-4 text-center text-[12px] text-muted-foreground">A two-player squad is needed to choose both leaders.</p>
                            ) : (
                                <div className="space-y-3">
                                    <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${selectionSeconds ? "border-accent/40 bg-accent/10 text-accent" : "border-primary/40 bg-primary/10 text-primary"}`}>
                                        <Clock3 className="h-4 w-4" />
                                        {selectionSeconds ? `Automatic start in ${Math.floor(selectionSeconds / 60)}:${String(selectionSeconds % 60).padStart(2, "0")}` : "Selection closed — applying defaults and starting"}
                                    </div>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        <div className="space-y-1.5">
                                            <p className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Captain · 2×</p>
                                            <Select value={captainKey} onValueChange={setCaptainKey} disabled={!selectionSeconds || lineupBusy}>
                                                <SelectTrigger><SelectValue placeholder="Choose captain" /></SelectTrigger>
                                                <SelectContent>{mySquad.map((player) => <SelectItem key={player.player_key} value={player.player_key}>{player.player_name}</SelectItem>)}</SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-1.5">
                                            <p className="text-[10.5px] uppercase tracking-wider text-muted-foreground">Vice-captain · 1.5×</p>
                                            <Select value={viceCaptainKey} onValueChange={setViceCaptainKey} disabled={!selectionSeconds || lineupBusy}>
                                                <SelectTrigger><SelectValue placeholder="Choose vice-captain" /></SelectTrigger>
                                                <SelectContent>{mySquad.map((player) => <SelectItem key={player.player_key} value={player.player_key}>{player.player_name}</SelectItem>)}</SelectContent>
                                            </Select>
                                        </div>
                                    </div>
                                    {error ? <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p> : null}
                                        <Button className="w-full" disabled={lineupBusy || !selectionSeconds} onClick={saveLeadership}>
                                        {lineupBusy ? "Saving…" : "Save captain and vice-captain"}
                                    </Button>
                                </div>
                            )}
                        </SectionCard>
                    ) : null}
                        <SectionCard title={tournamentComplete ? "Tournament complete" : "Round-robin simulation"} subtitle="Fixtures run automatically in order after the captain-selection timer expires.">
                            <div className="space-y-3">
                                <div className="flex items-center justify-between gap-3 text-[12px]">
                                    <span className="text-muted-foreground">{tournamentComplete ? "All scheduled fixtures are complete." : activeMatch ? `Simulating ${activeMatch.team_a_name} vs ${activeMatch.team_b_name}` : "Waiting for the selection timer to expire."}</span>
                                    {tournamentComplete ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Loader2 className="h-4 w-4 animate-spin text-accent" />}
                                </div>
                                <div className="h-2 overflow-hidden rounded-full bg-secondary">
                                    <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${progress}%` }} />
                                </div>
                                <p className="num text-right text-[11px] text-muted-foreground">{completedCount} / {expectedCount} matches</p>
                                {error ? <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p> : null}
                                {tournamentComplete ? <Button asChild className="w-full"><Link to="/room/$code/points" params={{ code }}>View final leaderboards</Link></Button> : null}
                            </div>
                        </SectionCard>
                        <SectionCard title="Fixture progress" subtitle={`${fixtures.length} scheduled matches`} className="lg:col-span-2" bodyClassName="p-0">
                            {fixtures.length === 0 ? (
                                <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">At least two complete bidder squads are required.</p>
                            ) : (
                                <ul className="grid gap-px bg-border/50 sm:grid-cols-2 lg:grid-cols-3">
                                    {fixtures.map((fixture, index) => {
                                        const played = completedFixtures.has(fixture.key);
                                        const active = activeMatch && [activeMatch.team_a_id, activeMatch.team_b_id].sort().join(":") === fixture.key;
                                        return (
                                            <li key={fixture.key} className="flex items-center justify-between gap-2 bg-card px-3 py-2.5 text-[11.5px]">
                                                <span><span className="mr-2 num text-muted-foreground">{index + 1}.</span>{fixture.first} <span className="text-muted-foreground">vs</span> {fixture.second}</span>
                                                <span className={played ? "text-primary" : active ? "text-accent" : "text-muted-foreground"}>
                                                    {played ? "Complete" : active ? "Live" : "Scheduled"}
                                                </span>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </SectionCard>

                        <SectionCard title="Match history" subtitle={`${completedFixtures.size} completed`} bodyClassName="p-0" className="lg:col-span-2">
                            {matches.filter((match) => String(match.status || "").toLowerCase() === "completed").length === 0 ? (
                            <p className="px-4 py-10 text-center text-[12.5px] text-muted-foreground">No matches yet.</p>
                        ) : (
                            <ul className="divide-y divide-border/50">
                                    {matches.filter((match) => String(match.status || "").toLowerCase() === "completed").map((m) => (
                                    <li key={m.id}>
                                        <Link to="/room/$code/match/$matchId" params={{ code, matchId: m.id }} className="block px-4 py-3 transition hover:bg-secondary/40">
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-[12.5px] font-medium">Match {m.match_number} · {m.format}</p>
                                                <span className="text-[10.5px] uppercase tracking-wider text-muted-foreground">{m.team_a_name} v {m.team_b_name}</span>
                                            </div>
                                            <p className="mt-1 text-[12px] text-primary">{m.result_text}</p>
                                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                                                {m.innings1_runs}/{m.innings1_wickets} vs {m.innings2_runs}/{m.innings2_wickets} · POTM {m.player_of_match_name || "—"}
                                            </p>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </SectionCard>
                    </div>
                </div>
            )}
        </div>
    );
}