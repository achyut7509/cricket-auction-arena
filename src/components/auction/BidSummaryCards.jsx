function inr(value) {
    const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);
}

function ActivityCard({ label, value, detail, accent = false }) {
    return (
        <div className={`min-w-0 rounded-lg border px-2.5 py-2 ${accent ? "border-primary/40 bg-primary/10" : "border-border/70 bg-card/80"}`}>
            <p className="truncate text-[8px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
            <p className={`num mt-0.5 truncate text-[12px] font-bold ${accent ? "text-primary" : "text-foreground"}`}>{value}</p>
            {detail ? <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{detail}</p> : null}
        </div>
    );
}

export function BidSummaryCards({ room, highestBidder }) {
    const basePrice = Number(room?.current_lot_base || 0);
    const currentPrice = Number(room?.current_high_bid || basePrice);
    const hasCurrentBid = Boolean(highestBidder || room?.current_high_bidder_id || Number(room?.bid_count || 0) > 0 || currentPrice > basePrice);
    const currentTeam = highestBidder?.team_name || room?.current_high_bidder_name || "";
    const currentBidder = highestBidder?.display_name || highestBidder?.username || currentTeam || "No bidder yet";
    const currentBidderDetail = highestBidder?.display_name && currentTeam && highestBidder.display_name !== currentTeam
        ? currentTeam
        : hasCurrentBid ? "Leading bidder" : "Waiting for first bid";
    const recentBids = Array.isArray(room?.recent_bids) ? room.recent_bids : [];
    const lastBid = recentBids[recentBids.length - 1];
    const lastBidder = lastBid?.team || lastBid?.team_name || lastBid?.bidder_name || "No bids yet";
    const soldName = room?.last_sold_name || "No player sold";
    const soldDetail = room?.last_sold_name
        ? `${inr(room.last_sold_price)}${room.last_sold_to ? ` · ${room.last_sold_to}` : ""}`
        : "Waiting for first sale";

    return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-live="polite" aria-atomic="true">
            <ActivityCard label="Current price" value={inr(currentPrice)} detail={hasCurrentBid ? "Highest accepted bid" : "Opening price"} accent />
            <ActivityCard label="Current bidder" value={currentBidder} detail={currentBidderDetail} />
            <ActivityCard label="Last bidder" value={lastBidder} detail={lastBid ? inr(lastBid.amount) : "No bid placed"} />
            <ActivityCard label="Last sold" value={soldName} detail={soldDetail} />
        </div>
    );
}
