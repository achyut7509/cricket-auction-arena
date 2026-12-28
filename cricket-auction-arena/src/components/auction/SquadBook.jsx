import { useState } from "react";

/** Purchases of ONE auction. The caller passes that auction's rows only. */
export function SquadBook({ purchases = [], me, minSquad, maxSquad }) {
    const [view, setView] = useState(me ? "mine" : "all");
    const rows = view === "mine" ? purchases.filter((p) => p.participant_id === me?.id) : purchases;
    const owned = Number(me?.players_count || 0);

    return (
        <div>
            {me ? (
                <div className="grid grid-cols-3 divide-x divide-border/50 border-b border-border/60 text-center">
                    <Figure label="Purse left" value={me.purse_remaining} />
                    <Figure label="Spent" value={me.purse_spent} />
                    <Figure label={`Squad (max ${maxSquad})`} value={`${owned}/${minSquad}`} />
                </div>
            ) : null}
            {me ? (
                <div className="flex gap-1 border-b border-border/60 p-2">
                    {[["mine", "My squad"], ["all", "All teams"]].map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}
                            className={`rounded-md px-3 py-1 text-[11.5px] font-medium ${view === value ? "bg-primary/12 text-primary" : "text-muted-foreground"}`}>
                            {label}
                        </button>
                    ))}
                </div>
            ) : null}
            {rows.length === 0 ? (
                <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No players bought in this auction yet.</p>
            ) : (
                <ul className="max-h-72 divide-y divide-border/50 overflow-auto">
                    {rows.map((player) => (
                        <li key={player.id} className="flex items-center justify-between gap-3 px-4 py-2 text-[12.5px]">
                            <span className="min-w-0">
                                <span className="block truncate font-medium">{player.player_name}</span>
                                <span className="block truncate text-[11px] text-muted-foreground">{player.team_name}{player.playing_role ? ` · ${player.playing_role}` : ""}</span>
                            </span>
                            <span className="num shrink-0">{player.purchase_price}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function Figure({ label, value }) {
    return (
        <div className="px-2 py-2">
            <p className="num text-[14px] font-semibold">{value ?? 0}</p>
            <p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{label}</p>
        </div>
    );
}
