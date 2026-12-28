import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Activity, ArrowRight, Gavel, Plus, Trophy } from "lucide-react";
import { getMyDashboard } from "@/lib/server-fns";
import { PageHeader, StatTile, EmptyState, SectionCard } from "@/components/common/Kit";
import { StatusPill, Credits } from "@/components/common/Badges";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SquadBook } from "@/components/auction/SquadBook";

export const Route = createFileRoute("/_authed/dashboard")({
    head: () => ({ meta: [{ title: "Dashboard — Cricket Auction Arena" }] }),
    component: DashboardPage,
});

function DashboardPage() {
    const load = useServerFn(getMyDashboard);
    const [data, setData] = useState(null);
    const [error, setError] = useState("");
    const [clockNow, setClockNow] = useState(() => Date.now());
    const [serverOffset, setServerOffset] = useState(0);
    const hasLoaded = useRef(false);
    const [bookRoomId, setBookRoomId] = useState("");
    const bookRef = useRef(null);
    const hasLive = !!data?.stats?.live;

    useEffect(() => {
        let alive = true;
        const refresh = () => load()
            .then((res) => { if (alive) { hasLoaded.current = true; setData(res); if (res.serverNow) setServerOffset(Number(res.serverNow) - Date.now()); setError(""); } })
            .catch((e) => { if (alive && !hasLoaded.current) setError(e.message || "Could not load your dashboard."); });
        refresh();
        const interval = setInterval(refresh, hasLive ? 2000 : 5000);
        return () => { alive = false; clearInterval(interval); };
    }, [load, hasLive]);

    useEffect(() => {
        const clock = setInterval(() => setClockNow(Date.now() + serverOffset), 250);
        return () => clearInterval(clock);
    }, [serverOffset]);

    if (error) {
        return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;
    }

    const stats = data?.stats;
    const rooms = data?.rooms || [];
    const liveRooms = rooms.filter((room) => room.live && room.isMyParticipation);
    const bookRoom = liveRooms.find((room) => room.id === bookRoomId) || liveRooms[0] || null;
    const openSquadBook = (id) => {
        setBookRoomId(id);
        bookRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    return (
        <div>
            <PageHeader
                eyebrow="Your arena"
                title="Dashboard"
                description="Track completed auctions and monitor live bidding, team spending and player activity."
                actions={
                    <>
                        <Button asChild variant="outline" size="sm"><Link to="/join">Join with code</Link></Button>
                        <Button asChild size="sm" className="gap-1.5"><Link to="/create-auction"><Plus className="h-3.5 w-3.5" /> Create auction</Link></Button>
                    </>
                }
            />

            <div className="mb-4 grid grid-cols-2 gap-3">
                {stats ? (
                    <>
                        <StatTile label="Completed auctions" value={stats.completed} icon={Trophy} />
                        <StatTile label="Your live auctions" value={stats.live} icon={Activity} accent />
                    </>
                ) : (
                    Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-[86px] rounded-xl" />)
                )}
            </div>

            {liveRooms.length > 0 ? (
                <SectionCard title="Your live auction information" subtitle="Each auction is shown independently; data refreshes automatically every 2 seconds" bodyClassName="p-0">
                    <div className="divide-y divide-border/60">
                        {liveRooms.map((room) => (
                            <div key={`live-${room.id}`} className="p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <p className="truncate font-heading text-sm font-semibold">{room.name}</p>
                                            <StatusPill status={room.status} />
                                        </div>
                                        <p className="mt-1 text-[11px] text-muted-foreground">Tournament: {room.tournament_name || room.tournament || "Not specified"} · {room.live_team_count} participating teams · code {room.room_code}</p>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <Button size="sm" variant="outline" onClick={() => openSquadBook(room.id)}>Squad Book</Button>
                                        <Button asChild size="sm" variant="outline"><Link to="/room/$code" params={{ code: room.room_code }}>Open live room <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link></Button>
                                    </div>
                                </div>
                                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                                    <LiveMetric label="Auction status" value={room.status === "AUCTION_LIVE" ? "LIVE" : room.status === "AUCTION_HELD" ? "ON HOLD" : "PAUSED"} />
                                    <LiveMetric label="Current player" value={room.current_lot_name || "Waiting for next player"} />
                                    <LiveMetric label="Player base price" value={room.current_lot_name ? <Credits value={room.current_lot_base || 0} /> : "—"} />
                                    <LiveMetric label="Current highest bid" value={room.current_high_bid ? <Credits value={room.current_high_bid} /> : "No bids yet"} />
                                    <LiveMetric label="Highest bidder / team" value={room.current_high_bidder_name || "—"} />
                                    <LiveMetric label="Your team" value={room.me?.team_name || room.me?.display_name || "—"} />
                                    <LiveMetric label="Your remaining purse" value={<Credits value={room.me?.purse_remaining ?? 0} />} />
                                    <LiveMetric label="Your total purse" value={<Credits value={room.me?.purse_total ?? room.purse_limit ?? 0} />} />
                                    <LiveMetric label="Your purse spent" value={<Credits value={room.me?.purse_spent ?? 0} />} />
                                    <LiveMetric label="Players purchased" value={room.me?.players_count ?? 0} />
                                    <LiveMetric label="Squad completion" value={<SquadProgress count={Number(room.me?.players_count || 0)} min={Number(room.min_squad_size || room.squad_size || 0)} />} />
                                    <LiveMetric label="Current auction timer" value={room.status === "AUCTION_HELD" ? `Hold: ${Math.max(0, Math.ceil((Number(room.hold_ends_at || 0) - clockNow) / 1000))}s` : room.status === "AUCTION_PAUSED" ? "Paused" : room.lot_ends_at ? `${Math.max(0, Math.ceil(((Number(room.lot_ends_at) < 1_000_000_000_000 ? Number(room.lot_ends_at) * 1000 : Number(room.lot_ends_at)) - clockNow) / 1000))}s` : "Waiting"} />
                                </div>
                                <div className="mt-3 rounded-lg border border-border/60 bg-background/40 px-3 py-2">
                                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Your purchased players</p>
                                    <p className="mt-1 text-[12.5px]">
                                        {(room.live_purchases || []).filter((p) => p.participant_id === room.me?.id).map((p) => `${p.player_name} (${p.purchase_price})`).join(" · ") || "None yet"}
                                    </p>
                                </div>
                                <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                    {(room.live_teams || []).map((team) => (
                                        <div key={team.id} className="rounded-lg border border-border/60 bg-background/40 px-3 py-2">
                                            <div className="flex items-center justify-between gap-2 text-[11.5px]">
                                                <span className="truncate font-semibold">{team.team_name}</span>
                                                <span className="num text-muted-foreground">{team.players_count}/{team.squad_size}</span>
                                            </div>
                                            <div className="mt-1 flex justify-between gap-2 text-[10.5px] text-muted-foreground">
                                                <span>Spent <Credits value={team.purse_spent} /></span>
                                                <span>Left <Credits value={team.purse_remaining} /></span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </SectionCard>
            ) : (
                <SectionCard title="Live auction information">
                    <EmptyState icon={Activity} title="No live auctions" description="You are not currently participating in an ongoing auction." />
                </SectionCard>
            )}

            <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
                <SectionCard title="Your auctions" subtitle="Hosted rooms and rooms you have joined" bodyClassName="p-0">
                    {!data ? (
                        <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-lg" />)}</div>
                    ) : rooms.length === 0 ? (
                        <div className="p-4">
                            <EmptyState
                                icon={Gavel}
                                title="No auctions yet"
                                description="Create a room, share the code, and the bidding starts whenever you are ready."
                                action={<Button asChild size="sm"><Link to="/create-auction">Create your first auction</Link></Button>}
                            />
                        </div>
                    ) : (
                        <ul className="divide-y divide-border/60">
                            {rooms.map((room) => (
                                <li key={room.id}>
                                    <Link to="/room/$code" params={{ code: room.room_code }} className="flex flex-wrap items-center gap-3 px-4 py-3 transition hover:bg-secondary/40">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <p className="truncate font-heading text-sm font-semibold">{room.name}</p>
                                                <StatusPill status={room.status} />
                                            </div>
                                            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                                                {room.description || "Host-managed player pool"} · {room.auction_type === "sealed" ? "Sealed" : "Open"} bids · code {room.room_code}
                                            </p>
                                        </div>
                                        <div className="text-right">
                                            <p className="num text-[13px] font-medium">
                                                {room.me ? `${room.me.players_count || 0}/${room.squad_size}` : "Host"}
                                            </p>
                                            <p className="text-[10.5px] text-muted-foreground">
                                                {room.me ? `${room.me.purse_remaining} cr left` : `${room.participant_count || 0} teams`}
                                            </p>
                                        </div>
                                        <ArrowRight className="h-4 w-4 text-muted-foreground" />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </SectionCard>

                <div className="space-y-4">
                    <div ref={bookRef}>
                        <SectionCard title="Squad Book" subtitle={bookRoom ? "Live auction only" : "Live auctions"} bodyClassName="p-0">
                            {bookRoom ? (
                                <>
                                    {liveRooms.length > 1 ? (
                                        <div className="border-b border-border/60 px-4 py-2">
                                            <select aria-label="Squad Book auction" value={bookRoom.id} onChange={(e) => setBookRoomId(e.target.value)} className="h-9 w-full rounded-md border border-border bg-background px-2 text-[12.5px]">
                                                {liveRooms.map((room) => <option key={room.id} value={room.id}>{room.name} · {room.room_code}</option>)}
                                            </select>
                                        </div>
                                    ) : <p className="border-b border-border/60 px-4 py-2 text-[12.5px] font-medium">{bookRoom.name} · {bookRoom.room_code}</p>}
                                    <SquadBook
                                        key={bookRoom.id}
                                        purchases={bookRoom.live_purchases || []}
                                        me={bookRoom.me}
                                        minSquad={bookRoom.min_squad_size || bookRoom.squad_size}
                                        maxSquad={bookRoom.max_squad_size || bookRoom.squad_size}
                                    />
                                </>
                            ) : (
                                <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No live auction. Squads from finished auctions are on each auction's Results page.</p>
                            )}
                        </SectionCard>
                    </div>

                    <SectionCard title="Recent activity" bodyClassName="p-0">
                        {!data ? (
                            <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9 rounded" />)}</div>
                        ) : (data.events || []).length === 0 ? (
                            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Nothing has happened yet.</p>
                        ) : (
                            <ul className="divide-y divide-border/50">
                                {data.events.map((e) => (
                                    <li key={e.id} className="px-4 py-2.5">
                                        <p className="text-[12.5px] leading-snug">{e.message}</p>
                                        <p className="mt-0.5 text-[10.5px] uppercase tracking-wide text-muted-foreground">
                                            {new Date(e.created_date).toLocaleString("en-US", { timeZone: "Asia/Calcutta", dateStyle: "medium", timeStyle: "short" })}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </SectionCard>
                </div>
            </div>
        </div>
    );
}

function SquadProgress({ count, min }) {
    return (
        <div>
            <span>{count}/{min} minimum</span>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-primary" style={{ width: `${min ? Math.min(100, (count / min) * 100) : 0}%` }} />
            </div>
        </div>
    );
}
function LiveMetric({ label, value }) {
    return (
        <div className="rounded-lg border border-border/60 bg-background/40 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
            <div className="mt-1 truncate text-[13px] font-semibold">{value}</div>
        </div>
    );
}
