import { ChevronDown, Gavel, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { getPlayerDetailAttributes, getPlayerStatistics } from "@/lib/player-attributes";

export function recordLabel(player) {
    if (!player) return "";
    const tournament = player.tournament || player.tournament_name;
    return [
        player.matches != null ? `${player.matches} matches` : "",
        tournament ? `at ${tournament}` : "",
    ].filter(Boolean).join(" ");
}

export function PlayerLotCard({ player, compact = false }) {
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
    const statPriority = ["Runs", "Strike rate", "Wickets", "Batting average", "Economy", "Matches", "Highest score"];
    const compactStats = [...stats]
        .sort((a, b) => {
            const aIndex = statPriority.indexOf(a.label);
            const bIndex = statPriority.indexOf(b.label);
            return (aIndex < 0 ? statPriority.length : aIndex) - (bIndex < 0 ? statPriority.length : bIndex);
        })
        .slice(0, 3);
    const additionalStats = stats.filter((stat) => !compactStats.includes(stat));
    const details = getPlayerDetailAttributes(player);
    const importedImage = Object.entries(player.custom_attributes || {}).find(([name, value]) =>
        /image|photo|avatar|profile picture/i.test(name) && /^(https?:\/\/|\/(?!\/))/.test(String(value || "")),
    )?.[1];
    const image = player.photo_url || player.image_url || player.image || importedImage;
    const previousTeam = player.previous_team || player.previous_franchise || "";
    const role = player.playing_role || player.role || "Player";
    const categoryAttribute = Object.entries(player.custom_attributes || {}).find(([name, value]) =>
        /player category|auction category|category/i.test(name) && value != null && value !== "",
    )?.[1];
    const category = player.player_category || player.category || categoryAttribute || player.price_tier || "Auction player";
    const isWicketkeeper = /keeper|wicket/i.test(role);

    return (
        <div className="rounded-2xl bg-secondary/30 p-3 sm:p-5">
            <article className={cn(
                "relative mx-auto flex min-h-[310px] max-w-[430px] flex-col overflow-hidden rounded-[22px] border border-primary/40 bg-gradient-to-br from-primary/10 via-card to-background p-5 text-foreground shadow-2xl sm:min-h-[340px] sm:p-6",
                compact && "text-sm",
            )}>
                <div className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full bg-primary/10 blur-3xl" />
                <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-accent/10 blur-3xl" />
                <div className="relative flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                        {image ? (
                            <img src={image} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover ring-1 ring-border" />
                        ) : (
                            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-bold tracking-widest text-primary">
                                {(player.price_tier || "PLAYER").slice(0, 8).toUpperCase()}
                            </span>
                        )}
                        <div className="min-w-0">
                            <p className="truncate text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">{category}</p>
                        </div>
                    </div>
                    {isWicketkeeper ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-[9px] font-semibold uppercase tracking-wide text-primary">
                            <ShieldCheck className="h-3 w-3" /> Keeper
                        </span>
                    ) : null}
                </div>

                <h3 className="relative mt-5 font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl">{player.full_name}</h3>
                <p className="relative mt-1 min-h-4 text-[11px] text-muted-foreground">
                    {[player.nationality, role].filter(Boolean).join(" · ") || "Player details"}
                </p>

                {compactStats.length ? (
                    <div className="relative mt-5 grid grid-cols-3 gap-2">
                        {compactStats.map(({ label, value }) => (
                            <div key={label} className="min-w-0 rounded-lg border border-border/70 bg-background/60 px-2 py-2.5 text-center">
                                <p className="truncate text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
                                <p className="num mt-1 truncate text-lg font-bold tracking-tight">{value}</p>
                            </div>
                        ))}
                    </div>
                ) : null}

                {recordLabel(player) ? <p className="relative mt-2 text-center text-[10px] text-muted-foreground">{recordLabel(player)}</p> : null}

                {previousTeam ? (
                    <div className="relative mt-auto flex items-center gap-2 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2.5">
                        <span className="h-7 w-1 shrink-0 rounded-full bg-accent" />
                        <div className="min-w-0">
                            <p className="truncate text-[11px] font-semibold">{previousTeam}</p>
                            <p className="text-[9px] text-muted-foreground">Previous team</p>
                        </div>
                    </div>
                ) : null}

                {additionalStats.length || details.length ? (
                    <details className="group relative mt-2">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                            More player details <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                        </summary>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 pt-1 sm:grid-cols-3">
                            {[...additionalStats.map(({ label, value }) => [label, value]), ...details].map(([label, value], index) => (
                                <div key={`${label}-${index}`} className="min-w-0">
                                    <dt className="truncate text-[8px] uppercase tracking-wide text-muted-foreground">{label}</dt>
                                    <dd className="truncate text-[10px] font-medium text-foreground">{String(value)}</dd>
                                </div>
                            ))}
                        </dl>
                    </details>
                ) : null}
            </article>
        </div>
    );
}