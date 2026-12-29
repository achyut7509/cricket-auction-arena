import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Eye, Trash2, RefreshCw } from "lucide-react";
import { deleteAuction, getAuctionDeletionHistory, listAllAuctionsForHost } from "@/lib/server-fns";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { StatusPill } from "@/components/common/Badges";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authed/admin/rooms")({
    head: () => ({ meta: [{ title: "Room management — Cricket Auction Arena" }] }),
    component: AdminRooms,
});

function AdminRooms() {
    const remove = useServerFn(deleteAuction);
    const loadHistory = useServerFn(getAuctionDeletionHistory);
    const loadAuctions = useServerFn(listAllAuctionsForHost);
    const [rooms, setRooms] = useState(null);
    const [history, setHistory] = useState([]);
    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("ALL");
    const [visibilityFilter, setVisibilityFilter] = useState("ALL");
    const [sortBy, setSortBy] = useState("newest");
    const [page, setPage] = useState(1);
    const [realtimeConnected, setRealtimeConnected] = useState(false);
    const pageSize = 10;
    const [counts, setCounts] = useState({ users: 0, total: 0, public: 0, private: 0, live: 0, completed: 0, scheduled: 0, cancelled: 0, paused: 0 });

    const refresh = useCallback(() =>
        loadAuctions()
            .then((res) => {
                setRooms(res.rooms || []);
                setCounts(res.counts || { users: 0, total: 0, public: 0, private: 0, live: 0, completed: 0, scheduled: 0, cancelled: 0, paused: 0 });
            })
            .catch((error) => { toast.error(error.message || "Could not load auctions."); setRooms([]); }), [loadAuctions]);

    useEffect(() => {
        refresh();
        let socket;
        let reconnectTimer;
        let stopped = false;
        const connect = () => {
            if (stopped) return;
            const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
            socket = new WebSocket(`${protocol}//${window.location.host}/api/admin/live`);
            socket.onopen = () => setRealtimeConnected(true);
            socket.onmessage = (event) => {
                try { const message = JSON.parse(event.data); if (message.type === "admin-auction-updated") refresh(); } catch { /* ignore invalidation noise */ }
            };
            socket.onerror = () => { try { socket.close(); } catch { /* already closed */ } };
            socket.onclose = () => {
                setRealtimeConnected(false);
                if (!stopped) reconnectTimer = setTimeout(connect, 2500);
            };
        };
        connect();
        return () => { stopped = true; clearTimeout(reconnectTimer); if (socket) { socket.onclose = null; socket.close(1000, "Admin dashboard closed"); } setRealtimeConnected(false); };
    }, [refresh]);
    useEffect(() => {
        if (realtimeConnected) return undefined;
        const timer = setInterval(refresh, 15000);
        return () => clearInterval(timer);
    }, [realtimeConnected, refresh]);
    useEffect(() => {
        loadHistory().then((res) => setHistory(res.history || [])).catch(() => setHistory([]));
    }, [loadHistory]);

    const onDelete = async (room) => {
        const active = ["AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"].includes(room.status);
        const warning = active ? "\n\nWARNING: This auction is active. It will be stopped immediately, connected participants will be notified and disconnected, and room-specific data will be permanently deleted." : "";
        if (!confirm(`SUPER ADMIN DELETE\n\nAuction: ${room.name}\nVisibility: ${room.visibility || "public"}\nStatus: ${room.status}\nCreated by: ${room.created_by_display_name || room.host_name || "Unknown"}${warning}\n\nThis action cannot be undone. Continue?`)) return;
        const reason = prompt("Enter deletion reason for the audit log:");
        if (reason === null) return;
        try {
            const res = await remove({ data: { roomCode: room.room_code, reason } });
            if (res.ok === false) { toast.error(res.error); return; }
            toast.success("Auction deleted.");
            await refresh();
            const updatedHistory = await loadHistory();
            setHistory(updatedHistory.history || []);
        } catch (e) { toast.error(e.message || "Could not cancel"); }
    };

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (rooms || []).filter((room) =>
            (statusFilter === "ALL" || (statusFilter === "LIVE" ? room.status === "AUCTION_LIVE" : statusFilter === "COMPLETED" ? ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status) : statusFilter === "SCHEDULED" ? ["SCHEDULED", "UPCOMING"].includes(room.status) : room.status === statusFilter))
            && (visibilityFilter === "ALL" || room.visibility === visibilityFilter)
            && (!q || [room.name, room.id, room.created_by_display_name, room.created_by_username, room.host_name, room.room_code]
                .some((value) => String(value || "").toLowerCase().includes(q))),
        ).sort((a, b) => sortBy === "oldest" ? String(a.created_date || "").localeCompare(String(b.created_date || "")) : sortBy === "name" ? String(a.name || "").localeCompare(String(b.name || "")) : String(b.created_date || "").localeCompare(String(a.created_date || "")));
    }, [rooms, search, statusFilter, visibilityFilter, sortBy]);
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    const visibleRooms = filtered.slice((page - 1) * pageSize, page * pageSize);

    return (
        <div>
            <PageHeader eyebrow={`GLOBAL SUPER ADMIN · host@123 · ${realtimeConnected ? "LIVE SYNC" : "RECONNECTING"}`} title="Application Control Center" description="Application-wide visibility and administrative control over every public and private auction room." actions={<Button size="sm" variant="outline" onClick={refresh}><RefreshCw className="mr-1.5 h-3.5 w-3.5"/>Refresh</Button>} />
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                {[["Registered users", counts.users], ["Total auctions", counts.total], ["Public", counts.public], ["Private", counts.private], ["Live", counts.live], ["Completed", counts.completed], ["Scheduled", counts.scheduled], ["Cancelled", counts.cancelled]].map(([label, value]) => (
                    <div key={label} className="rounded-lg border border-border/70 bg-card/50 px-3 py-2">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
                        <p className="num text-lg font-semibold">{value}</p>
                    </div>
                ))}
            </div>
            <div className="mb-3 flex flex-wrap gap-2">
                <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search auction, creator or code" className="max-w-xs" />
                <select value={visibilityFilter} onChange={(e) => { setVisibilityFilter(e.target.value); setPage(1); }} className="rounded-md border border-border bg-background px-3 py-2 text-[12.5px]">
                    <option value="ALL">Public + private</option>
                    <option value="public">Public only</option>
                    <option value="private">Private only</option>
                </select>
                <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="rounded-md border border-border bg-background px-3 py-2 text-[12.5px]">
                    <option value="ALL">All statuses</option>
                    <option value="WAITING">Waiting</option>
                    <option value="READY">Ready</option>
                    <option value="LIVE">Live</option>
                    <option value="AUCTION_PAUSED">Paused</option>
                    <option value="AUCTION_HELD">Bidder hold</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="CANCELLED">Cancelled</option>
                </select>
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="rounded-md border border-border bg-background px-3 py-2 text-[12.5px]">
                    <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name A–Z</option>
                </select>
            </div>
            <SectionCard bodyClassName="p-0">
                {!rooms ? (
                    <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 rounded" />)}</div>
                ) : filtered.length === 0 ? (
                    <p className="px-4 py-10 text-center text-[12.5px] text-muted-foreground">No matching auctions.</p>
                ) : (
                    <ul className="divide-y divide-border/50">
                        {visibleRooms.map((r) => (
                            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                        <Link to="/room/$code" params={{ code: r.room_code }} className="truncate text-[13px] font-medium hover:text-primary">{r.name}</Link>
                                        <StatusPill status={r.status} />
                                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{r.visibility || "public"}</span>
                                    </div>
                                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                                        ID {r.id} · Created by {r.created_by_username || r.created_by_display_name || r.host_name || "Unknown"} · {r.participant_count || 0} bidders / {r.spectator_count || 0} spectators · code {r.room_code} · {r.created_date ? new Date(r.created_date).toLocaleString() : ""}
                                    </p>
                                </div>
                                <div className="flex gap-2">
                                    <Button asChild size="sm" variant="outline" className="gap-1"><Link to="/room/$code" params={{ code: r.room_code }}><Eye className="h-3.5 w-3.5"/>View</Link></Button>
                                    <Button size="sm" variant="outline" className="gap-1 text-destructive" onClick={() => onDelete(r)}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {filtered.length > 0 && <div className="flex items-center justify-between border-t border-border/50 px-4 py-3 text-xs text-muted-foreground"><span>Page {page} of {pageCount} · {filtered.length} auctions</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}>Next</Button></div></div>}
            </SectionCard>

            <SectionCard title="Administrative audit log" className="mt-4" bodyClassName="p-0">
                {history.length === 0 ? (
                    <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">No deletion records.</p>
                ) : (
                    <ul className="divide-y divide-border/50">
                        {history.map((record) => (
                            <li key={record.id} className="px-4 py-3">
                                <p className="text-[12.5px] font-medium">{record.auction_name}</p>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">Action: Deleted · Auction ID: {record.auction_id}</p>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                    Deleted by {record.deleted_by_display_name || record.deleted_by_username} ({record.deleting_user_role}) · {record.previous_status} · {record.deleted_at ? new Date(record.deleted_at).toLocaleString() : ""}
                                </p>
                                {record.deletion_reason ? <p className="mt-1 text-[11.5px]">{record.deletion_reason}</p> : null}
                            </li>
                        ))}
                    </ul>
                )}
            </SectionCard>
        </div>
    );
}
