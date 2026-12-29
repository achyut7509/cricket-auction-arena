import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Activity, ArrowRight, Coins, Gavel, Plus, Users } from "lucide-react";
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

    if (error) return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;

    const stats = data?.stats;
    const liveRooms = data?.liveRooms || [];
    const completedRooms = data?.completedRooms || [];
    const allRooms = data?.rooms || [];

    return (
        <div>
            <PageHeader
                eyebrow="Your arena"
                title="Dashboard"
                description="Your auction participation, live team purse and squad position."
                actions={
                    <>
                        <Button asChild variant="outline" size="sm"><Link to="/join">Join with code</Link></Button>
                        <Button asChild size="sm" className="gap-1.5"><Link to="/create-auction"><Plus className="h-3.5 w-3.5" /> Create auction</Link></Button>
                    </>
                }
            />

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {stats ? (
                    <>
                        <StatTile label="Auctions participated" value={stats.auctionsParticipated} icon={Gavel} />
                        <StatTile label="Live auctions" value={stats.liveAuctions} icon={Activity} accent />
                        <StatTile label="Live purse spent" value={<Credits value={stats.liveSpent} />} icon={Coins} />
                        <StatTile label="Live purse remaining" value={<Credits value={stats.liveRemaining} />} icon={Coins} />
                        <StatTile label="Live squad capacity" value={stats.liveSquadCapacity} icon={Users} />
                        <StatTile label="Players purchased" value={stats.livePlayersPurchased} icon={Users} />
                        <StatTile label="Available slots" value={stats.liveSlotsRemaining} icon={Users} />
                    </>
                ) : Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-[86px] rounded-xl" />)}
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
                <div className="space-y-4">
                    <SectionCard title="Your live auctions" subtitle="Only your own participant team and purchase records are shown" bodyClassName="p-0">
                        {!data ? (
                            <div className="space-y-2 p-4">{[0, 1].map((i) => <Skeleton key={i} className="h-24 rounded-lg" />)}</div>
                        ) : liveRooms.length === 0 ? (
                            <div className="p-4"><EmptyState icon={Gavel} title="No live auctions" description="Your participating live auctions will appear here." /></div>
                        ) : (
                            <div className="divide-y divide-border/60">
                                {liveRooms.map((room) => {
                                    const me = room.me;
                                    return (
                                        <Link key={room.id} to="/room/$code" params={{ code: room.room_code }} className="block p-4 transition hover:bg-secondary/30">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2"><p className="truncate font-heading text-sm font-semibold">{room.name}</p><StatusPill status={room.status} /></div>
                                                    <p className="mt-1 text-[11.5px] text-muted-foreground">Your team: {me.team_name} · {room.auction_type === "sealed" ? "Sealed" : "Open"} bidding</p>
                                                </div>
                                                <span className="inline-flex items-center text-xs font-semibold text-primary">Open room <ArrowRight className="ml-1 h-3.5 w-3.5" /></span>
                                            </div>
                                            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                                                <LiveMetric label="Starting purse" value={<Credits value={me.purse_total} />} />
                                                <LiveMetric label="Spent" value={<Credits value={me.purse_spent} />} />
                                                <LiveMetric label="Remaining" value={<Credits value={me.purse_remaining} />} />
                                                <LiveMetric label="Highest purchase" value={<Credits value={me.highest_purchase} />} />
                                                <LiveMetric label="Players bought" value={me.players_count} />
                                                <LiveMetric label="Squad capacity" value={me.squad_size} />
                                                <LiveMetric label="Slots remaining" value={me.remaining_slots} />
                                                <LiveMetric label="Current highest bid" value={<Credits value={room.current_high_bid || room.current_lot_base || 0} />} />
                                            </div>
                                        </Link>
                                    );
                                })}
                            </div>
                        )}
                    </SectionCard>

                    <SectionCard title="Completed auctions" subtitle="Final participant purchase records, kept separate from live totals" bodyClassName="p-0">
                        {!data ? <div className="p-4"><Skeleton className="h-20 rounded-lg" /></div> : completedRooms.length === 0 ? (
                            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No completed auctions yet.</p>
                        ) : (
                            <div className="divide-y divide-border/60">
                                {completedRooms.map((room) => (
                                    <Link key={room.id} to="/room/$code" params={{ code: room.room_code }} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-secondary/30">
                                        <div className="min-w-0"><p className="truncate text-sm font-semibold">{room.name}</p><p className="text-[11px] text-muted-foreground">{room.me.team_name} · {room.me.players_count}/{room.me.squad_size} players</p></div>
                                        <div className="text-right"><p className="text-xs font-semibold"><Credits value={room.me.purse_spent} /> spent</p><p className="text-[11px] text-muted-foreground"><Credits value={room.me.purse_remaining} /> remaining</p></div>
                                    </Link>
                                ))}
                            </div>
                        )}
                    </SectionCard>
                </div>

                <SectionCard title="Squad book" subtitle="Live participating auctions only" bodyClassName="p-0">
                    {!data ? <div className="space-y-2 p-4"><Skeleton className="h-20 rounded-lg" /><Skeleton className="h-20 rounded-lg" /></div> : liveRooms.length === 0 ? (
                        <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Your live squad purchases will appear here.</p>
                    ) : (
                        <div className="divide-y divide-border/60">
                            {liveRooms.map((room) => {
                                const me = room.me;
                                return (
                                    <div key={room.id} className="p-4">
                                        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate text-sm font-semibold">{room.name}</p><p className="text-[11px] text-muted-foreground">{me.team_name}</p></div><StatusPill status={room.status} /></div>
                                        <div className="mt-3 grid grid-cols-2 gap-y-2 text-[11.5px]">
                                            <Row label="Squad capacity" value={me.squad_size} />
                                            <Row label="Players bought" value={me.players_count} />
                                            <Row label="Slots remaining" value={me.remaining_slots} />
                                            <Row label="Starting purse" value={<Credits value={me.purse_total} />} />
                                            <Row label="Total spent" value={<Credits value={me.purse_spent} />} />
                                            <Row label="Remaining purse" value={<Credits value={me.purse_remaining} />} />
                                            <Row label="Highest purchase" value={<Credits value={me.highest_purchase} />} />
                                            <Row label="Average purchase" value={<Credits value={me.average_purchase} />} />
                                        </div>
                                        <div className="mt-3 border-t border-border/50 pt-2">
                                            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Purchased players</p>
                                            {me.purchased_players.length ? me.purchased_players.map((player) => (
                                                <div key={player.id} className="flex justify-between gap-2 py-1 text-[11.5px]"><span className="truncate">{player.player_name}</span><span className="num shrink-0"><Credits value={player.purchase_price} /></span></div>
                                            )) : <p className="text-[11px] text-muted-foreground">No players purchased yet.</p>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </SectionCard>
            </div>
            {allRooms.length === 0 ? <div className="mt-4"><EmptyState icon={Gavel} title="No auctions yet" description="Create a room or join an existing auction to start building your squad." action={<Button asChild size="sm"><Link to="/create-auction">Create your first auction</Link></Button>} /></div> : null}
        </div>
    );
}

function LiveMetric({ label, value }) {
    return <div className="rounded-lg border border-border/60 bg-background/40 px-3 py-2"><p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{label}</p><p className="mt-1 truncate text-[12.5px] font-semibold">{value}</p></div>;
}

function Row({ label, value }) {
    return <><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-semibold">{value}</dd></>;
}
