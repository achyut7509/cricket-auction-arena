import { cn } from "@/lib/utils";
import { calculateMaximumAffordableBid } from "@/lib/auction-calculations";
import { Credits } from "@/components/common/Badges";

const roleTone = (role = "") => {
    const value = String(role).toLowerCase();
    if (/bowl/.test(value)) return "bg-sky-400";
    if (/all.?round/.test(value)) return "bg-violet-400";
    if (/keep|wicket/.test(value)) return "bg-amber-400";
    if (/bat|opener/.test(value)) return "bg-emerald-400";
    return "bg-muted-foreground/60";
};

const formatCredits = (value) => new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 0,
}).format(Number(value) || 0);

export function TeamBoard({ participants = [], room, meId, isHost = false, onHold, squadRows = [], availablePoolCount, myMaxBid }) {
    const teams = participants
        .filter((participant) => !participant.is_spectator && participant.participant_role !== "spectator")
        .sort((a, b) => Number(b.id === meId) - Number(a.id === meId));
    const maxSize = Number(room?.max_squad_size || room?.squad_size || 0);
    const minSize = Number(room?.min_squad_size || room?.squad_size || 0);

    return (
        <div className="no-scrollbar flex snap-x gap-3 overflow-x-auto pb-2" aria-label="Team squads">
            {teams.map((team) => {
                const players = squadRows.find((row) => row.participant_id === team.id)?.players || [];
                const count = Number(team.players_count || players.length);
                const spent = Number(team.purse_spent || 0);
                const remaining = Number(team.purse_remaining || 0);
                const slots = Math.max(0, maxSize - count);
                const hasFuturePlayers = availablePoolCount == null || availablePoolCount >= Math.max(0, slots - 1);
                const maxBid = team.id === meId && myMaxBid != null
                    ? Number(myMaxBid)
                    : slots > 0 && hasFuturePlayers
                        ? calculateMaximumAffordableBid({
                            remainingPurse: remaining,
                            remainingSlots: slots,
                            minimumPlayerPrice: Number(room?.min_player_price || 0),
                        })
                        : 0;
                const utilization = Number(team.purse_total)
                    ? Math.min(100, (spent / Number(team.purse_total)) * 100)
                    : 0;
                const isMe = team.id === meId;

                return (
                    <article
                        key={team.id}
                        className={cn(
                            "w-[245px] shrink-0 snap-start overflow-hidden rounded-xl border bg-card/80",
                            isMe ? "border-sky-400/60 shadow-[0_0_24px_hsl(199_89%_58%/0.1)]" : "border-border/70",
                        )}
                    >
                        <div className="border-b border-border/60 px-3 py-3">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-secondary text-[10px] font-bold uppercase text-foreground/80">
                                        {String(team.team_name || "Team").trim().slice(0, 2)}
                                    </span>
                                    <div className="min-w-0">
                                        <p className="truncate text-[12px] font-semibold">{team.team_name || "Team"}</p>
                                        <p className="truncate text-[9px] text-muted-foreground">{team.display_name || "Bidder"}</p>
                                    </div>
                                </div>
                                {isMe ? <span className="rounded-full bg-sky-400/10 px-2 py-0.5 text-[9px] font-semibold text-sky-300">You</span> : null}
                            </div>
                            <div className="mt-3 grid grid-cols-2 gap-2">
                                <div>
                                    <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Purse left</p>
                                    <p className="num mt-0.5 text-[13px] font-bold"><Credits value={remaining} unit={false} /></p>
                                </div>
                                <div className="text-right">
                                    <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Squad</p>
                                    <p className="num mt-0.5 text-[13px] font-bold">{count}/{maxSize}</p>
                                </div>
                                <div className="col-span-2 flex items-center justify-between border-t border-border/50 pt-2">
                                    <span className="text-[9px] uppercase tracking-wider text-muted-foreground">Max bid</span>
                                    <span className="num text-[11px] font-semibold text-primary">{formatCredits(maxBid)}</span>
                                </div>
                            </div>
                            <div className="mt-2 h-1 overflow-hidden rounded-full bg-secondary">
                                <div className="h-full rounded-full bg-primary/80 transition-[width]" style={{ width: `${utilization}%` }} />
                            </div>
                        </div>

                        <ul className="max-h-[340px] space-y-1 overflow-y-auto p-2">
                            {Array.from({ length: maxSize }, (_, index) => {
                                const player = players[index];
                                return player ? (
                                    <li key={player.id || player.player_key || index} className="flex min-w-0 items-center gap-2 rounded-md border border-border/50 bg-background/35 px-2 py-1.5">
                                        <span className={cn("h-2 w-2 shrink-0 rounded-full", roleTone(player.playing_role || player.role))} />
                                        <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium">{player.player_name || player.full_name}</span>
                                        <span className="shrink-0 text-[8px] uppercase text-muted-foreground">{player.playing_role || player.role || "—"}</span>
                                        <span className="num shrink-0 text-[10px] font-semibold">{formatCredits(player.purchase_price)}</span>
                                    </li>
                                ) : index < count ? (
                                    <li key={`filled-${index}`} className="rounded-md border border-border/40 bg-background/20 px-2 py-1.5 text-[10px] text-muted-foreground">
                                        Player purchased
                                    </li>
                                ) : (
                                    <li key={`open-${index}`} className="rounded-md border border-dashed border-border/60 px-2 py-1.5 text-[10px] text-muted-foreground/70">
                                        Open
                                    </li>
                                );
                            })}
                        </ul>

                        {!count ? <p className="px-3 pb-2 text-[9px] text-muted-foreground">Needs {minSize} players to meet the configured minimum.</p> : null}
                        {isHost ? (
                            <div className="border-t border-border/50 p-2">
                                <button
                                    type="button"
                                    onClick={() => onHold?.(team.id, !team.bidder_held)}
                                    className={cn(
                                        "w-full rounded-md border px-2 py-1 text-[10px]",
                                        team.bidder_held ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground",
                                    )}
                                >
                                    {team.bidder_held ? "Release bid hold" : "Hold bidder"}
                                </button>
                            </div>
                        ) : null}
                    </article>
                );
            })}
            {!teams.length ? <p className="px-2 py-3 text-[11px] text-muted-foreground">No bidder teams have joined yet.</p> : null}
        </div>
    );
}
