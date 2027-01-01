import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Loader2, RotateCcw, Save } from "lucide-react";
import { getScoringConfigurations, saveScoringConfiguration } from "@/lib/admin-fns";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authed/admin/scoring")({
    head: () => ({ meta: [{ title: "Fantasy scoring management — Cricket Auction Arena" }] }),
    component: ScoringManagementPage,
});

const FORMATS = ["T20", "ODI", "Test"];

function editableConfiguration(row) {
    const {
        id, version, scoring_version: scoringVersion, is_active: isActive,
        created_by: createdBy, created_at: createdAt, created_date: createdDate,
        updated_date: updatedDate, ...configuration
    } = row;
    return configuration;
}

function ScoringManagementPage() {
    const load = useServerFn(getScoringConfigurations);
    const save = useServerFn(saveScoringConfiguration);
    const [configurations, setConfigurations] = useState([]);
    const [format, setFormat] = useState("T20");
    const [selectedId, setSelectedId] = useState("");
    const [editor, setEditor] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const formatRows = useMemo(
        () => configurations.filter((row) => row.format === format).sort((a, b) => b.version - a.version),
        [configurations, format],
    );
    const selected = formatRows.find((row) => row.id === selectedId) || formatRows[0] || null;

    const refresh = async () => {
        const result = await load();
        if (!result.ok) throw new Error(result.error || "Could not load scoring history.");
        setConfigurations(result.configurations);
        const currentFormat = result.configurations.find((row) => row.format === format && row.is_active)
            || result.configurations.find((row) => row.format === format);
        if (currentFormat) {
            setSelectedId(currentFormat.id);
            setEditor(JSON.stringify(editableConfiguration(currentFormat), null, 2));
        }
    };

    useEffect(() => {
        refresh().catch((loadError) => setError(loadError.message || "Could not load scoring configurations."));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const changeFormat = (nextFormat) => {
        setFormat(nextFormat);
        const row = configurations.find((item) => item.format === nextFormat && item.is_active)
            || configurations.find((item) => item.format === nextFormat);
        if (row) {
            setSelectedId(row.id);
            setEditor(JSON.stringify(editableConfiguration(row), null, 2));
        }
    };

    const chooseVersion = (row) => {
        setSelectedId(row.id);
        setEditor(JSON.stringify(editableConfiguration(row), null, 2));
    };

    const saveVersion = async (configurationText = editor) => {
        setError("");
        let parsed;
        try {
            parsed = JSON.parse(configurationText);
        } catch {
            setError("The scoring rules must be valid JSON before saving.");
            return;
        }
        setBusy(true);
        try {
            const result = await save({
                data: { format, configurationJson: JSON.stringify(parsed) },
            });
            if (!result.ok) {
                setError(result.error || "Could not save this scoring version.");
                return;
            }
            toast.success(`${format} scoring v${result.configuration.version} activated.`);
            await refresh();
        } catch (saveError) {
            setError(saveError.message || "Could not save scoring rules.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <PageHeader
                eyebrow="Administrator tools"
                title="Fantasy scoring management"
                description="Scoring versions are immutable once saved. Activating a new version affects future matches; completed matches retain their scoring snapshot."
            />
            <SectionCard title="Format and version history" subtitle="Restore a past version by selecting it and saving it as a new active version.">
                <div className="flex flex-wrap gap-2">
                    {FORMATS.map((item) => (
                        <Button
                            key={item}
                            size="sm"
                            variant={format === item ? "default" : "outline"}
                            onClick={() => changeFormat(item)}
                        >
                            {item}
                        </Button>
                    ))}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                    {formatRows.map((row) => (
                        <button
                            key={row.id}
                            type="button"
                            onClick={() => chooseVersion(row)}
                            className={`rounded-lg border px-3 py-2 text-left text-[11px] transition ${
                                selected?.id === row.id ? "border-primary/50 bg-primary/10" : "border-border/60 bg-secondary/20"
                            }`}
                        >
                            <span className="block font-semibold">v{row.version}{row.is_active ? " · Active" : ""}</span>
                            <span className="text-muted-foreground">{row.configuration_name}</span>
                        </button>
                    ))}
                </div>
                {!selected ? <p className="mt-4 text-sm text-muted-foreground">Preparing the initial format configurations…</p> : null}
            </SectionCard>

            {selected ? (
                <SectionCard
                    className="mt-4"
                    title={`${format} rules editor`}
                    subtitle="Edit the JSON rule object. Empty eligibility settings leave that rate adjustment disabled until configured."
                >
                    <label className="sr-only" htmlFor="scoring-config-json">Scoring configuration JSON</label>
                    <textarea
                        id="scoring-config-json"
                        value={editor}
                        onChange={(event) => setEditor(event.target.value)}
                        spellCheck={false}
                        className="min-h-[28rem] w-full rounded-lg border border-border bg-background p-3 font-mono text-[11px] leading-relaxed"
                    />
                    {error ? <p role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">{error}</p> : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                        <Button disabled={busy} onClick={saveVersion}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                            Save as active version
                        </Button>
                        <Button
                            variant="outline"
                            disabled={busy || selected.is_active}
                            onClick={() => saveVersion(JSON.stringify(editableConfiguration(selected), null, 2))}
                        >
                            <RotateCcw className="h-4 w-4" /> Restore selected version
                        </Button>
                        {selected.is_active ? <span className="inline-flex items-center gap-1 text-[11px] text-primary"><Check className="h-3.5 w-3.5" /> Selected version is active</span> : null}
                    </div>
                </SectionCard>
            ) : null}
        </div>
    );
}
