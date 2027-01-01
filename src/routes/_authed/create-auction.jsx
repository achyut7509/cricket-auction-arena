import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, Users } from "lucide-react";
import { createRoom, getAvailableScoringRules, previewPool } from "@/lib/server-fns";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { localClient } from "@/api/localClient";
import { cn } from "@/lib/utils";
import { calculatePoolRequirement } from "@/lib/auction-calculations";

export const Route = createFileRoute("/_authed/create-auction")({
    head: () => ({ meta: [{ title: "Create auction — Cricket Auction Arena" }] }),
    component: CreateAuctionPage,
});

function CreateAuctionPage() {
    const navigate = useNavigate();
    const create = useServerFn(createRoom);
    const preview = useServerFn(previewPool);
    const loadScoringRules = useServerFn(getAvailableScoringRules);

    const [form, setForm] = useState({
        name: "", description: "", teamName: "",
        auctionType: "open", visibility: "private",
        matchFormat: "T20",
        purseLimit: 1000, squadSize: 11, minSquadSize: 11, maxSquadSize: 11, reservePlayers: 30, maxBidders: 10,
        bidTimerSeconds: 60, resetTimerSeconds: 10, sealedDurationSeconds: 30,
        minPlayerPrice: 20, autoNominate: true,
        playerSelection: "all", selectedPlayerIds: [],
        baseBidIncrement: 5, bidIncrementMode: "multiplier", fixedBidIncrement: 5,
        allowedBidMultipliers: [1, 2, 3, 5, 10], allInEnabled: true, countdownExtensionSeconds: 15,
        customBiddingEnabled: true, flexibleCustomBidding: true, minimumCustomBidIncrement: 1,
        bidderHoldEnabled: true, maxHoldsPerPlayer: 2, holdDurationSeconds: 30,
        bidderScoringWeights: {
            playerPerformance: 40, teamMatch: 20, squadComposition: 15,
            auctionEfficiency: 10, leadership: 10, consistency: 5,
        },
    });
    const [players, setPlayers] = useState([]);
    const [available, setAvailable] = useState(null);
    const [checking, setChecking] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const [scoringConfigurations, setScoringConfigurations] = useState([]);

    const set = (patch) => setForm((f) => ({ ...f, ...patch }));
    const poolRequirement = useMemo(() => calculatePoolRequirement({
        maxBidders: form.maxBidders,
        squadSize: form.maxSquadSize,
        reservePlayers: form.reservePlayers,
        eligiblePlayers: available ?? 0,
    }), [form.maxBidders, form.maxSquadSize, form.reservePlayers, available]);
    const required = poolRequirement.totalRequiredPool;

    useEffect(() => {
        localClient.entities.PlayerMaster.list({ sort: "full_name", limit: 5000 })
            .then((page) => setPlayers((page.items || page).filter((p) => p.is_archived !== true && p.is_active !== false)))
            .catch(() => setPlayers([]));
        loadScoringRules()
            .then((result) => { if (result.ok) setScoringConfigurations(result.configurations); })
            .catch(() => setScoringConfigurations([]));
    }, [loadScoringRules]);

    useEffect(() => {
        let alive = true;
        setChecking(true);
        const t = setTimeout(() => {
            preview({
                data: {
                    playerSelection: form.playerSelection,
                    selectedPlayerIds: form.selectedPlayerIds,
                },
            })
                .then((res) => { if (alive) setAvailable(res.count); })
                .catch(() => { if (alive) setAvailable(null); })
                .finally(() => { if (alive) setChecking(false); });
        }, 350);
        return () => { alive = false; clearTimeout(t); };
    }, [preview, form.playerSelection, form.selectedPlayerIds]);

    const shortfall = available != null ? poolRequirement.shortage : 0;
    const selectedScoring = scoringConfigurations.find((configuration) => configuration.format === form.matchFormat);

    const submit = async () => {
        setError("");
        if (!Number.isInteger(Number(form.minSquadSize)) || Number(form.minSquadSize) < 1 || Number(form.minSquadSize) > 15 || !Number.isInteger(Number(form.maxSquadSize)) || Number(form.maxSquadSize) < 1 || Number(form.maxSquadSize) > 15) {
            setError("Minimum and maximum squad sizes must be whole numbers between 1 and 15.");
            return;
        }
        if (Number(form.minSquadSize) > Number(form.maxSquadSize)) {
            setError("Minimum squad size cannot exceed maximum squad size.");
            return;
        }
        if (![form.bidTimerSeconds, form.resetTimerSeconds].every((v) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 600) || !Number.isInteger(Number(form.countdownExtensionSeconds)) || Number(form.countdownExtensionSeconds) < 0 || Number(form.countdownExtensionSeconds) > 600) {
            setError("Timer values must be whole seconds: initial and reset timers 1–600, final-window reset 0–600.");
            return;
        }
        if (!form.name.trim() || !form.teamName.trim()) {
            setError("Give the auction and your team a name.");
            return;
        }
        const weightTotal = Object.values(form.bidderScoringWeights).reduce((sum, weight) => sum + Number(weight), 0);
        if (weightTotal !== 100 || Object.values(form.bidderScoringWeights).some((weight) =>
            !Number.isInteger(Number(weight)) || Number(weight) < 0 || Number(weight) > 100,
        )) {
            setError("Bidder leaderboard scoring weights must be whole numbers that add up to exactly 100.");
            return;
        }
        setSubmitting(true);
        try {
            const res = await create({
                data: {
                    ...form,
                    name: form.name.trim(),
                    description: form.description.trim(),
                    teamName: form.teamName.trim(),
                    purseLimit: Number(form.purseLimit),
                    squadSize: Number(form.maxSquadSize),
                    minSquadSize: Number(form.minSquadSize),
                    maxSquadSize: Number(form.maxSquadSize),
                    reservePlayers: Number(form.reservePlayers),
                    maxBidders: Number(form.maxBidders),
                    bidTimerSeconds: Number(form.bidTimerSeconds),
                    resetTimerSeconds: Number(form.resetTimerSeconds),
                    sealedDurationSeconds: Number(form.sealedDurationSeconds),
                    minPlayerPrice: Number(form.minPlayerPrice),
                    baseBidIncrement: Number(form.baseBidIncrement),
                    allowedBidMultipliers: form.allowedBidMultipliers,
                    allInEnabled: form.allInEnabled,
                    countdownExtensionSeconds: Number(form.countdownExtensionSeconds),
                    customBiddingEnabled: form.customBiddingEnabled,
                    flexibleCustomBidding: form.flexibleCustomBidding,
                    minimumCustomBidIncrement: Number(form.minimumCustomBidIncrement),
                    bidIncrementMode: form.bidIncrementMode,
                    fixedBidIncrement: Number(form.fixedBidIncrement),
                    bidderHoldEnabled: form.bidderHoldEnabled,
                    maxHoldsPerPlayer: Number(form.maxHoldsPerPlayer),
                    holdDurationSeconds: Number(form.holdDurationSeconds),
                    bidderScoringWeights: Object.fromEntries(
                        Object.entries(form.bidderScoringWeights).map(([key, weight]) => [key, Number(weight)]),
                    ),
                },
            });
            if (!res.ok) { setError(res.error || "Could not create the room."); return; }
            navigate({ to: "/room/$code", params: { code: res.roomCode } });
        } catch (e) {
            setError(e.message || "Could not create the room.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="mx-auto max-w-5xl">
            <PageHeader
                eyebrow="New room"
                title="Create auction"
                description="Build the player pool exclusively from the central database managed by the Host."
            />

            <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
                <div className="space-y-4">
                    <SectionCard title="Room">
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Auction name">
                                <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Friday night auction" />
                            </Field>
                            <Field label="Your team name">
                                <Input value={form.teamName} onChange={(e) => set({ teamName: e.target.value })} placeholder="Coastal Titans" />
                            </Field>
                            <Field label="Room description">
                                <Input value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Optional room details" />
                            </Field>
                            <Field label="Visibility">
                                <Select value={form.visibility} onValueChange={(v) => set({ visibility: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="private">Private — code only</SelectItem>
                                        <SelectItem value="public">Public — listed in the browser</SelectItem>
                                    </SelectContent>
                                </Select>
                            </Field>
                            <Field label="Bidding mode">
                                <Select value={form.auctionType} onValueChange={(v) => set({ auctionType: v })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="open">Open — live escalating bids</SelectItem>
                                        <SelectItem value="sealed">Sealed — hidden until reveal</SelectItem>
                                    </SelectContent>
                                </Select>
                            </Field>
                        </div>
                    </SectionCard>

                    <SectionCard title="Tournament format and scoring" subtitle="The chosen format is used for every fixture and its active scoring version is saved with each completed match.">
                        <div className="grid gap-2 sm:grid-cols-3">
                            {[
                                ["T20", "20 overs · fast-paced scoring and short-format rate thresholds."],
                                ["ODI", "50 overs · uses its own active scoring configuration."],
                                ["Test", "Four innings · long-form simulation with draw and follow-on outcomes."],
                            ].map(([value, description]) => (
                                <button
                                    key={value}
                                    type="button"
                                    aria-pressed={form.matchFormat === value}
                                    onClick={() => set({ matchFormat: value })}
                                    className={cn(
                                        "rounded-lg border p-3 text-left transition",
                                        form.matchFormat === value ? "border-primary/50 bg-primary/10" : "border-border/60 bg-secondary/20",
                                    )}
                                >
                                    <span className="font-heading text-sm font-semibold">{value}</span>
                                    <span className="mt-1 block text-[10.5px] leading-relaxed text-muted-foreground">{description}</span>
                                </button>
                            ))}
                        </div>
                        {selectedScoring ? (
                            <div className="mt-3 rounded-lg border border-border/60 bg-background/50 p-3">
                                <p className="text-[11px] font-semibold">{selectedScoring.configuration_name} · v{selectedScoring.version}</p>
                                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                                    {[
                                        ["Batting", selectedScoring.batting_rules],
                                        ["Bowling", selectedScoring.bowling_rules],
                                        ["Fielding", selectedScoring.fielding_rules],
                                    ].map(([group, rules]) => (
                                        <div key={group}>
                                            <p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{group}</p>
                                            <div className="mt-1 space-y-0.5">
                                                {Object.entries(rules || {})
                                                    .filter(([, value]) => typeof value === "number")
                                                    .map(([key, value]) => (
                                                        <p key={key} className="flex justify-between gap-2 text-[10px]">
                                                            <span className="truncate text-muted-foreground">{key.replaceAll("_", " ")}</span>
                                                            <span className={value < 0 ? "text-destructive" : "text-emerald-500"}>{value > 0 ? `+${value}` : value}</span>
                                                        </p>
                                                    ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                <p className="mt-2 text-[10px] text-muted-foreground">
                                    Rate thresholds and milestones are versioned with the match.
                                    {selectedScoring.minimum_overs_for_economy == null
                                        ? " Economy-rate scoring is disabled until an administrator configures its minimum-over eligibility."
                                        : ` Economy-rate eligibility begins at ${selectedScoring.minimum_overs_for_economy} overs.`}
                                </p>
                            </div>
                        ) : (
                            <p className="mt-3 text-[11px] text-muted-foreground">Scoring defaults are being loaded. Format selection is still saved with the room.</p>
                        )}
                    </SectionCard>

                    <SectionCard title="Player pool">
                        <div className="flex gap-2">
                            {[
                                ["all", "All available players"],
                                ["manual", "Manually selected players"],
                            ].map(([value, label]) => (
                                <button
                                    key={value}
                                    type="button"
                                    onClick={() => set({ playerSelection: value })}
                                    className={cn(
                                        "flex-1 rounded-lg border px-3 py-2 text-[12.5px] font-medium transition",
                                        form.playerSelection === value ? "border-primary/50 bg-primary/12 text-primary" : "border-border bg-secondary/40 text-muted-foreground",
                                    )}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                        {form.playerSelection === "manual" ? (
                            <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-border/60">
                                {players.map((player) => {
                                    const selected = form.selectedPlayerIds.includes(player.id);
                                    return (
                                        <label key={player.id} className="flex items-center gap-2 border-b border-border/40 px-3 py-2 text-[12.5px]">
                                            <input
                                                type="checkbox"
                                                checked={selected}
                                                onChange={(e) => set({
                                                    selectedPlayerIds: e.target.checked
                                                        ? [...form.selectedPlayerIds, player.id]
                                                        : form.selectedPlayerIds.filter((id) => id !== player.id),
                                                })}
                                                className="h-4 w-4 accent-[hsl(var(--primary))]"
                                            />
                                            <span className="flex-1">{player.full_name}</span>
                                            <span className="num text-muted-foreground">{player.base_price ?? "—"}</span>
                                        </label>
                                    );
                                })}
                            </div>
                        ) : <p className="mt-3 text-[11.5px] text-muted-foreground">{players.length} available players in the central database.</p>}
                    </SectionCard>

                    <SectionCard title="Bidder performance rating" subtitle="Choose how the separate 0–100 bidder rating is weighted. Values must total 100.">
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {[
                                ["playerPerformance", "Player performance"],
                                ["teamMatch", "Team match results"],
                                ["squadComposition", "Squad balance"],
                                ["auctionEfficiency", "Buying efficiency"],
                                ["leadership", "Captain / vice-captain"],
                                ["consistency", "Match consistency"],
                            ].map(([key, label]) => (
                                <Field key={key} label={`${label} — points`}>
                                    <Input
                                        type="number"
                                        min={0}
                                        max={100}
                                        step={1}
                                        value={form.bidderScoringWeights[key]}
                                        onChange={(event) => set({
                                            bidderScoringWeights: {
                                                ...form.bidderScoringWeights,
                                                [key]: event.target.value,
                                            },
                                        })}
                                    />
                                </Field>
                            ))}
                        </div>
                        <p className={`mt-3 text-[11px] ${Object.values(form.bidderScoringWeights).reduce((sum, weight) => sum + Number(weight), 0) === 100 ? "text-primary" : "text-destructive"}`}>
                            Current weighting: {Object.values(form.bidderScoringWeights).reduce((sum, weight) => sum + Number(weight), 0)} / 100
                        </p>
                    </SectionCard>

                    <SectionCard title="Purse and squad">
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            <Field label="Purse per team"><Input type="number" value={form.purseLimit} onChange={(e) => set({ purseLimit: e.target.value })} /></Field>
                            <Field label="Minimum required squad"><Input type="number" min={1} max={15} value={form.minSquadSize} onChange={(e) => set({ minSquadSize: e.target.value, squadSize: e.target.value })} /></Field>
                            <Field label="Maximum squad size"><Input type="number" min={1} max={15} value={form.maxSquadSize} onChange={(e) => set({ maxSquadSize: e.target.value })} /></Field>
                            <Field label="Max bidders"><Input type="number" min={2} max={10} value={form.maxBidders} onChange={(e) => set({ maxBidders: e.target.value })} /></Field>
                            <Field label="Reserve players"><Input type="number" value={form.reservePlayers} onChange={(e) => set({ reservePlayers: e.target.value })} /></Field>
                            <Field label="Minimum player price"><Input type="number" value={form.minPlayerPrice} onChange={(e) => set({ minPlayerPrice: e.target.value })} /></Field>
                            <Field label={form.auctionType === "open" ? "Initial open-bid timer (seconds)" : "Sealed timer (seconds)"}><Input type="number" min={1} max={600} step={1} value={form.bidTimerSeconds} onChange={(e) => set({ bidTimerSeconds: e.target.value })} /><p className="mt-1 text-[10.5px] text-muted-foreground">Host-controlled starting countdown for each newly nominated player (1–600 seconds).</p></Field>
                            <Field label="Reset after each accepted bid (seconds)"><Input type="number" min={1} max={600} step={1} value={form.resetTimerSeconds} onChange={(e) => set({ resetTimerSeconds: e.target.value })} /><p className="mt-1 text-[10.5px] text-muted-foreground">For open bidding, every accepted bid resets the clock to this host-defined duration, except when the final-window rule applies.</p></Field>
                            <Field label="Sealed window (seconds)"><Input type="number" value={form.sealedDurationSeconds} onChange={(e) => set({ sealedDurationSeconds: e.target.value })} /></Field>
                            <Field label="Bid increment method">
                                <Select value={form.bidIncrementMode} onValueChange={(value) => set({ bidIncrementMode: value })}>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                    <SelectContent><SelectItem value="multiplier">Multiplier / tier based</SelectItem><SelectItem value="fixed">Fixed increment</SelectItem></SelectContent>
                                </Select>
                            </Field>
                            {form.bidIncrementMode === "multiplier" ? (
                                <>
                                    <Field label="Base bid increment"><Input type="number" min={1} value={form.baseBidIncrement} onChange={(e) => set({ baseBidIncrement: e.target.value })} /></Field>
                                    <Field label="Bid multipliers"><Input value={form.allowedBidMultipliers.join(",")} onChange={(e) => set({ allowedBidMultipliers: e.target.value.split(",").map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v > 0) })} /></Field>
                                </>
                            ) : <Field label="Fixed bid increment"><Input type="number" min={1} value={form.fixedBidIncrement} onChange={(e) => set({ fixedBidIncrement: e.target.value })} /></Field>}
                            <Field label="Minimum custom bid increment"><Input type="number" min={1} value={form.minimumCustomBidIncrement} onChange={(e) => set({ minimumCustomBidIncrement: e.target.value })} /></Field>
                            <Field label={"Final-window reset (seconds)"}>
                                <Input type="number" min={0} max={600} step={1} value={form.countdownExtensionSeconds} onChange={(e) => set({ countdownExtensionSeconds: e.target.value })} />
                                <p className="mt-1 text-[10.5px] text-muted-foreground">For open bidding, a valid bid received with this many seconds or less remaining resets the countdown to this duration. Set 0 to disable the final-window override.</p>
                            </Field>
                            <div className="sm:col-span-2 lg:col-span-3 rounded-lg border border-border/60 bg-secondary/20 p-3">
                                <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-primary">Bidder hold settings</p>
                                <div className="grid gap-3 sm:grid-cols-3">
                                    <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
                                        <input type="checkbox" checked={form.bidderHoldEnabled} onChange={(e) => set({ bidderHoldEnabled: e.target.checked })} className="h-4 w-4 accent-[hsl(var(--primary))]" /> Enable bidder hold
                                    </label>
                                    <Field label="Maximum holds per player">
                                        <Input type="number" min={0} max={10} disabled={!form.bidderHoldEnabled} value={form.maxHoldsPerPlayer} onChange={(e) => set({ maxHoldsPerPlayer: e.target.value })} />
                                    </Field>
                                    <Field label="Hold duration (seconds)">
                                        <Input type="number" min={5} max={180} disabled={!form.bidderHoldEnabled} value={form.holdDurationSeconds} onChange={(e) => set({ holdDurationSeconds: e.target.value })} />
                                    </Field>
                                </div>
                                <p className="mt-2 text-[10.5px] text-muted-foreground">The hold allowance is shared by all bidders and resets for each newly nominated player. Current bid time is preserved.</p>
                            </div>
                            <div className="flex items-end">
                                <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                                    <input type="checkbox" checked={form.autoNominate} onChange={(e) => set({ autoNominate: e.target.checked })} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                                    Auto-nominate next player
                                </label>
                            </div>
                            <div className="flex items-end">
                                <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                                    <input type="checkbox" checked={form.allInEnabled} onChange={(e) => set({ allInEnabled: e.target.checked })} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                                    Enable All-In bidding
                                </label>
                            </div>
                            <div className="flex items-end">
                                <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                                    <input type="checkbox" checked={form.customBiddingEnabled} onChange={(e) => set({ customBiddingEnabled: e.target.checked })} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                                    Enable custom bidding (must follow increment)
                                </label>
                            </div>
                        </div>
                    </SectionCard>
                </div>

                <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
                    <SectionCard title="Pool check">
                        <div className="space-y-3 text-[13px]">
                            <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Required squad players</span>
                                <span className="num font-semibold">{poolRequirement.requiredSquadPlayers}</span>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Reserve players</span>
                                <span className="num font-semibold">{poolRequirement.reservePlayers}</span>
                            </div>
                            <div className="flex items-center justify-between border-t border-border/50 pt-2">
                                <span className="font-semibold text-foreground">Total required player pool</span>
                                <span className="num text-base font-bold">{required}</span>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Eligible players</span>
                                <span className="num font-semibold">
                                    {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : available ?? "—"}
                                </span>
                            </div>
                            {shortfall > 0 && !checking && (
                                <div className="flex gap-2 rounded-lg border border-accent/40 bg-accent/10 p-2.5 text-[11.5px] text-accent">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    <span>{shortfall} additional eligible players are required to meet the configured pool requirement. No players will be invented to fill the gap.</span>
                                </div>
                            )}
                            {shortfall === 0 && available != null && !checking && (
                                <div className="flex gap-2 rounded-lg border border-primary/40 bg-primary/10 p-2.5 text-[11.5px] text-primary">
                                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    <span>Enough players for a full auction plus the reserve buffer.</span>
                                </div>
                            )}
                            <div className="flex items-center gap-2 border-t border-border/60 pt-3 text-[11.5px] text-muted-foreground">
                                <Users className="h-3.5 w-3.5" /> {form.maxBidders} teams · {form.purseLimit} cr each
                            </div>
                        </div>
                    </SectionCard>

                    {error ? <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">{error}</p> : null}

                    <Button className="w-full gap-1.5" size="lg" disabled={submitting || checking || (available != null && shortfall > 0)} onClick={submit}>
                        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                        {submitting ? "Creating room…" : "Create room"}
                    </Button>
                    <p className="text-center text-[11px] text-muted-foreground">Each room stores a snapshot of the Host-managed player pool and Base Prices.</p>
                </div>
            </div>
        </div>
    );
}

function Field({ label, children }) {
    return (
        <div className="space-y-1.5">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</Label>
            {children}
        </div>
    );
}