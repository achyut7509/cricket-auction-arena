import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { getRoomScoringRules } from "@/lib/server-fns";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_authed/room/$code/scoring")({
    head: () => ({ meta: [{ title: "Fantasy scoring rules — Cricket Auction Arena" }] }),
    component: ScoringRulesPage,
});

const FORMATS = ["T20", "ODI", "Test"];

function rateLabel(range) {
    if (range.min == null) return `< ${range.max}`;
    if (range.max == null) return `≥ ${range.min}`;
    return `${range.min} – ${Number(range.max) - 0.01}`;
}

function PointRows({ rows }) {
    if (!rows.length) return <p className="text-[11.5px] text-muted-foreground">No values configured for this format.</p>;
    return (
        <div className="divide-y divide-border/40">
            {rows.map(([label, points], index) => (
                <div key={`${label}-${index}`} className="flex items-center justify-between gap-3 py-1.5 text-[11.5px]">
                    <span className="text-muted-foreground">{label}</span>
                    <span className={`num font-semibold ${points > 0 ? "text-emerald-500" : points < 0 ? "text-destructive" : ""}`}>
                        {points > 0 ? `+${points}` : points}
                    </span>
                </div>
            ))}
        </div>
    );
}

function ScoringRulesPage() {
    const { code } = Route.useParams();
    const loadRules = useServerFn(getRoomScoringRules);
    const [configurations, setConfigurations] = useState([]);
    const [format, setFormat] = useState("T20");
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        loadRules({ data: { roomCode: code } })
            .then((result) => {
                if (!active) return;
                if (!result.ok) setError(result.error || "Could not load scoring rules.");
                else setConfigurations(result.configurations);
            })
            .catch((loadError) => { if (active) setError(loadError.message || "Could not load scoring rules."); });
        return () => { active = false; };
    }, [loadRules, code]);

    if (error) return <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;
    if (!configurations.length) return <div className="space-y-3"><Skeleton className="h-12 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div>;

    const config = configurations.find((item) => item.format === format);
    if (!config) return <p className="text-sm text-muted-foreground">No active scoring rules are configured for {format}.</p>;
    const batting = config.batting_rules || {};
    const bowling = config.bowling_rules || {};
    const fielding = config.fielding_rules || {};

    return (
        <div>
            <Link to="/room/$code/match" params={{ code }} className="mb-3 inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" /> Match centre
            </Link>
            <PageHeader
                eyebrow="Fantasy scoring"
                title="Scoring rules"
                description="These active, versioned rules are applied to new simulated match performances. Each completed match keeps its own scoring version."
                actions={<Button asChild size="sm" variant="outline"><Link to="/room/$code/points" params={{ code }}>Leaderboards</Link></Button>}
            />
            <div className="mb-4 flex gap-2">
                {FORMATS.map((item) => (
                    <Button key={item} size="sm" variant={format === item ? "default" : "outline"} onClick={() => setFormat(item)}>
                        {item}
                    </Button>
                ))}
            </div>
            <p className="mb-3 text-[10.5px] text-muted-foreground">
                {config.configuration_name} · Version {config.version}
                {config.minimum_balls_for_strike_rate == null ? " · Strike-rate adjustment not configured" : ` · Strike-rate minimum ${config.minimum_balls_for_strike_rate} balls`}
                {config.minimum_overs_for_economy == null ? " · Economy adjustment not configured" : ` · Economy minimum ${config.minimum_overs_for_economy} overs`}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
                <SectionCard title="Batting">
                    <PointRows rows={[
                        ["Starting XI", batting.playing_xi],
                        ["Per run", batting.run],
                        ["Per four", batting.four],
                        ["Per six", batting.six],
                        ["Eligible duck", batting.duck],
                        ...(config.milestone_rules?.batting || []).map((item) => [`${item.runs}+ run milestone`, item.points]),
                        ...(config.strike_rate_thresholds || []).map((item) => [`Strike rate ${rateLabel(item)}`, item.points]),
                    ]} />
                </SectionCard>
                <SectionCard title="Bowling">
                    <PointRows rows={[
                        ["Per dot ball", bowling.dot_ball],
                        ["Per wicket (run-outs excluded)", bowling.wicket],
                        ["Bowled / LBW bonus", bowling.lbw_bowled],
                        ["Per maiden over", bowling.maiden],
                        ...(config.milestone_rules?.bowling || []).map((item) => [`${item.wickets}+ wicket milestone`, item.points]),
                        ...(bowling.economy_rate_thresholds || []).map((item) => [`Economy ${rateLabel(item)}`, item.points]),
                    ]} />
                </SectionCard>
                <SectionCard title="Fielding">
                    <PointRows rows={[
                        ["Per catch", fielding.catch],
                        [`${fielding.catches_bonus_threshold}+ catches bonus`, fielding.catches_bonus],
                        ["Direct-hit run-out", fielding.direct_run_out],
                        ["Shared run-out (per fielder)", fielding.shared_run_out],
                        ["Stumping", fielding.stumping],
                    ]} />
                </SectionCard>
                <SectionCard title="Special rules">
                    <PointRows rows={[
                        ["Player of the match", config.special_rules?.player_of_match || 0],
                    ]} />
                    <p className="mt-2 text-[10.5px] text-muted-foreground">
                        Duck penalties require an eligible dismissal. Captain and vice-captain multipliers are applied once to each player's final score.
                    </p>
                </SectionCard>
            </div>
        </div>
    );
}
