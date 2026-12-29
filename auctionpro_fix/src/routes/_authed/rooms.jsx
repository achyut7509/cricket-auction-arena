import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Gavel, Globe2, Lock, Plus, Trash2, Trophy } from "lucide-react";
import { browseRooms, deleteAuction } from "@/lib/server-fns";
import { PageHeader, SectionCard, EmptyState } from "@/components/common/Kit";
import { StatusPill } from "@/components/common/Badges";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/AuthContext";
import { toast } from "sonner";

export const Route = createFileRoute("/_authed/rooms")({
    head: () => ({ meta: [{ title: "Auctions — Cricket Auction Arena" }] }),
    component: RoomsPage,
});

const TABS = [
    { key: "mine", label: "My auctions", icon: Gavel },
    { key: "public", label: "Public rooms", icon: Globe2 },
    { key: "completed", label: "Completed", icon: Trophy },
    { key: "hosted", label: "Host history", icon: Gavel },
];

function RoomsPage() {
    const load = useServerFn(browseRooms);
    const remove = useServerFn(deleteAuction);
    const { user } = useAuth();
    const [tab, setTab] = useState("mine");
    const [rooms, setRooms] = useState(null);
    const [error, setError] = useState("");

    useEffect(() => {
        let alive = true;
        setRooms(null);
        setError("");
        load({ data: { scope: tab } })
            .then((res) => { if (alive) setRooms(res.rooms || []); })
            .catch((e) => { if (alive) setError(e.message || "Could not load rooms."); });
        return () => { alive = false; };
    }, [load, tab]);

    return (
        <div>
            <PageHeader
                eyebrow="Rooms"
                title="Auctions"
                description="Browse your auctions, revisit completed results, and manage your own auction history."
                actions={<Button asChild size="sm" className="gap-1.5"><Link to="/create-auction"><Plus className="h-3.5 w-3.5" /> Create auction</Link></Button>}
            />

            <div className="mb-4 flex flex-wrap gap-1.5 rounded-xl border border-border/70 bg-card/50 p-1.5">
                {TABS.map(({ key, label, icon: Icon }) => (
                    <button
                        key={key}
                        onClick={() => setTab(key)}
                        className={cn(
                            "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition",
                            tab === key ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                    >
                        <Icon className="h-3.5 w-3.5" /> {label}
                    </button>
                ))}
            </div>

            {error ? <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">{error}</p> : null}

            {!rooms ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32 rounded-xl" />)}
                </div>
            ) : rooms.length === 0 ? (
                <EmptyState
                    icon={tab === "public" ? Globe2 : Gavel}
                    title={tab === "public" ? "No public rooms open" : tab === "completed" ? "No completed auctions" : tab === "hosted" ? "No auctions created yet" : "No auctions yet"}
                    description={
                        tab === "public" ? "Hosts can list a room publicly from the create screen." :
                        tab === "completed" ? "Finished auctions and their match history will show up here." :
                        tab === "hosted" ? "Every auction you originally created will remain available here until you delete a completed auction." :
                        "Create a room and share the code with your friends."
                    }
                    action={tab === "mine" || tab === "public" ? <Button asChild size="sm"><Link to="/create-auction">Create an auction</Link></Button> : null}
                />
            ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {rooms.map((room) => (
                        <RoomCard
                            key={room.id}
                            room={room}
                            tab={tab}
                            canDelete={Boolean(user?.role === "GLOBAL_SUPER_ADMIN" || (room.canDelete && String(room.created_by || "") === String(user?.id) && ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status)))}
                            onDelete={async () => {
                                const isSuperAdmin = user?.role === "GLOBAL_SUPER_ADMIN";
                                const isCompleted = ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status);
                                if (!isSuperAdmin && !isCompleted) {
                                    toast.error("Only completed auctions can be deleted by their original creator."); return;
                                }
                                if (!isSuperAdmin && String(room.created_by || "") !== String(user?.id)) {
                                    toast.error("Only the original auction creator can delete this auction."); return;
                                }
                                const title = isSuperAdmin ? "SUPER ADMIN DELETE AUCTION" : "Delete Completed Auction?";
                                if (!window.confirm(`${title}\n\n${room.name} (${room.room_code})\nStatus: ${room.status}\n\nThis permanently removes this auction and its auction-specific records. Global player data and other auctions are preserved.`)) return;
                                const reason = isSuperAdmin ? "Deleted by Global Super Admin" : "Deleted by original auction creator";
                                try {
                                    const res = await remove({ data: { roomCode: room.room_code, reason } });
                                    if (!res.ok) { toast.error(res.error || "Could not delete auction."); return; }
                                    toast.success("Auction deleted.");
                                    setRooms((current) => (current || []).filter((item) => item.id !== room.id));
                                } catch (e) {
                                    toast.error(e.message || "Could not delete auction.");
                                }
                            }}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

function RoomCard({ room, tab, canDelete, onDelete }) {
    return (
        <SectionCard className="transition hover:border-primary/40">
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <p className="truncate font-heading text-sm font-semibold">{room.name}</p>
                    <p className="mt-0.5 text-[11px] uppercase tracking-wider text-muted-foreground">
                        {room.description || "Host-managed player pool"}
                    </p>
                </div>
                <StatusPill status={room.status} />
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <Metric label="Teams" value={`${room.joined ?? room.participant_count ?? 0}/${room.max_bidders}`} />
                <Metric label="Sold" value={room.sold_count ?? 0} />
                <Metric label="Unsold" value={room.unsold_count ?? 0} />
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-2 text-[10.5px] text-muted-foreground">
                <span>Created: {room.created_date ? new Date(room.created_date).toLocaleDateString() : "—"}</span>
                <span>Completed: {room.completed_at || room.ended_at ? new Date(room.completed_at || room.ended_at).toLocaleDateString() : "—"}</span>
                <span>Starting purse: {room.purse_limit ?? "—"}</span>
                <span>Total spend: {room.total_expenditure ?? 0}</span>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 font-mono text-[11.5px] tracking-widest text-muted-foreground">
                    {room.visibility === "private" ? <Lock className="h-3 w-3" /> : <Globe2 className="h-3 w-3" />}
                    {room.room_code}
                </span>
                <div className="flex gap-1.5">
                    {canDelete ? (
                        <Button size="sm" variant="outline" className="gap-1 text-destructive" onClick={onDelete}>
                            <Trash2 className="h-3.5 w-3.5" /> {room.status === "AUCTION_LIVE" || room.status === "AUCTION_PAUSED" || room.status === "WAITING" || room.status === "READY" ? "Delete room" : "Delete"}
                        </Button>
                    ) : null}
                    <Button asChild size="sm" variant={tab === "public" ? "default" : "outline"} className="gap-1">
                        <Link to={ ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status) ? "/room/$code/results" : "/room/$code" } params={{ code: room.room_code }}>
                            { ["AUCTION_COMPLETED", "MATCH_SIMULATION", "COMPLETED"].includes(room.status) ? "Results" : tab === "public" && !room.isMine ? "Open" : "Enter" } <ArrowRight className="h-3 w-3" />
                        </Link>
                    </Button>
                </div>
            </div>
        </SectionCard>
    );
}

function Metric({ label, value }) {
    return (
        <div className="rounded-lg border border-border/60 bg-secondary/30 py-1.5">
            <p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className="num text-[13px] font-semibold">{value}</p>
        </div>
    );
}