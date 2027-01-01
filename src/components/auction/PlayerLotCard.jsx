import { ChevronDown, Gavel, ShieldCheck } from "lucide-react";
import { TierBadge, RoleTag } from "@/components/common/Badges";
import { cn } from "@/lib/utils";
import { getPlayerDetailAttributes, getPlayerStatistics } from "@/lib/player-attributes";

export function recordLabel(player) {
    return player ? "Auction player data" : "";
}

export function PlayerLotCard({ player, compact = false, children }) {
    if (!player) {
        return (
            <div className="grid h-full min-h-[300px] place-items-center rounded-xl border border-dashed border-border/70 bg-card/30 p-6 text-center">
                <div>
                    <Gavel className="mx-auto h-6 w-6 text-muted-foreground/50" />
                    <p className="mt-3 font-heading text-sm font-semibold">No player on the block</p>
                    <p className="mt-1 text-[12px] text-muted-foreground">The host nominates the next lot.</p>
                </div>
            </div>
        );
    }

    const stats = getPlayerStatistics(player);
    const details = getPlayerDetailAttributes(player);
    const importedImage = Object.entries(player.custom_attributes || {}).find(([name, value]) =>
        /image|photo|avatar|profile picture/i.test(name) && /^(https?:\/\/|\/(?!\/))/.test(String(value || "")),
    )?.[1];
    const image = player.photo_url || player.image_url || player.image || importedImage;
    const previousTeam = player.previous_team || player.previous_franchise || "";
    const role = player.playing_role || player.role || "Player";
    const isWicketkeeper = /keeper|wicket/i.test(role);

    return (
        <div className={cn("overflow-hidden rounded-xl border border-border/80 bg-gradient-to-b from-secondary/40 to-card", compact && "text-sm")}>
            <div className="relative flex items-start gap-4 p-4 sm:p-5">
                <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-secondary/80 font-display text-xl font-semibold ring-1 ring-primary/30 sm:h-20 sm:w-20">
                    {image
                        ? <img src={image} alt="" className="h-full w-full object-cover" />
                        : (player.full_name || "?").split(" ").map((p) => p[0]).slice(0, 2).join("")}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-xl font-semibold leading-tight tracking-tight sm:text-2xl">{player.full_name}</h3>
                        {player.price_tier || player.performance_score != null
                            ? <TierBadge tier={player.price_tier} score={Math.round(player.performance_score || 0)} />
                            : null}
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted-foreground">
                        {[player.nationality, role].filter(Boolean).join(" · ")}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {player.batting_style ? <RoleTag role={player.batting_style} /> : null}
                        {player.bowling_style ? <RoleTag role={player.bowling_style} /> : null}
                        {isWicketkeeper ? <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[10px] text-sky-200"><ShieldCheck className="h-3 w-3" /> Wicketkeeper</span> : null}
                        {player.data_quality && player.data_quality !== "complete" ? (
                            <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-accent">
                                {player.data_quality} data
                            </span>
                        ) : null}
                    </div>
                </div>
            </div>

            {stats.length ? (
                <div className="grid grid-cols-2 gap-2 border-y border-border/60 bg-background/20 p-3 sm:grid-cols-4">
                    {stats.slice(0, 8).map(({ label, value }) => (
                        <div key={label} className="min-w-0 rounded-lg border border-primary/20 bg-primary/[0.07] px-2.5 py-2">
                            <p className="truncate text-[9px] font-semibold uppercase tracking-wider text-primary/80">{label}</p>
                            <p className="num mt-1 truncate text-base font-bold tracking-tight">{value}</p>
                        </div>
                    ))}
                </div>
            ) : null}

            {previousTeam ? (
                <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-background/20 px-4 py-2 text-[11px]">
                    <span className="uppercase tracking-wider text-muted-foreground">Previous team</span>
                    <span className="truncate font-medium">{previousTeam}</span>
                </div>
            ) : null}

            {details.length ? (
                <details className="group border-b border-border/60 bg-background/15">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        More player details <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                    </summary>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 pb-3 sm:grid-cols-3">
                        {details.map(([label, value], index) => (
                            <div key={`${label}-${index}`} className="min-w-0">
                                <dt className="truncate text-[9px] uppercase tracking-wider text-muted-foreground">{label}</dt>
                                <dd className="truncate text-[11px] font-medium">{String(value)}</dd>
                            </div>
                        ))}
                    </dl>
                </details>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[10px] text-muted-foreground">
                <span>{recordLabel(player)}{player.tournament || player.tournament_name ? ` · ${player.tournament || player.tournament_name}` : ""}</span>
                {player.base_price != null ? <span className="num font-semibold">Base {player.base_price}</span> : null}
            </div>

            {children}
        </div>
    );
}