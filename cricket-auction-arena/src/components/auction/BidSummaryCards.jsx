import { Crown, TrendingUp, UserRound } from "lucide-react";
import { getRoomBidIncrement, getNextMinimumBid } from "@/lib/bid-rules";

function inr(value) {
    const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);
}

function SummaryCard({ title, icon: Icon, children, accent = false }) {
    return (
        <section className={`min-w-0 rounded-xl border p-3 shadow-sm transition-colors ${accent ? "border-primary/40 bg-primary/[0.08]" : "border-border/70 bg-card/70"}`}>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Icon className={`h-3.5 w-3.5 ${accent ? "text-primary" : ""}`} />
                <span>{title}</span>
            </div>
            {children}
        </section>
    );
}

export function BidSummaryCards({ room, highestBidder }) {
    const hasBid = Number(room?.bid_count || 0) > 0 && Number(room?.current_high_bid || 0) > 0;
    const increment = getRoomBidIncrement(room, Number(room?.current_high_bid || 0) || Number(room?.current_lot_base || 0));
    const nextMinimum = getNextMinimumBid(room?.current_high_bid || 0, room?.current_lot_base || 0, room);
    const currentAmount = hasBid ? room.current_high_bid : room?.current_lot_base;
    const bidderName = highestBidder?.display_name || highestBidder?.user_email || highestBidder?.username || "";

    return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" aria-live="polite" aria-atomic="true">
            <SummaryCard title="Current bid" icon={TrendingUp} accent>
                <p className="num text-2xl font-extrabold tracking-tight text-primary">{inr(currentAmount)}</p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">{hasBid ? "Current highest accepted amount" : "Opening base price · no bids yet"}</p>
                {hasBid ? (
                    <div className="mt-2 flex min-w-0 items-center gap-2">
                        {highestBidder?.avatar ? <img src={highestBidder.avatar} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover" /> : null}
                        <div className="min-w-0">
                            <p className="truncate text-[11px] font-semibold">{highestBidder?.display_name || highestBidder?.user_email || highestBidder?.username || "Highest bidder"}</p>
                            <p className="truncate text-[10px] text-muted-foreground">{highestBidder?.team_name || room.current_high_bidder_name || "Leading team"}</p>
                        </div>
                    </div>
                ) : null}
            </SummaryCard>

            <SummaryCard title="Next minimum bid" icon={TrendingUp}>
                <p className="num text-2xl font-extrabold tracking-tight">{inr(room?.next_min_bid ?? nextMinimum)}</p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">Increment: {inr(increment)}</p>
                <p className="mt-1 text-[10.5px] text-muted-foreground">Updates after every accepted bid</p>
            </SummaryCard>

            <SummaryCard title="Highest bidder" icon={Crown}>
                {hasBid && highestBidder ? (
                    <div className="flex min-w-0 items-center gap-2">
                        {highestBidder.avatar ? (
                            <img src={highestBidder.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
                        ) : (
                            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"><UserRound className="h-4 w-4" /></div>
                        )}
                        <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{bidderName || highestBidder.team_name}</p>
                            <p className="truncate text-[10.5px] text-muted-foreground">{highestBidder.team_name || room.current_high_bidder_name || "Team"}</p>
                        </div>
                    </div>
                ) : hasBid ? (
                    <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{room.current_high_bidder_name || "Bidder details updating"}</p>
                        <p className="text-[10.5px] text-muted-foreground">Current leader</p>
                    </div>
                ) : (
                    <p className="py-1 text-sm font-semibold text-muted-foreground">Waiting for first bid</p>
                )}
                <p className="num mt-1 text-[11px] font-semibold">{hasBid ? inr(room.current_high_bid) : "—"}</p>
            </SummaryCard>
        </div>
    );
}
