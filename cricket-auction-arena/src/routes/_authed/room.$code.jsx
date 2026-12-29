import { createFileRoute, Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { Component, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
    Activity, AlertTriangle, ArrowRight, Coins, Gavel, Loader2, Pause, Play, RotateCcw, Square, Timer, Trophy, Users,
} from "lucide-react";
import {
    finalizeAuction, joinRoom, leaveRoom, nominatePlayer, pauseAuction, placeBid, requestBidderHold, resumeAuction, setBidderHold, settleLot, skipOrUnsoldPlayer, startAuction, startUnsoldRound, submitSealedBid,
} from "@/lib/server-fns";
import { useCountdown, useRoomState } from "@/hooks/useRoomState";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { StatusPill } from "@/components/common/Badges";
import { PlayerLotCard } from "@/components/auction/PlayerLotCard";
import { BidSummaryCards } from "@/components/auction/BidSummaryCards";
import { BidConsole } from "@/components/auction/BidConsole";
import { getRoomBidIncrement } from "@/lib/bid-rules";
import { TeamBoard } from "@/components/auction/TeamBoard";
import { LiveAnalytics } from "@/components/auction/LiveAnalytics";
import { QueuePanel } from "@/components/auction/QueuePanel";
import { EventLog, BidFeed } from "@/components/auction/EventLog";
import { LobbyPanel } from "@/components/auction/LobbyPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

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
    const useHold = useServerFn(requestBidderHold);
    const startUnsold = useServerFn(startUnsoldRound);
    const skipOrUnsold = useServerFn(skipOrUnsoldPlayer);
    const leave = useServerFn(leaveRoom);

    if (loading) {
        return <div className="space-y-3"><Skeleton className="h-14 rounded-xl" /><div className="grid gap-3 lg:grid-cols-3"><Skeleton className="h-80 rounded-xl" /><Skeleton className="h-80 rounded-xl lg:col-span-2" /></div></div>;
    }
    if (error && !state) {
        return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;
    }
    if (!state?.room) return null;
    if (pathname !== `/room/${code}`) return <Outlet />;

    const { room, participants, highestBidder, me, isHost, canForceEnd, lot, queue, mySquad, events, analyticsData, poolStats, mySealedBid, nextMinBid, maxBid } = state;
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
                toast.error(result.error || "Auction completion validation failed.");
            } else {
                toast.success("Auction completed successfully.");
            }
            await refresh();
            return result;
        } catch (error) {
            toast.error(error.message || "Could not complete the auction.");
            await refresh();
            return null;
        } finally {
            setBusy("");
        }
    };

    return (
        <div>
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
                    <span className="flex items-center gap-1 font-mono tracking-widest">{room.room_code}</span>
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
                    busy={!!busy}
                    onStart={() => run("start", () => start({ data: { roomCode: code } }), "Auction started")}
                    onForceEnd={handleFinalize}
                    onLeave={() => run("leave", () => leave({ data: { roomCode: code } }), "Left the room")}
                />
            ) : ["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"].includes(room.status) ? (
                <AuctionView
                    room={room} participants={participants} highestBidder={highestBidder} me={me} isHost={isHost} canForceEnd={canForceEnd} lot={lot} queue={queue} mySquad={mySquad}
                    events={events} analyticsData={analyticsData} poolStats={poolStats} mySealedBid={mySealedBid} nextMinBid={nextMinBid} maxBid={maxBid}
                    serverOffset={serverOffset}
                    busy={busy} code={code}
                    onNominate={(key) => run("nominate", () => nominate({ data: { roomCode: code, playerKey: key } }))}
                    onBid={runBid}
                    onSealedBid={(amount) => run("sealed", () => sealed({ data: { roomCode: code, amount } }), "Sealed bid locked in")}
                    onPause={() => run("pause", () => pause({ data: { roomCode: code } }), "Auction paused")}
                    onResume={() => run("resume", () => resume({ data: { roomCode: code } }), "Auction resumed")}
                    onUseHold={() => run("use-hold", () => useHold({ data: { roomCode: code } }), "Auction hold started")}
                    onStartUnsold={() => run("unsold-round", () => startUnsold({ data: { roomCode: code } }), "Unsold round started")}
                    onSettle={() => run("settle", () => settle({ data: { roomCode: code } }))}
                    onSkip={(markUnsold) => run("skip", () => skipOrUnsold({ data: { roomCode: code, markUnsold } }), markUnsold ? "Player marked unsold" : "Player skipped")}
                    onFinalize={handleFinalize}
                    onHold={(participantId, held) => run("hold", () => hold({ data: { roomCode: code, participantId, held, reason: held ? "Bidding held by Host" : "" } }), held ? "Bidder held" : "Bidder released")}
                />
            ) : (
                <CompletedView room={room} participants={participants} isHost={isHost} poolStats={poolStats} code={code} />
            )}
        </div>
    );
}

function AuctionView({
    room, participants, highestBidder, me, isHost, canForceEnd, lot, queue, mySquad, events, analyticsData, poolStats, mySealedBid, nextMinBid, maxBid, busy, code,
    serverOffset, onNominate, onBid, onSealedBid, onPause, onResume, onUseHold, onStartUnsold, onSettle, onSkip, onFinalize, onHold,
}) {
    const timerRemaining = useCountdown(room.lot_ends_at || 0, serverOffset);
    const holdRemaining = useCountdown(room.hold_ends_at || 0, serverOffset);
    const bidderHoldActive = Number(room.hold_ends_at || 0) > Date.now() + Number(serverOffset || 0);
    const remaining = bidderHoldActive ? Math.max(0, Number(room.paused_remaining || 0)) : timerRemaining;
    const isLive = room.status === "AUCTION_LIVE";
    const openLot = ["live", "sealed"].includes(room.current_lot_status);
    const myTeam = me?.team_name || "Spectator";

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
            <div className="grid gap-4 lg:grid-cols-[230px_1fr_280px]">
                <div className="order-2 space-y-3 lg:order-1">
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

                <div className="order-1 space-y-3 lg:order-2">
                    {room.current_lot_status === "settled" && room.last_sold_name ? (
                        <div className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-[12.5px] ${room.last_sold_price ? "border-primary/40 bg-primary/10 text-primary" : "border-destructive/40 bg-destructive/10 text-destructive"}`}>
                            <Gavel className="h-4 w-4" />
                            {room.last_sold_price
                                ? `${room.last_sold_name} sold to ${room.last_sold_to} for ${room.last_sold_price}`
                                : `${room.last_sold_name} went unsold`}
                        </div>
                    ) : null}

                    {openLot ? <BidSummaryCards room={{ ...room, next_min_bid: nextMinBid }} highestBidder={highestBidder} /> : null}

                    <RoomWidgetBoundary name="player bidding panel" fallback="The player bidding panel could not render. Refresh the room to restore it."><PlayerLotCard player={openLot || room.current_lot_status === "settled" ? lot : null}>
                        {openLot ? (
                            <BidConsole
                                room={room} me={me} maxBid={maxBid} nextMin={nextMinBid} remaining={remaining}
                                onBid={onBid} onSealedBid={onSealedBid} onUseHold={onUseHold} mySealedBid={mySealedBid}
                                busy={!!busy} isLive={isLive}
                            />
                        ) : null}
                    </PlayerLotCard></RoomWidgetBoundary>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <MiniStat label="Base" value={formatIndianCurrency(room.current_lot_base || lot?.base_price)} />
                        <MiniStat label="High bid" value={formatIndianCurrency(room.current_high_bid)} accent />
                        <MiniStat label="Bidder" value={room.current_high_bidder_name || "—"} />
                        <MiniStat label={room.auction_type === "sealed" ? "Sealed in" : "Bids"} value={room.auction_type === "sealed" ? room.sealed_bid_count || 0 : room.bid_count || 0} />
                    </div>
                    <RoomWidgetBoundary name="live analytics"><LiveAnalytics room={room} participants={participants} poolStats={poolStats} events={events || []} analyticsData={analyticsData} /></RoomWidgetBoundary>

                    {me && me.participant_role !== "spectator" && !me.is_spectator ? (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                            <MiniStat label="Starting purse" value={formatIndianCurrency(me.purse_total || room.purse_limit)} />
                            <MiniStat label="Spent" value={formatIndianCurrency(me.purse_spent || 0)} />
                            <MiniStat label="Remaining" value={formatIndianCurrency(me.purse_remaining || 0)} accent />
                            <MiniStat label="Maximum bid" value={formatIndianCurrency(maxBid || 0)} />
                            <MiniStat label="Slots left" value={Math.max(0, Number(room.max_squad_size || room.squad_size) - (me.players_count || 0))} />
                        </div>
                    ) : null}

                    {isHost && !openLot && !(queue || []).length && Number(poolStats?.available || 0) === 0 ? (
                        <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
                            <p className="text-xs font-semibold tracking-wide text-primary">
                                {Number(room.auction_round || 1) === 1 ? "MAIN AUCTION COMPLETED" : `UNSOLD ROUND ${Number(room.auction_round || 1) - 1} COMPLETED`}
                            </p>
                            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                                <MiniStat label="Total players" value={poolStats?.total ?? 0} />
                                <MiniStat label="Sold" value={poolStats?.sold ?? 0} />
                                <MiniStat label="Still unsold" value={poolStats?.unsold ?? 0} />
                                <MiniStat label="Teams" value={(participants || []).filter((p) => !p.is_spectator && p.participant_role !== "spectator").length} />
                            </div>
                            <div className="mt-3 space-y-1.5">
                                {(participants || []).filter((p) => !p.is_spectator && p.participant_role !== "spectator").map((team) => (
                                    <div key={team.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                        <span className="font-medium text-foreground">{team.team_name || team.display_name}</span>
                                        <span>Spent {formatIndianCurrency(team.purse_spent || 0)} · Remaining {formatIndianCurrency(team.purse_remaining ?? team.purse_total ?? room.purse_limit ?? 0)}</span>
                                    </div>
                                ))}
                            </div>
                            {Number(room.auction_round || 1) === 1 ? <p className="mt-3 text-[11px] text-muted-foreground">The main player pool is exhausted. Remaining unsold players can enter a separate auction round.</p> : null}
                        </div>
                    ) : null}

                    {isHost ? (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-card/50 px-3 py-2">
                            <span className="text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">Auctioner controls</span>
                            <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy || !isLive || openLot} onClick={() => onNominate("")}>
                                <Gavel className="h-3.5 w-3.5" /> Nominate next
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
                            {!openLot && !queue?.length && isLive && (poolStats?.unsold || 0) > 0 ? (
                                <Button size="sm" variant="outline" className="gap-1.5" disabled={!!busy} onClick={() => {
                                    if (confirm(`Start the next unsold auction round for ${poolStats.unsold} remaining players?`)) onStartUnsold();
                                }}>
                                    <RotateCcw className="h-3.5 w-3.5" /> {Number(room.auction_round || 1) === 1 ? "START UNSOLD PLAYER AUCTION" : `Start unsold round ${Number(room.auction_round || 1) + 1}`} ({poolStats.unsold})
                                </Button>
                            ) : null}
                            {!openLot && !queue?.length ? (
                                <span className="text-[10.5px] text-muted-foreground">No available players remain. Start the unsold round or end the auction.</span>
                            ) : null}
                            {canForceEnd ? (
                                <Button size="sm" variant="destructive" className="gap-1.5" disabled={!!busy} onClick={() => {
                                    if (confirm("End this auction immediately? Incomplete squads and remaining player statuses will be preserved.")) onFinalize();
                                }}>
                                    <Square className="h-3.5 w-3.5" /> End auction
                                </Button>
                            ) : null}
                            <Button asChild size="sm" variant="ghost" className="ml-auto gap-1 text-[11.5px]">
                                <Link to="/room/$code/results" params={{ code }}>Results <ArrowRight className="h-3 w-3" /></Link>
                            </Button>
                        </div>
                    ) : (
                        <div className="flex items-center justify-between rounded-xl border border-border/70 bg-card/50 px-3 py-2 text-[11.5px] text-muted-foreground">
                            <span>Your team: <span className="text-foreground">{myTeam}</span></span>
                            <Link to="/room/$code/results" params={{ code }} className="flex items-center gap-1 text-primary">Results <ArrowRight className="h-3 w-3" /></Link>
                        </div>
                    )}
                </div>

                <div className="order-3 space-y-3">
                    <SectionCard title="Teams" bodyClassName="p-2">
                        <RoomWidgetBoundary name="team board"><TeamBoard participants={participants} room={room} meId={me?.id} isHost={isHost} onHold={onHold} /></RoomWidgetBoundary>
                    </SectionCard>
                    <SectionCard title={room.auction_type === "sealed" ? "Reveal" : "Bid feed"} bodyClassName="p-2">
                        <RoomWidgetBoundary name="bid feed"><BidFeed room={room} /></RoomWidgetBoundary>
                    </SectionCard>
                </div>
            </div>

            {isHost ? <UnsoldRoundPanel room={room} participants={participants} analyticsData={analyticsData} poolStats={poolStats} onNominate={onNominate} onFinalize={onFinalize} busy={busy} /> : null}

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

function UnsoldRoundPanel({ room, participants, analyticsData, poolStats, onNominate, onFinalize, busy }) {
    const teamSquads = analyticsData?.teamSquads || [];
    const playerPool = analyticsData?.playerPool || [];
    const teams = (participants || []).filter((participant) => !participant.is_spectator && participant.participant_role !== "spectator");
    const minimum = Number(room.min_squad_size || room.squad_size || 0);
    const maximum = Number(room.max_squad_size || room.squad_size || 0);
    const unsold = playerPool.filter((player) => player.status === "unsold");
    const secondRoundPlayers = playerPool.filter((player) => Number(player.auction_round || 1) >= 2);
    const secondRoundSold = Number(room.second_round_sold_count || secondRoundPlayers.filter((player) => player.status === "sold").length);
    const firstRoundSold = Number(room.unsold_round_started ? room.first_round_sold_count || 0 : room.sold_count || 0);
    const secondRoundRemaining = secondRoundPlayers.filter((player) => !["sold", "skipped"].includes(player.status));
    const teamRows = teams.map((team) => {
        const squad = teamSquads.find((entry) => entry.participant_id === team.id)?.players || [];
        return { team, count: squad.length, missing: Math.max(0, minimum - squad.length), slots: Math.max(0, maximum - squad.length) };
    });
    const incomplete = teamRows.filter((row) => row.missing > 0);
    return (
        <SectionCard title="Unsold players & squad completion" subtitle={room.unsold_round_started ? "Second-round auction · live status" : "First-round pool review and second-round readiness"}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                <MiniStat label="Registered players" value={poolStats?.total ?? playerPool.length} />
                <MiniStat label="First-round sold" value={firstRoundSold} />
                <MiniStat label="First-round unsold" value={room.unsold_round_started ? room.unsold_round_total || 0 : poolStats?.unsold ?? unsold.length} />
                <MiniStat label="Second-round sold" value={secondRoundSold} />
                <MiniStat label="Unsold round remaining" value={secondRoundRemaining.length} />
            </div>
            <div className="mt-3 overflow-x-auto rounded-lg border border-border/60">
                <table className="w-full min-w-[620px] text-left text-[11px]">
                    <thead className="bg-secondary/40 text-muted-foreground"><tr><th className="p-2">Team</th><th className="p-2">Squad</th><th className="p-2">Minimum needed</th><th className="p-2">Slots available</th><th className="p-2">Remaining purse</th><th className="p-2">Status</th></tr></thead>
                    <tbody>{teamRows.map(({ team, count, missing, slots }) => <tr key={team.id} className="border-t border-border/50"><td className="p-2 font-medium">{team.team_name || team.display_name}</td><td className="p-2 num">{count}/{maximum}</td><td className="p-2 num">{missing}</td><td className="p-2 num">{slots}</td><td className="p-2 num">{formatIndianCurrency(team.purse_remaining || 0)}</td><td className="p-2">{missing ? <span className="text-amber-600">Needs {missing}</span> : <span className="text-primary">Squad completed</span>}</td></tr>)}</tbody>
                </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
                {room.unsold_round_started ? <span className="rounded-md bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">Round {room.auction_round || 2} active</span> : <span className="rounded-md bg-secondary px-2 py-1 text-[10px] font-semibold text-muted-foreground">Round 1</span>}
                <span className="text-[10.5px] text-muted-foreground">{incomplete.length} teams pending minimum squad · {(room.unsold_round_started ? secondRoundRemaining.length : unsold.length)} players available for second-chance auction</span>
                {(room.unsold_round_started ? secondRoundPlayers.filter((player) => !["sold", "skipped"].includes(player.status)) : unsold).length ? <div className="mt-2 grid w-full gap-1 sm:grid-cols-2 lg:grid-cols-3">{(room.unsold_round_started ? secondRoundPlayers.filter((player) => !["sold", "skipped"].includes(player.status)) : unsold).map((player) => <div key={player.id} className="flex items-center justify-between gap-2 rounded border border-destructive/30 px-2 py-1.5"><span className="min-w-0 truncate text-[10px] text-destructive">{player.full_name} · {player.status === "nominated" ? "Currently bidding" : player.status === "available" ? "Available" : "Unsold"}</span>{room.unsold_round_started && ["unsold", "available"].includes(player.status) ? <Button size="sm" variant="outline" disabled={!!busy || room.status !== "AUCTION_LIVE" || ["live", "sealed", "settling"].includes(room.current_lot_status)} onClick={() => onNominate(player.player_key)}>Re-auction</Button> : null}</div>)}</div> : null}
                {room.unsold_round_started && incomplete.length ? <Button size="sm" variant="outline" className="ml-auto" disabled={!!busy} onClick={() => { if (confirm("The second round is over for now. Check squad completion before ending the auction.")) onFinalize(); }}>End unsold auction</Button> : null}
            </div>
        </SectionCard>
    );
}

function CompletedView({ room, participants, isHost, poolStats, code }) {
    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-border/70 bg-gradient-to-br from-secondary/50 to-card p-6">
                <div className="flex items-center gap-2 text-primary"><Trophy className="h-5 w-5" /><p className="text-[11px] uppercase tracking-[0.16em]">Auction locked</p></div>
                <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight">{participants.length} squads · {poolStats?.sold || 0} players sold</h2>
                <p className="mt-1.5 text-[13px] text-muted-foreground">
                    {poolStats?.totalUnsold ?? poolStats?.unsold ?? 0} players went unsold during the auction.
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                    <Button asChild className="gap-1.5"><Link to="/room/$code/results" params={{ code }}>Auction results <ArrowRight className="h-4 w-4" /></Link></Button>
                    <Button asChild variant="outline" className="gap-1.5"><Link to="/room/$code/match" params={{ code }}><Activity className="h-4 w-4" /> Match simulation</Link></Button>
                    <Button asChild variant="outline" className="gap-1.5"><Link to="/room/$code/points" params={{ code }}><Trophy className="h-4 w-4" /> Points table</Link></Button>
                </div>
            </div>
            <SectionCard title="Teams" bodyClassName="p-2">
                <TeamBoard participants={participants} room={room} meId={null} />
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