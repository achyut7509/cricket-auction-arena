import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Activity, ArrowRight, Gavel, Plus } from "lucide-react";
import { getMyDashboard } from "@/lib/server-fns";
import { PageHeader, StatTile, EmptyState, SectionCard } from "@/components/common/Kit";
import { StatusPill, Credits } from "@/components/common/Badges";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_authed/dashboard")({
    head: () => ({ meta: [{ title: "Dashboard — Cricket Auction Arena" }] }),
    component: DashboardPage,
});

function DashboardPage() {
    const load = useServerFn(getMyDashboard);
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [clockNow, setClockNow] = useState(() => Date.now());
    const hasLoaded = useRef(false);

    useEffect(() => {
        let alive = true;
        const refresh = () => load()
            .then((res) => { if (alive) { hasLoaded.current = true; setData(res); setError(""); } })
            .catch((e) => { if (alive && !hasLoaded.current) setError(e.message || "Could not load your dashboard."); });
        refresh();
        const interval = setInterval(refresh, 5000);
        return () => { alive = false; clearInterval(interval); };
    }, [load]);

    useEffect(() => {
        const clock = setInterval(() => setClockNow(Date.now()), 1000);
        return () => clearInterval(clock);
    }, []);

    if (error) return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;

    const stats = data?.stats;
    const rooms = data?.rooms || [];
    const liveAuctions = data?.liveAuctions || [];

    return (
        <div>
            <PageHeader
                eyebrow="Your arena"
                title="Dashboard"
                description="Your completed auctions and the live rooms where you are participating."
                actions={
                    <>
                        <Button asChild variant="outline" size="sm"><Link to="/join">Join with code</Link></Button>
                        <Button asChild size="sm" className="gap-1.5"><Link to="/create-auction"><Plus className="h-3.5 w-3.5" /> Create auction</Link></Button>
                    </>
                }
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {stats ? (
                    <>
                        <StatTile label="Total auctions" value={stats.auctions} icon={Gavel} />
                        <StatTile label="Active rooms" value={stats.active} icon={Activity} accent />
                        <StatTile label="Completed auctions" value={stats.completedAuctions} icon={Gavel} />
                    </>
                ) : Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-[86px] rounded-xl" />)}
            </div>

            <div className="mt-4 space-y-4">
                <SectionCard title="Live auctions" subtitle="Auction-specific purse, player and bidding information · refreshes automatically" bodyClassName="p-0">
                    {!data ? (
                        <div className="space-y-2 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-32 rounded-lg" />)}</div>
                    ) : liveAuctions.length === 0 ? (
                        <div className="p-4"><EmptyState icon={Activity} title="No live auctions" description="When an auction you have joined is live, its current player, bid, purse and squad information will appear here." /></div>
                    ) : (
                        <div className="divide-y divide-border/60">
                            {liveAuctions.map((auction) => {
                                const timerText = auction.status === "AUCTION_HELD" || auction.status === "AUCTION_PAUSED"
                                    ? "Paused"
                                    : auction.lot_ends_at > 0 ? `${Math.max(0, Math.ceil((auction.lot_ends_at - clockNow) / 1000))}s` : "Waiting";
                                return (
                                    <div key={auction.id} className="space-y-3 p-4">
                                        <div className="flex flex-wrap items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <h2 className="font-heading text-sm font-semibold">{auction.name}</h2>
                                                    <StatusPill status={auction.status} />
                                                </div>
                                                <p className="mt-1 text-[11px] text-muted-foreground">
                                                    {auction.tournament_name ? `${auction.tournament_name} · ` : ""}{auction.auction_type === "sealed" ? "Sealed bidding" : "Open bidding"} · {auction.live_team_count} participating teams · {auction.room_code}
                                                </p>
                                            </div>
                                            <Button asChild size="sm" variant="outline"><Link to="/room/$code" params={{ code: auction.room_code }}>Open auction <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link></Button>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
                                            <LiveMetric label="Current player" value={auction.current_lot_name || "Waiting"} />
                                            <LiveMetric label="Base price" value={<Credits value={auction.current_lot_base} />} />
                                            <LiveMetric label="Highest bid" value={auction.current_high_bid > 0 ? <Credits value={auction.current_high_bid} /> : "No bids yet"} />
                                            <LiveMetric label="Leading team" value={auction.current_high_bidder_name || "No bids yet"} />
                                            <LiveMetric label="Timer" value={timerText} />
                                            <LiveMetric label="Participating teams" value={auction.live_team_count} />
                                        </div>
                                        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                                            <LiveMetric label="Your team" value={auction.user_team_name} />
                                            <LiveMetric label="Your total purse" value={<Credits value={auction.purse_total} />} />
                                            <LiveMetric label="Your spent purse" value={<Credits value={auction.purse_spent} />} />
                                            <LiveMetric label="Your remaining purse" value={<Credits value={auction.purse_remaining} />} />
                                        </div>
                                        <div className="rounded-lg border border-border/60 bg-background/40 p-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <p className="text-[11px] font-semibold uppercase tracking-wider">Your squad</p>
                                                <p className="num text-[11px] text-muted-foreground">{auction.players_count}/{auction.squad_size} players · {auction.remaining_slots} slots remaining</p>
                                            </div>
                                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
                                                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, auction.squad_size ? auction.players_count / auction.squad_size * 100 : 0)}%` }} />
                                            </div>
                                            {auction.squad.length ? (
                                                <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                                    {auction.squad.map((player) => (
                                                        <div key={player.id} className="flex items-center justify-between gap-2 rounded-md border border-border/50 px-2.5 py-2 text-[11px]">
                                                            <span className="min-w-0 truncate font-medium">{player.player_name}</span>
                                                            <span className="shrink-0 text-muted-foreground"><Credits value={player.purchase_price} /></span>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : <p className="mt-2 text-[11px] text-muted-foreground">No players purchased by your team in this auction yet.</p>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </SectionCard>

                <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
                    <SectionCard title="Your auctions" subtitle="Hosted rooms and rooms you have joined" bodyClassName="p-0">
                        {!data ? (
                            <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-lg" />)}</div>
                        ) : rooms.length === 0 ? (
                            <div className="p-4"><EmptyState icon={Gavel} title="No auctions yet" description="Create a room, share the code, and the bidding starts whenever you are ready." action={<Button asChild size="sm"><Link to="/create-auction">Create your first auction</Link></Button>} /></div>
                        ) : (
                            <ul className="divide-y divide-border/60">
                                {rooms.map((room) => (
                                    <li key={room.id}>
                                        <Link to="/room/$code" params={{ code: room.room_code }} className="flex flex-wrap items-center gap-3 px-4 py-3 transition hover:bg-secondary/40">
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2"><p className="truncate font-heading text-sm font-semibold">{room.name}</p><StatusPill status={room.status} /></div>
                                                <p className="mt-0.5 text-[11.5px] text-muted-foreground">{room.description || "Host-managed player pool"} · {room.auction_type === "sealed" ? "Sealed" : "Open"} bids · code {room.room_code}</p>
                                            </div>
                                            <div className="text-right">
                                                <p className="num text-[13px] font-medium">{room.me ? `${room.me.players_count || 0}/${room.squad_size}` : "Host"}</p>
                                                <p className="text-[10.5px] text-muted-foreground">{room.me ? `${room.me.purse_remaining} cr left` : `${room.participant_count || 0} teams`}</p>
                                            </div>
                                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </SectionCard>

                    <div className="space-y-4">
                        <SectionCard title="Squad book" subtitle="Only your purchased players from each current live auction" bodyClassName="p-0">
                            {!data ? <div className="p-4"><Skeleton className="h-20 rounded-lg" /></div> : liveAuctions.length === 0 ? (
                                <p className="px-4 py-6 text-center text-[12px] text-muted-foreground">Squad Book will show auction-specific purchases when you are participating in a live auction.</p>
                            ) : (
                                <div className="divide-y divide-border/60">
                                    {liveAuctions.map((auction) => (
                                        <div key={auction.id} className="p-3">
                                            <div className="flex items-center justify-between gap-2"><p className="truncate text-[12px] font-semibold">{auction.name}</p><span className="num text-[10px] text-muted-foreground">{auction.players_count}/{auction.squad_size}</span></div>
                                            <p className="mt-1 text-[10.5px] text-muted-foreground">{auction.user_team_name} · spent <Credits value={auction.purse_spent} /> · remaining <Credits value={auction.purse_remaining} /></p>
                                            {auction.squad.length ? <ul className="mt-2 space-y-1.5">{auction.squad.map((player) => <li key={player.id} className="flex items-center justify-between gap-2 text-[11px]"><span className="min-w-0 truncate">{player.player_name} <span className="text-muted-foreground">· {player.team_name}</span></span><span className="shrink-0 text-muted-foreground"><Credits value={player.purchase_price} /></span></li>)}</ul> : <p className="mt-2 text-[10.5px] text-muted-foreground">No purchases yet.</p>}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </SectionCard>
                        <SectionCard title="Recent activity" bodyClassName="p-0">
                            {!data ? <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 rounded" />)}</div> : (data.events || []).length === 0 ? (
                                <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Nothing has happened yet.</p>
                            ) : (
                                <ul className="divide-y divide-border/50">{data.events.map((event) => <li key={event.id} className="px-4 py-2.5"><p className="text-[12.5px] leading-snug">{event.message}</p><p className="mt-0.5 text-[10.5px] uppercase tracking-wide text-muted-foreground">{new Date(event.created_date).toLocaleString("en-US", { timeZone: "Asia/Calcutta", dateStyle: "medium", timeStyle: "short" })}</p></li>)}</ul>
                            )}
                        </SectionCard>
                    </div>
                </div>
            </div>
        </div>
    );
}

function LiveMetric({ label, value }) {
    return <div className="min-w-0 rounded-lg border border-border/60 bg-background/40 px-3 py-2"><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p><div className="mt-1 truncate text-[12.5px] font-semibold">{value}</div></div>;
}
