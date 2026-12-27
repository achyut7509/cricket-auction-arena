import { Activity, Coins, Gauge, Users, Trophy } from "lucide-react";

const money = (value) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(value || 0));

export function LiveAnalytics({ room, participants = [], poolStats, events = [] }) {
    const bidders = participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator");
    const spectators = Number(room?.spectator_count ?? Math.max(0, participants.length - bidders.length));
    const bidderTotal = Number(room?.bidder_count ?? bidders.length);
    const audienceTotal = Number(room?.participant_count ?? (bidderTotal + spectators));
    const sold = Number(poolStats?.sold || 0);
    const unsold = Number(poolStats?.unsold || 0);
    const totalSpent = bidders.reduce((sum, p) => sum + Number(p.purse_spent || 0), 0);
    const averagePrice = sold ? totalSpent / sold : 0;
    const minimum = Number(room?.min_squad_size || room?.squad_size || 0);
    const maximum = Number(room?.max_squad_size || room?.squad_size || 0);
    const complete = bidders.filter((p) => Number(p.players_count || 0) >= minimum).length;
    const topSpender = [...bidders].sort((a, b) => Number(b.purse_spent || 0) - Number(a.purse_spent || 0))[0];
    const latestEvents = events.slice(0, 4);
    const cards = [
        { label: "Live audience", value: `${audienceTotal}`, detail: `${bidderTotal} bidders · ${spectators} spectators`, icon: Users },
        { label: "Players sold", value: sold, detail: `${unsold} unsold · ${poolStats?.available || 0} remaining`, icon: Trophy },
        { label: "Average sold price", value: money(averagePrice), detail: `${money(totalSpent)} total purse spent`, icon: Coins },
        { label: "Squads ready", value: `${complete}/${bidderTotal}`, detail: `Minimum ${minimum} · maximum ${maximum}`, icon: Gauge },
        { label: "Current lot", value: money(room?.current_high_bid || room?.current_lot_base || 0), detail: `${Number(room?.bid_count || 0)} bids · ${room?.current_lot_name || "No player on block"}`, icon: Activity },
    ];
    return (
        <section className="overflow-hidden rounded-xl border border-border/70 bg-card/60">
            <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
                <div><p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">Live analytics</p><p className="mt-0.5 text-[10.5px] text-muted-foreground">Auction room snapshot · refreshes with live room data</p></div>
                <span className="flex items-center gap-1.5 text-[10px] text-primary"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary"/> LIVE</span>
            </div>
            <div className="grid grid-cols-2 gap-px bg-border/50 sm:grid-cols-5">
                {cards.map(({ label, value, detail, icon: Icon }) => <div key={label} className="bg-card px-3 py-3"><div className="flex items-center justify-between"><p className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</p><Icon className="h-3.5 w-3.5 text-primary"/></div><p className="num mt-1 text-xl font-bold">{value}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{detail}</p></div>)}
            </div>
            <div className="grid gap-3 p-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/60 bg-background/40 p-3">
                    <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"><Activity className="h-3 w-3"/> Team purse leaderboard</p>
                    {bidders.length ? [...bidders].sort((a, b) => Number(b.purse_spent || 0) - Number(a.purse_spent || 0)).slice(0, 5).map((p, i) => <div key={p.id} className="mb-2 last:mb-0"><div className="flex justify-between gap-2 text-[11px]"><span className="truncate">{i + 1}. {p.team_name}</span><strong className="num">{money(p.purse_spent)} spent</strong></div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-primary/70" style={{ width: `${room?.purse_limit ? Math.min(100, Number(p.purse_spent || 0) / Number(room.purse_limit) * 100) : 0}%` }}/></div></div>) : <p className="text-[11px] text-muted-foreground">Waiting for bidders.</p>}
                    {topSpender ? <p className="mt-2 border-t border-border/50 pt-2 text-[10px] text-muted-foreground">Highest spend: <strong className="text-foreground">{topSpender.team_name}</strong></p> : null}
                </div>
                <div className="rounded-lg border border-border/60 bg-background/40 p-3">
                    <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"><Activity className="h-3 w-3"/> Recent room activity</p>
                    {latestEvents.length ? latestEvents.map((event) => <div key={event.id} className="mb-2 border-l-2 border-primary/40 pl-2 last:mb-0"><p className="text-[11px]">{event.message}</p><p className="text-[9px] text-muted-foreground">{event.actor_name || "Auction system"}</p></div>) : <p className="text-[11px] text-muted-foreground">Live events will appear here as the auction progresses.</p>}
                </div>
            </div>
        </section>
    );
}
