import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { Component, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
    Activity, AlertTriangle, ArrowLeft, ArrowRight, Coins, Gavel, Info, Loader2, Pause, Play, Square, Timer, Trophy, Users,
} from "lucide-react";
import {
    finalizeAuction, joinRoom, leaveRoom, nominatePlayer, pauseAuction, placeBid, requestBidderHold, resumeAuction, setBidderHold, settleLot, simulateRoomMatch, skipOrUnsoldPlayer, startAuction, startUnsoldRound, submitSealedBid,
} from "@/lib/server-fns";
import { useCountdown, useRoomState } from "@/hooks/useRoomState";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { StatusPill } from "@/components/common/Badges";
import { PlayerLotCard } from "@/components/auction/PlayerLotCard";
import { BidConsole } from "@/components/auction/BidConsole";
import { BidSummaryCards } from "@/components/auction/BidSummaryCards";
import { getRoomBidIncrement } from "@/lib/bid-rules";
import { getLeadershipDeadline } from "@/lib/auction-calculations";
import { TeamBoard } from "@/components/auction/TeamBoard";
import { LiveAuctionAssistant } from "@/components/auction/LiveAuctionAssistant";
import { QueuePanel } from "@/components/auction/QueuePanel";
import { EventLog, BidFeed } from "@/components/auction/EventLog";
import { LobbyPanel } from "@/components/auction/LobbyPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
    AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// Isolate optional room widgets so a rendering fault in analytics or a side panel
// cannot take down the live auction route and hide the bidding controls.
class RoomWidgetBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { failed: false };
    }
    static getDerivedStateFromError() {
        return { failed: true };
    }
    componentDidCatch(error) {
        // Keep the error visible in the browser console for diagnosis without
        // exposing minified stack traces to auction participants.
        console.error(`Auction room widget failed: ${this.props.name || "widget"}`, error);
    }
    render() {
        if (this.state.failed) {
            return <div className="rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
                {this.props.fallback || "This panel is temporarily unavailable. The auction can continue."}
            </div>;
        }
        return this.props.children;
    }
}

function formatIndianCurrency(value) {
    const amount = Number.isSafeInteger(Number(value)) ? Number(value) : 0;
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);
}

export const Route = createFileRoute("/_authed/room/$code")({
    head: () => ({ meta: [{ title: "Auction room — Cricket Auction Arena" }] }),
    component: RoomPage,
});

function RoomPage() {
    return <RoomWidgetBoundary name="auction room" fallback="The auction room encountered a rendering error. Reload this page; your auction data remains saved on the server."><RoomPageContent /></RoomWidgetBoundary>;
}

function RoomPageContent() {
    const { code } = Route.useParams();
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const { state, error, loading, refresh, serverOffset } = useRoomState(code);
    const [busy, setBusy] = useState("");
    const [forceConfirmOpen, setForceConfirmOpen] = useState(false);
    const automaticRun = useRef(false);

    useEffect(() => {
        if (!error || (!error.toLowerCase().includes("deleted") && !error.toLowerCase().includes("removed") && !error.toLowerCase().includes("terminated"))) return;
        toast.error(error);
        const timer = setTimeout(() => navigate({ to: "/dashboard", replace: true }), 2500);
        return () => clearTimeout(timer);
    }, [error, navigate]);

    const start = useServerFn(startAuction);
    const nominate = useServerFn(nominatePlayer);
    const bid = useServerFn(placeBid);
    const sealed = useServerFn(submitSealedBid);
    const pause = useServerFn(pauseAuction);
    const resume = useServerFn(resumeAuction);
    const finalize = useServerFn(finalizeAuction);
    const settle = useServerFn(settleLot);
    const hold = useServerFn(setBidderHold);
    const requestHold = useServerFn(requestBidderHold);
    const startUnsold = useServerFn(startUnsoldRound);
    const skipOrUnsold = useServerFn(skipOrUnsoldPlayer);
    const leave = useServerFn(leaveRoom);
    const simulate = useServerFn(simulateRoomMatch);

    useEffect(() => {
        const room = state?.room;
        const canAutomaticallyRun = (state?.me && !state.me.is_spectator && state.me.participant_role !== "spectator") || state?.isHost;
        if (!room || !canAutomaticallyRun || !["AUCTION_COMPLETED", "MATCH_SIMULATION"].includes(room.status)) return undefined;

        const runNextFixture = async () => {
            if (room.status !== "MATCH_SIMULATION" && Date.now() < getLeadershipDeadline(room)) return;
            if (automaticRun.current) return;
            automaticRun.current = true;
            try {
                const result = await simulate({ data: { roomCode: code, automatic: true } });
                if (!result.ok && result.code !== "LEADERSHIP_SELECTION_OPEN") {
                    toast.error(result.error || "Automatic tournament simulation failed.");
                }
                await refresh();
            } catch (e) {
                toast.error(e.message || "Automatic tournament simulation failed.");
            } finally {
                automaticRun.current = false;
            }
        };
        const timer = setInterval(runNextFixture, 2000);
        runNextFixture();
        return () => clearInterval(timer);
    }, [code, refresh, simulate, state?.isHost, state?.me, state?.room?.ended_at, state?.room?.leadership_deadline_at, state?.room?.status]);

    if (loading) {
        return <div className="space-y-3"><Skeleton className="h-14 rounded-xl" /><div className="grid gap-3 lg:grid-cols-3"><Skeleton className="h-80 rounded-xl" /><Skeleton className="h-80 rounded-xl lg:col-span-2" /></div></div>;
    }
    if (error && !state) {
        return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;
    }
    if (!state?.room) return null;
    if (pathname !== `/room/${code}`) return <Outlet />;

    const { room, participants, me, isHost, isSuperAdmin, canEnd, canForceEnd, lot, queue, mySquad, events, analyticsData, poolStats, mySealedBid, nextMinBid, maxBid, highestBidder } = state;
    const isMember = state.isMember;

    const runBid = async (amount, idempotencyKey, allIn = false, customBid = false, expectedCurrentBid) => {
        try {
            const res = await bid({ data: { roomCode: code, amount, idempotencyKey, allIn, customBid, expectedCurrentBid } });
            if (res && res.ok === false) {
                toast.error(res.error || "Bid rejected. Refreshing the latest auction state.");
                await refresh();
                return res;
            }
            toast.success(`Bid ₹${res?.acceptedAmount ?? amount} accepted`);
            await refresh();
            return res;
        } catch (e) {
            toast.error(e.message || "Bid request failed. Refreshing the latest auction state.");
            await refresh();
            return null;
        }
    };

    const run = async (key, fn, success) => {
        setBusy(key);
        try {
            const res = await fn();
            if (res && res.ok === false) toast.error(res.error || "That did not work.");
            else if (success) toast.success(typeof success === "function" ? success(res) : success);
            await refresh();
            return res;
        } catch (e) {
            toast.error(e.message || "Request failed.");
        } finally {
            setBusy("");
        }
    };

    const handleFinalize = async () => {
        if (isSuperAdmin) {
            setForceConfirmOpen(true);
            return null;
        }
        if (!confirm(`Complete auction ${room.name}? Normal squad and player-pool validations will be enforced.`)) return null;
        return executeFinalize();
    };

    const executeFinalize = async () => {
        setForceConfirmOpen(false);
        setBusy("finalize");
        try {
            const result = await finalize({ data: { roomCode: code } });
            if (result?.code === "UNSOLD_ROUND_AVAILABLE") {
                const teamSummary = (result.incompleteTeams || []).map((team) => `${team.team}: ${team.count}/${team.required} (need ${team.missing})`).join("\n");
                const accepted = confirm(`${result.error}\n\n${teamSummary}\n\nConduct Unsold Auction for ${result.unsoldCount} unsold players?`);
                if (accepted) {
                    const started = await startUnsold({ data: { roomCode: code } });
                    if (started?.ok === false) toast.error(started.error || "Could not start the unsold auction.");
                    else toast.success(`Unsold auction started with ${started.count} players.`);
                }
            } else if (result?.ok === false) {
                toast.error(result.error || (isSuperAdmin ? "Could not force-end the auction." : "Could not complete the auction."));
            } else {
                toast.success(result?.wasForceEnded ? "Auction force-ended successfully." : "Auction completed successfully.");
            }
            await refresh();
            return result;
        } catch (error) {
            toast.error(error.message || "Could not force-end the auction.");
            await refresh();
            return null;
        } finally {
            setBusy("");
        }
    };

    const forceMinimum = Number(room.min_squad_size || room.squad_size || 0);
    const forceIncompleteTeams = (participants || []).filter((team) =>
        !team.is_spectator && team.participant_role !== "spectator" && Number(team.players_count || 0) < forceMinimum,
    );

    return (
        <>
            <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/70 bg-card/50 px-4 py-3">
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="font-display text-lg font-semibold tracking-tight">{room.name}</h1>
                        <StatusPill status={room.status} />
                    </div>
                    <p className="mt-0.5 text-[11.5px] uppercase tracking-wider text-muted-foreground">
                        Generic cricket auction · {room.auction_type} bidding
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-muted-foreground">
                    <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {(room.bidder_count || participants.filter((p) => p.participant_role !== "spectator" && !p.is_spectator).length)}/{room.max_bidders} bidders · {(room.spectator_count || participants.filter((p) => p.participant_role === "spectator" || p.is_spectator).length)} spectators</span>
                    <span className="flex items-center gap-1"><Coins className="h-3.5 w-3.5" /> {room.purse_limit} credits</span>
                    <Link to="/rooms" className="flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[10px] text-muted-foreground transition hover:text-foreground" aria-label="Back to auctions">
                        <ArrowLeft className="h-3 w-3" /> Auctions
                    </Link>
                    <span className="flex items-center gap-1.5 font-mono tracking-widest">
                        {room.status === "AUCTION_LIVE" ? <span className="h-2 w-2 rounded-full bg-primary shadow-[0_0_10px_hsl(var(--primary)/0.75)]" /> : null}
                        {room.status === "AUCTION_LIVE" ? "LIVE" : room.room_code}
                    </span>
                    <span className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                        Player {Math.min(Number(poolStats?.total || 0), Number(lot?.nomination_order || (Number(room.sold_count || 0) + Number(room.unsold_count || 0) + (room.current_lot_key ? 1 : 0))))} of {poolStats?.total || room.pool_size || 0}
                    </span>
                    <span title="Auction rules, timing, and bidding are controlled by the auction host." className="grid h-6 w-6 place-items-center rounded-full border border-border/60 text-muted-foreground">
                        <Info className="h-3 w-3" />
                    </span>
                </div>
            </div>

            {!isMember ? (
                <JoinCard code={code} room={room} onJoined={refresh} />
            ) : ["WAITING", "READY"].includes(room.status) ? (
                <LobbyPanel
                    room={room}
                    participants={participants}
                    me={me}
                    isHost={isHost}
                    canForceEnd={canForceEnd}
                    canEnd={canEnd}
                    busy={!!busy}
                    onStart={() => run("start", () => start({ data: { roomCode: code } }), "Auction started")}
                    onForceEnd={handleFinalize}
                    onLeave={() => run("leave", () => leave({ data: { roomCode: code } }), "Left the room")}
                />
            ) : ["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"].includes(room.status) ? (
                <AuctionView
                    room={room} participants={participants} me={me} isHost={isHost} canEnd={canEnd} canForceEnd={canForceEnd} lot={lot} queue={queue} mySquad={mySquad} highestBidder={highestBidder}
                    events={events} analyticsData={analyticsData} poolStats={poolStats} mySealedBid={mySealedBid} nextMinBid={nextMinBid} maxBid={maxBid}
                    serverOffset={serverOffset} onRefresh={refresh}
                    busy={busy} code={code}
                    onNominate={(key) => run("nominate", () => nominate({ data: { roomCode: code, playerKey: key } }))}
                    onBid={runBid}
                    onSealedBid={(amount) => run("sealed", () => sealed({ data: { roomCode: code, amount } }), "Sealed bid locked in")}
                    onPause={() => run("pause", () => pause({ data: { roomCode: code } }), "Auction paused")}
                    onResume={() => run("resume", () => resume({ data: { roomCode: code } }), "Auction resumed")}
                    onUseHold={() => run("use-hold", () => requestHold({ data: { roomCode: code } }), "Auction hold started")}
                    onStartUnsold={(selectedPlayerIds = []) => run("unsold-round", () => startUnsold({ data: { roomCode: code, selectedPlayerIds } }), "Unsold round started")}
                    onSettle={() => run("settle", () => settle({ data: { roomCode: code } }))}
                    onSkip={(markUnsold) => run("skip", () => skipOrUnsold({ data: { roomCode: code, markUnsold } }), markUnsold ? "Player marked unsold" : "Player skipped")}
                    onFinalize={handleFinalize}
                    onHold={(participantId, held) => run("hold", () => hold({ data: { roomCode: code, participantId, held, reason: held ? "Bidding held by Host" : "" } }), held ? "Bidder held" : "Bidder released")}
                />
            ) : (
                <CompletedView room={room} participants={participants} isHost={isHost} poolStats={poolStats} analyticsData={analyticsData} code={code} busy={busy} onStartUnsold={(selectedPlayerIds) => run("unsold-round", () => startUnsold({ data: { roomCode: code, selectedPlayerIds } }), "Unsold round started")} onNominate={(playerKey) => run("nominate", () => nominate({ data: { roomCode: code, playerKey } }))} onFinalize={handleFinalize} />
            )}
            <AlertDialog open={forceConfirmOpen} onOpenChange={setForceConfirmOpen}>
                <AlertDialogContent className="max-w-xl border-destructive/30 bg-card">
                    <AlertDialogHeader>
                        <div className="mb-1 flex items-center gap-2 text-destructive"><AlertTriangle className="h-5 w-5"/><span className="text-[10px] font-bold tracking-[0.18em]">SUPER ADMIN OVERRIDE</span></div>
                        <AlertDialogTitle className="text-xl">Force End Auction</AlertDialogTitle>
                        <AlertDialogDescription>Confirm the administrative termination of this auction. This action immediately stops bidding and bypasses minimum squad-size requirements.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/70 bg-background/45 p-3 text-[11px] sm:grid-cols-3">
                        {[["Auction", room.name], ["Auction ID", room.id], ["Original host", room.host_name || room.created_by_display_name || room.created_by || "Unknown"], ["Status", room.status], ["Teams", participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator").length], ["Registered players", poolStats?.total ?? room.pool_size ?? 0], ["Sold", room.sold_count || 0], ["Unsold", poolStats?.unsold || room.unsold_count || 0], ["Minimum / team", room.min_squad_size || room.squad_size || 0]].map(([label, value]) => <div key={label} className="min-w-0"><p className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</p><p className="mt-0.5 truncate font-semibold">{value}</p></div>)}
                    </div>
                    <div className="rounded-xl border border-border/70 bg-background/35 p-3">
                        <div className="flex items-center justify-between gap-2 text-[10px]"><span className="font-semibold uppercase tracking-wider text-muted-foreground">Incomplete teams</span><span className="font-bold text-destructive">{forceIncompleteTeams.length} below minimum</span></div>
                        {forceIncompleteTeams.length ? <ul className="mt-2 grid gap-1 sm:grid-cols-2">{forceIncompleteTeams.map((team) => <li key={team.id} className="flex justify-between gap-3 rounded-md bg-destructive/5 px-2 py-1.5 text-[10.5px]"><span className="truncate">{team.team_name || team.display_name || "Team"}</span><strong className="num shrink-0 text-destructive">{team.players_count || 0}/{forceMinimum}</strong></li>)}</ul> : <p className="mt-1 text-[10.5px] text-muted-foreground">All registered teams currently meet the minimum.</p>}
                    </div>
                    <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-3 text-[11.5px] leading-relaxed">
                        <p className="font-semibold text-destructive">Force completion bypasses team minimums.</p>
                        <p className="mt-1 text-muted-foreground">Teams may have fewer than five players or zero players. The auction will stop accepting bids and be marked completed. Existing sold-player assignments, purse transactions and bidding history will be preserved. Eligible unsold players will remain available for re-auction.</p>
                    </div>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={!!busy}>Cancel</AlertDialogCancel>
                        <AlertDialogAction disabled={!!busy} className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={(event) => { event.preventDefault(); executeFinalize(); }}>{busy === "finalize" ? "Ending auction…" : "Force End Auction"}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    );
}

function AuctionView({
    room, participants, me, isHost, canEnd, canForceEnd, lot, queue, mySquad, events, analyticsData, poolStats, mySealedBid, nextMinBid, maxBid, highestBidder, busy, code,
    serverOffset, onRefresh, onNominate, onBid, onSealedBid, onPause, onResume, onUseHold, onStartUnsold, onSettle, onSkip, onFinalize, onHold,
}) {
    const timerRemaining = useCountdown(room.lot_ends_at || 0, serverOffset);
    const holdRemaining = useCountdown(room.hold_ends_at || 0, serverOffset);
    const bidderHoldActive = Number(room.hold_ends_at || 0) > Date.now() + Number(serverOffset || 0);
    const remaining = bidderHoldActive ? Math.max(0, Number(room.paused_remaining || 0)) : timerRemaining;
    const isLive = room.status === "AUCTION_LIVE";
    const openLot = ["live", "sealed"].includes(room.current_lot_status);
    const myTeam = me?.team_name || "Spectator";
    const purseSummary = me && me.participant_role !== "spectator" && !me.is_spectator
        ? {
            remaining: me.purse_remaining || 0,
            maximum: maxBid || 0,
            playersNeeded: Math.max(0, Number(room.min_squad_size || room.squad_size) - (me.players_count || 0)),
        }
        : null;
    const availablePoolCount = useMemo(
        () => (analyticsData?.playerPool || []).filter((player) =>
            player.status === "available"
            && Number(player.auction_round || 1) === Math.max(1, Number(room.auction_round || 1))
            && player.player_key !== room.current_lot_key,
        ).length,
        [analyticsData?.playerPool, room.auction_round, room.current_lot_key],
    );

    return (
        <div className="space-y-4">
            {bidderHoldActive || room.status === "AUCTION_HELD" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-[12.5px] text-accent">
                    <span>Current player bidding is on hold by {room.active_hold_by || "a bidder"}. The rest of the auction room remains active.</span>
                    <strong className="num">Resuming in {Math.ceil(holdRemaining / 1000)}s</strong>
                </div>
            ) : room.status === "AUCTION_PAUSED" ? (
                <div className="rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-[12.5px] text-accent">Auction paused by the Host. The countdown is frozen until the Host resumes.</div>
            ) : null}
            <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,230px)_minmax(0,1fr)_minmax(0,280px)]">
                <div className="order-3 min-w-0 space-y-3 lg:order-1">
                    <SectionCard title="Pool" bodyClassName="p-0">
                        <div className="grid grid-cols-3 divide-x divide-border/50 text-center">
                            <div className="py-2"><p className="num text-[15px] font-semibold">{poolStats?.available ?? 0}</p><p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Left</p></div>
                            <div className="py-2"><p className="num text-[15px] font-semibold text-primary">{poolStats?.sold ?? 0}</p><p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Sold</p></div>
                            <div className="py-2"><p className="num text-[15px] font-semibold text-destructive">{poolStats?.unsold ?? 0}</p><p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Unsold</p></div>
                        </div>
                    </SectionCard>
                    <div className="overflow-hidden rounded-xl border border-border/70 bg-card/50">
                        <RoomWidgetBoundary name="player queue"><QueuePanel queue={queue} isHost={isHost} busy={!!busy} onNominate={onNominate} currentKey={room.current_lot_key} /></RoomWidgetBoundary>
                    </div>
                </div>

                <div className="order-1 min-w-0 space-y-3 lg:order-2">
                    <RoomWidgetBoundary name="player bidding panel" fallback="The player bidding panel could not render. Refresh the room to restore it.">
                        <BidSummaryCards room={room} highestBidder={highestBidder} />
                        <PlayerLotCard player={openLot || room.current_lot_status === "settled" ? lot : null} compact />
                        {openLot ? (
                            <BidConsole
                                room={room} me={me} maxBid={maxBid} nextMin={nextMinBid} remaining={remaining} purseSummary={purseSummary}
                                onBid={onBid} onSealedBid={onSealedBid} onUseHold={onUseHold} mySealedBid={mySealedBid}
                                busy={!!busy} isLive={isLive}
                            />
                        ) : null}
                    </RoomWidgetBoundary>
                </div>

                <div className="order-2 min-w-0 space-y-3 lg:order-3">
                    <SectionCard title="Teams" bodyClassName="p-2">
                        <RoomWidgetBoundary name="team board"><TeamBoard participants={participants} room={room} meId={me?.id} isHost={isHost} onHold={onHold} squadRows={analyticsData?.teamSquads || []} availablePoolCount={availablePoolCount} myMaxBid={maxBid} /></RoomWidgetBoundary>
                    </SectionCard>
                    <SectionCard title={room.auction_type === "sealed" ? "Reveal" : "Bid feed"} bodyClassName="p-2">
                        <RoomWidgetBoundary name="bid feed"><BidFeed room={room} /></RoomWidgetBoundary>
                    </SectionCard>
                </div>
            </div>

            {isHost ? (
                <section className="rounded-xl border border-primary/25 bg-primary/[0.03] p-3">
                    <div className="mb-2">
                        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em]">Auctioneer controls</h2>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {openLot ? "Manage the current player before nominating another." : "Choose a random available player or manage the auction."}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="default" className="gap-1.5" disabled={!!busy || !isLive || openLot || availablePoolCount === 0} onClick={() => onNominate("")}>
                            <Gavel className="h-3.5 w-3.5" /> Pick random player
                        </Button>
                        {isLive ? (
                            <>
                                <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={onPause}>
                                    <Pause className="h-3.5 w-3.5" /> Pause auction
                                </Button>
                                {bidderHoldActive ? (
                                    <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={onResume}>
                                        <Play className="h-3.5 w-3.5" /> Cancel bidder hold
                                    </Button>
                                ) : null}
                            </>
                        ) : (
                            <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={onResume}>
                                <Play className="h-3.5 w-3.5" /> {room.status === "AUCTION_HELD" ? "Release hold" : "Resume"}
                            </Button>
                        )}
                        {openLot && isLive && remaining <= 0 ? (
                            <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={onSettle}>
                                <Timer className="h-3.5 w-3.5" /> Close lot
                            </Button>
                        ) : null}
                        {openLot && isLive ? (
                            <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => {
                                if (confirm("Mark this player unsold and move to the next player?")) onSkip(true);
                            }}>
                                <Square className="h-3.5 w-3.5" /> Mark unsold
                            </Button>
                        ) : null}
                        {!openLot && !queue?.length ? (
                            <span className="text-[10.5px] text-muted-foreground">No available players remain. Start the unsold round or end the auction.</span>
                        ) : null}
                        {canEnd ? (
                            <Button size="sm" variant="destructive" className="gap-1.5" disabled={!!busy} onClick={onFinalize}>
                                <Square className="h-3.5 w-3.5" /> {canForceEnd ? "Force end auction" : "End auction"}
                            </Button>
                        ) : null}
                        <Button asChild size="sm" variant="ghost" className="gap-1 text-[11.5px] sm:ml-auto">
                            <Link to="/room/$code/results" params={{ code }}>Results <ArrowRight className="h-3 w-3" /></Link>
                        </Button>
                    </div>
                </section>
            ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/50 px-3 py-2 text-[11.5px] text-muted-foreground">
                    <span>Your team: <span className="text-foreground">{myTeam}</span></span>
                    <Link to="/room/$code/results" params={{ code }} className="flex items-center gap-1 text-primary">Results <ArrowRight className="h-3 w-3" /></Link>
                </div>
            )}

            {isHost ? <UnsoldRoundPanel room={room} participants={participants} analyticsData={analyticsData} poolStats={poolStats} onNominate={onNominate} onStartUnsold={onStartUnsold} onFinalize={onFinalize} busy={busy} /> : null}
            <LiveAuctionAssistant room={room} participants={participants} analyticsData={analyticsData} poolStats={poolStats} me={me} maxBid={maxBid} availablePoolCount={availablePoolCount} onRefresh={onRefresh} />

            <div className="grid gap-3 lg:grid-cols-2">
                <SectionCard title="Auction log" bodyClassName="p-2">
                    <EventLog events={events} />
                </SectionCard>
                <SectionCard title="My squad" subtitle={`${mySquad?.length || 0} bought · minimum ${room.min_squad_size || room.squad_size} · maximum ${room.max_squad_size || room.squad_size}`} bodyClassName="p-0">
                    {(mySquad || []).length === 0 ? (
                        <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">No players yet.</p>
                    ) : (
                        <ul className="divide-y divide-border/50">
                            {mySquad.map((s) => (
                                <li key={s.id} className="flex items-center justify-between px-4 py-2 text-[12.5px]">
                                    <span className="truncate">{s.player_name}</span>
                                    <span className="num text-muted-foreground">{s.purchase_price}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </SectionCard>
            </div>
        </div>
    );
}

function MiniStat({ label, value, accent }) {
    return (
        <div className="rounded-lg border border-border/70 bg-card/60 px-2.5 py-2">
            <p className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className={`num truncate text-[13px] font-semibold ${accent ? "text-accent" : ""}`}>{value}</p>
        </div>
    );
}

function UnsoldRoundPanel({ room, participants, analyticsData, poolStats, onNominate, onStartUnsold, onFinalize, busy }) {
    const [selectedIds, setSelectedIds] = useState([]);
    const [search, setSearch] = useState("");
    const [roleFilter, setRoleFilter] = useState("");
    const [countryFilter, setCountryFilter] = useState("");
    const [maxBasePrice, setMaxBasePrice] = useState("");
    const [sortBy, setSortBy] = useState("name");
    const teamSquads = analyticsData?.teamSquads || [];
    const playerPool = analyticsData?.playerPool || [];
    const teams = (participants || []).filter((participant) => !participant.is_spectator && participant.participant_role !== "spectator");
    const minimum = Number(room.min_squad_size || room.squad_size || 0);
    const maximum = Number(room.max_squad_size || room.squad_size || 0);
    const currentRound = Math.max(1, Number(room.auction_round || 1));
    const currentRoundPlayers = playerPool.filter((player) => Number(player.auction_round || 1) === currentRound);
    const eligible = currentRoundPlayers.filter((player) => player.status === "unsold" && !player.sold_to && !player.winning_participant_id);
    const currentRoundSold = Number(room.round_sold_counts?.[String(currentRound)] ?? currentRoundPlayers.filter((player) => player.status === "sold").length);
    const firstRoundSold = Number(room.unsold_round_started ? room.first_round_sold_count || 0 : room.sold_count || 0);
    const currentRoundRemaining = currentRoundPlayers.filter((player) => !["sold", "skipped"].includes(player.status));
    const currentRoundPending = currentRoundPlayers.filter((player) => ["available", "nominated"].includes(player.status));
    const teamRows = teams.map((team) => {
        const squad = teamSquads.find((entry) => entry.participant_id === team.id)?.players || [];
        return { team, count: squad.length, missing: Math.max(0, minimum - squad.length), slots: Math.max(0, maximum - squad.length) };
    });
    const incomplete = teamRows.filter((row) => row.missing > 0);
    const roleOptions = [...new Set(eligible.map((player) => player.playing_role).filter(Boolean))].sort();
    const countryOptions = [...new Set(eligible.map((player) => player.country || player.nationality).filter(Boolean))].sort();
    const filtered = eligible.filter((player) => {
        const country = player.country || player.nationality || "";
        const matchesSearch = `${player.full_name || ""} ${country} ${player.playing_role || ""}`.toLowerCase().includes(search.toLowerCase());
        const matchesRole = !roleFilter || player.playing_role === roleFilter;
        const matchesCountry = !countryFilter || country === countryFilter;
        const matchesPrice = !maxBasePrice || Number(player.base_price || 0) <= Number(maxBasePrice);
        return matchesSearch && matchesRole && matchesCountry && matchesPrice;
    });
    const visiblePlayers = [...filtered].sort((a, b) => sortBy === "price" ? Number(a.base_price || 0) - Number(b.base_price || 0) : String(a.full_name || "").localeCompare(String(b.full_name || "")));
    const selectedCount = selectedIds.filter((id) => eligible.some((player) => player.id === id)).length;
    const toggle = (id, checked) => setSelectedIds((current) => checked ? [...new Set([...current, id])] : current.filter((value) => value !== id));
    const selectAll = () => setSelectedIds((current) => {
        const allIds = filtered.map((player) => player.id);
        return allIds.every((id) => current.includes(id)) ? current.filter((id) => !allIds.includes(id)) : [...new Set([...current, ...allIds])];
    });
    const canStartRound = eligible.length > 0 && (room.status === "AUCTION_COMPLETED" || currentRoundPending.length === 0) && !["live", "sealed", "settling"].includes(String(room.current_lot_status || "").toLowerCase());
    return (
        <SectionCard title="Unsold players & squad completion" subtitle={`Round ${currentRound} · select eligible players for the next bidding round`}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                <MiniStat label="Registered players" value={poolStats?.total ?? playerPool.length} />
                <MiniStat label="First-round sold" value={firstRoundSold} />
                <MiniStat label="Eligible unsold" value={eligible.length} />
                <MiniStat label={`Round ${currentRound} sold`} value={currentRoundSold} />
                <MiniStat label={`Round ${currentRound} remaining`} value={currentRoundRemaining.length} />
            </div>
            <div className="mt-3 overflow-x-auto rounded-lg border border-border/60">
                <table className="w-full min-w-[620px] text-left text-[11px]">
                    <thead className="bg-secondary/40 text-muted-foreground"><tr><th className="p-2">Team</th><th className="p-2">Squad</th><th className="p-2">Minimum needed</th><th className="p-2">Slots available</th><th className="p-2">Remaining purse</th><th className="p-2">Status</th></tr></thead>
                    <tbody>{teamRows.map(({ team, count, missing, slots }) => <tr key={team.id} className="border-t border-border/50"><td className="p-2 font-medium">{team.team_name || team.display_name}</td><td className="p-2 num">{count}/{maximum}</td><td className="p-2 num">{missing}</td><td className="p-2 num">{slots}</td><td className="p-2 num">{formatIndianCurrency(team.purse_remaining || 0)}</td><td className="p-2">{missing ? <span className="text-amber-600">Needs {missing}</span> : <span className="text-primary">Squad completed</span>}</td></tr>)}</tbody>
                </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-secondary px-2 py-1 text-[10px] font-semibold text-muted-foreground">Round {currentRound}</span>
                <span className="text-[10.5px] text-muted-foreground">{incomplete.length} teams pending minimum squad · {eligible.length} eligible unsold players</span>
                {room.status !== "AUCTION_COMPLETED" && currentRound > 1 && currentRoundPending.length === 0 && currentRoundRemaining.length ? <div className="mt-2 grid w-full gap-1 sm:grid-cols-2 lg:grid-cols-3">{currentRoundRemaining.map((player) => <div key={player.id} className="flex items-center justify-between gap-2 rounded border border-border/60 px-2 py-1.5"><span className="min-w-0 truncate text-[10px]">{player.full_name} · {player.status}</span>{["unsold", "available"].includes(player.status) ? <Button size="sm" variant="outline" disabled={!!busy || room.status !== "AUCTION_LIVE"} onClick={() => onNominate(player.player_key)}>Nominate</Button> : null}</div>)}</div> : null}
                {eligible.length > 0 ? (
                    <div className="mt-3 w-full rounded-lg border border-border/60 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div><p className="text-[12px] font-semibold">Select players for re-auction</p><p className="text-[10px] text-muted-foreground">Sold or assigned players are excluded automatically.</p></div>
                            <span className="rounded-md bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">{selectedCount} selected</span>
                        </div>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5"><Input aria-label="Search unsold players" placeholder="Search player" value={search} onChange={(event) => setSearch(event.target.value)} className="h-8 text-[11px]"/><select aria-label="Filter by role" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[11px]"><option value="">All roles</option>{roleOptions.map((role) => <option key={role} value={role}>{role}</option>)}</select><select aria-label="Filter by country" value={countryFilter} onChange={(event) => setCountryFilter(event.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[11px]"><option value="">All countries</option>{countryOptions.map((country) => <option key={country} value={country}>{country}</option>)}</select><Input aria-label="Maximum base price" type="number" min="0" placeholder="Max base price" value={maxBasePrice} onChange={(event) => setMaxBasePrice(event.target.value)} className="h-8 text-[11px]"/><select aria-label="Sort unsold players" value={sortBy} onChange={(event) => setSortBy(event.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-[11px]"><option value="name">Sort: name</option><option value="price">Sort: base price</option></select></div>
                        <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={selectAll}>Select / deselect visible</Button><Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear selection</Button></div>
                        <div className="mt-2 max-h-56 overflow-y-auto rounded-md border border-border/50">
                            {visiblePlayers.map((player) => <label key={player.id} className="flex cursor-pointer items-center gap-2 border-b border-border/40 px-2.5 py-2 text-[11px] last:border-0"><input type="checkbox" checked={selectedIds.includes(player.id)} onChange={(event) => toggle(player.id, event.target.checked)} disabled={!!busy}/><span className="min-w-0 flex-1 truncate font-medium">{player.full_name}<span className="ml-1 text-[9px] font-normal text-muted-foreground">UNSOLD · R{player.last_completed_round || currentRound}</span></span><span className="text-muted-foreground">{player.country || player.nationality || "—"}</span><span className="text-muted-foreground">{player.playing_role || "—"}</span><span className="num">₹{Number(player.base_price || 0).toLocaleString("en-IN")}</span></label>)}
                            {!filtered.length ? <p className="p-3 text-center text-[10px] text-muted-foreground">No matching unsold players.</p> : null}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-[10.5px] text-muted-foreground">{selectedCount} players selected for re-auction.</p><Button size="sm" disabled={!!busy || !selectedCount || !canStartRound || !["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_COMPLETED"].includes(room.status)} onClick={() => { if (confirm(`Start unsold round ${currentRound + 1} with ${selectedCount} selected players?`)) onStartUnsold(selectedIds.filter((id) => eligible.some((player) => player.id === id))); }}>Start unsold round {currentRound + 1}</Button></div>
                    </div>
                ) : null}
                {currentRound > 1 && incomplete.length && !eligible.length ? <Button size="sm" variant="outline" className="ml-auto" disabled={!!busy} onClick={onFinalize}>End unsold auction</Button> : null}
            </div>
        </SectionCard>
    );
}

function CompletedView({ room, participants, isHost, poolStats, analyticsData, code, busy, onStartUnsold, onNominate, onFinalize }) {
    const [now, setNow] = useState(Date.now());
    const availablePoolCount = (analyticsData?.playerPool || []).filter((player) => player.status === "available").length;
    const bidderCount = participants.filter((participant) => !participant.is_spectator && participant.participant_role !== "spectator").length;
    const expectedMatches = Number(room.tournament_expected_matches) || Math.floor(bidderCount * (bidderCount - 1) / 2);
    const completedMatches = Number(room.matches_played) || 0;
    const tournamentComplete = room.tournament_status === "COMPLETED" || room.status === "COMPLETED";
    const progress = expectedMatches ? Math.min(100, (completedMatches / expectedMatches) * 100) : 0;
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);
    const leadershipSeconds = Math.max(0, Math.ceil((getLeadershipDeadline(room) - now) / 1000));
    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-border/70 bg-gradient-to-br from-secondary/50 to-card p-6">
                <div className="flex items-center gap-2 text-primary"><Trophy className="h-5 w-5" /><p className="text-[11px] uppercase tracking-[0.16em]">Auction locked</p></div>
                <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight">{participants.length} squads · {poolStats?.sold || 0} players sold</h2>
                <p className="mt-1.5 text-[13px] text-muted-foreground">
                    {poolStats?.totalUnsold ?? poolStats?.unsold ?? 0} players went unsold during the auction.
                </p>
                {room.tournament_status === "LEADERSHIP_SELECTION" ? (
                    <p className="mt-3 flex items-center gap-2 text-[12px] font-medium text-accent">
                        <Timer className="h-4 w-4" />
                        {leadershipSeconds
                            ? `Captain and vice-captain selection closes in ${Math.floor(leadershipSeconds / 60)}:${String(leadershipSeconds % 60).padStart(2, "0")}.`
                            : "Selection closed. The tournament is starting automatically."}
                    </p>
                ) : null}
                <div className="mt-5 flex flex-wrap gap-2">
                    <Button asChild className="gap-1.5"><Link to="/room/$code/results" params={{ code }}>Auction results <ArrowRight className="h-4 w-4" /></Link></Button>
                    <Button asChild variant="outline" className="gap-1.5"><Link to="/room/$code/match" params={{ code }}><Activity className="h-4 w-4" /> Choose captains &amp; view progress</Link></Button>
                    <Button asChild variant="outline" className="gap-1.5"><Link to="/room/$code/points" params={{ code }}><Trophy className="h-4 w-4" /> Leaderboards</Link></Button>
                </div>
            </div>
            {room.tournament_status !== "NOT_STARTED" ? (
                <SectionCard
                    title={tournamentComplete ? "Tournament complete" : "Round-robin progress"}
                    subtitle={`${completedMatches} of ${expectedMatches} fixtures completed`}
                >
                    <div className="space-y-3">
                        <div className="h-2 overflow-hidden rounded-full bg-secondary">
                            <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${progress}%` }} />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                            <span className="text-muted-foreground">
                                {tournamentComplete ? "Final squad and bidder standings are ready." : "Captain selection and match simulations advance automatically."}
                            </span>
                            <Button asChild size="sm" variant="outline">
                                <Link to={tournamentComplete ? "/room/$code/points" : "/room/$code/match"} params={{ code }}>
                                    {tournamentComplete ? "View final leaderboards" : "Open live progress"}
                                </Link>
                            </Button>
                        </div>
                    </div>
                </SectionCard>
            ) : null}
            {isHost && (analyticsData?.playerPool || []).some((player) => player.status === "unsold" && !player.sold_to && !player.winning_participant_id) ? <UnsoldRoundPanel room={room} participants={participants} analyticsData={analyticsData} poolStats={poolStats} onNominate={onNominate} onStartUnsold={onStartUnsold} onFinalize={onFinalize} busy={busy} /> : null}
            <SectionCard title="Teams" bodyClassName="p-2">
                <TeamBoard participants={participants} room={room} meId={null} squadRows={analyticsData?.teamSquads || []} availablePoolCount={availablePoolCount} />
            </SectionCard>
        </div>
    );
}

function JoinCard({ code, room, onJoined }) {
    const join = useServerFn(joinRoom);
    const [teamName, setTeamName] = useState("");
    const [role, setRole] = useState("bidder");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const navigate = useNavigate();
    const full = (room.bidder_count || room.participant_count || 0) >= room.max_bidders;
    const started = !["WAITING", "READY"].includes(room.status);

    const submit = async () => {
        setError("");
        if (role === "bidder" && teamName.trim().length < 2) { setError("Enter a team name."); return; }
        setBusy(true);
        try {
            const res = await join({ data: { roomCode: code, teamName: role === "bidder" ? teamName.trim() : "Spectator", role } });
            if (!res.ok) { setError(res.error || "Could not join."); return; }
            await onJoined();
            navigate({ to: "/room/$code", params: { code: res.roomCode } });
        } catch (e) {
            setError(e.message || "Could not join.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="mx-auto max-w-md">
            <SectionCard title="Join this room">
                <div className="space-y-3">
                    {started || full ? (
                        <div className="flex gap-2 rounded-lg border border-accent/40 bg-accent/10 p-3 text-[12.5px] text-accent">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            {full ? "This room is full for bidders." : "This auction has already started."} Spectators can still join.
                        </div>
                    ) : null}
                    <div className="grid grid-cols-2 gap-2">
                        {["bidder", "spectator"].map((option) => (
                            <button key={option} type="button" onClick={() => setRole(option)} className={`rounded-lg border px-3 py-2 text-[12.5px] font-medium capitalize ${role === option ? "border-primary/50 bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{option}</button>
                        ))}
                    </div>
                    {role === "bidder" ? <Input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="Your team name" /> : null}
                    {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
                    <Button className="w-full" disabled={busy || (role === "bidder" && (started || full))} onClick={submit}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Join room"}
                    </Button>
                </div>
            </SectionCard>
        </div>
    );
}