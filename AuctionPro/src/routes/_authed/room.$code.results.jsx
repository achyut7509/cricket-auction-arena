import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Trophy, Users } from "lucide-react";
import { getRoomResults } from "@/lib/server-fns";
import { PageHeader, SectionCard } from "@/components/common/Kit";
import { StatusPill } from "@/components/common/Badges";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function zipStored(files, mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    const encoder = new TextEncoder();
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const [name, content] of files) {
        const nameBytes = encoder.encode(name);
        const data = encoder.encode(content);
        const crc = crc32(data);
        const local = new Uint8Array(30 + nameBytes.length + data.length);
        const localView = new DataView(local.buffer);
        localView.setUint32(0, 0x04034b50, true);
        localView.setUint16(4, 20, true);
        localView.setUint32(14, crc, true);
        localView.setUint32(18, data.length, true);
        localView.setUint32(22, data.length, true);
        localView.setUint16(26, nameBytes.length, true);
        local.set(nameBytes, 30);
        local.set(data, 30 + nameBytes.length);
        locals.push(local);

        const central = new Uint8Array(46 + nameBytes.length);
        const centralView = new DataView(central.buffer);
        centralView.setUint32(0, 0x02014b50, true);
        centralView.setUint16(4, 20, true);
        centralView.setUint16(6, 20, true);
        centralView.setUint32(16, crc, true);
        centralView.setUint32(20, data.length, true);
        centralView.setUint32(24, data.length, true);
        centralView.setUint16(28, nameBytes.length, true);
        centralView.setUint32(42, offset, true);
        central.set(nameBytes, 46);
        centrals.push(central);
        offset += local.length;
    }
    const centralSize = centrals.reduce((sum, entry) => sum + entry.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, files.length, true);
    endView.setUint16(10, files.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    return new Blob([...locals, ...centrals, end], { type: mime });
}

function roomCompletionDate(room) {
    const value = room.completed_at || room.ended_at || room.updated_date || "";
    return typeof value === "number" ? new Date(value).toISOString() : value;
}

export const Route = createFileRoute("/_authed/room/$code/results")({
    head: () => ({ meta: [{ title: "Auction results — Cricket Auction Arena" }] }),
    component: ResultsPage,
});

function ResultsPage() {
    const { code } = Route.useParams();
    const load = useServerFn(getRoomResults);
    const [data, setData] = useState(null);
    const [error, setError] = useState("");

    useEffect(() => {
        let alive = true;
        load({ data: { roomCode: code } })
            .then((res) => { if (alive) { if (res.ok) setData(res); else setError(res.error); } })
            .catch((e) => { if (alive) setError(e.message || "Could not load results."); });
        return () => { alive = false; };
    }, [load, code]);

    const teams = useMemo(() => {
        if (!data) return [];
        const pool = new Map(data.pool.map((p) => [p.player_key, p]));
        return data.participants.filter((p) => !p.is_spectator && p.participant_role !== "spectator").map((p) => {
            const squad = data.squads
                .filter((s) => s.participant_id === p.id)
                .map((s) => ({ ...s, pool: pool.get(s.player_key) || {} }))
                .sort((a, b) => (a.batting_order || 99) - (b.batting_order || 99));
            const bat = squad.slice().sort((a, b) => (b.pool.batting_score || 0) - (a.pool.batting_score || 0)).slice(0, 7);
            const bowl = squad.slice().sort((a, b) => (b.pool.bowling_score || 0) - (a.pool.bowling_score || 0)).slice(0, 5);
            const allRounders = squad.filter((s) => s.pool.playing_role === "All-rounder").length;
            const keepers = squad.filter((s) => s.pool.playing_role === "Wicketkeeper" || s.is_keeper).length;
            const spent = squad.reduce((sum, player) => sum + Number(player.purchase_price || 0), 0);
            const startingPurse = Number(p.purse_total ?? data.room.purse_limit ?? 0);
            const highest = squad.reduce((a, s) => Math.max(a, Number(s.purchase_price || 0)), 0);
            return {
                participant: p,
                squad,
                spent,
                startingPurse,
                remaining: Math.max(0, startingPurse - spent),
                average: squad.length ? Math.round((spent / squad.length) * 10) / 10 : 0,
                highest,
                batting: Math.round(bat.reduce((a, s) => a + (s.pool.batting_score || 0), 0)),
                bowling: Math.round(bowl.reduce((a, s) => a + (s.pool.bowling_score || 0), 0)),
                allRounders,
                keepers,
                short: Math.max(0, (data.room.squad_size || 11) - squad.length),
            };
        });
    }, [data]);

    const room = data?.room;
    const exportData = useMemo(() => {
        if (!data) return null;
        const value = (v) => v === undefined || v === null ? "" : v;
        const owner = (participant) => participant.display_name || participant.user_name || participant.owner_name || participant.team_name || "";
        const sold = data.pool.filter((p) => String(p.status).toLowerCase() === "sold").length;
        const unsold = data.pool.filter((p) => String(p.status).toLowerCase() === "unsold").length;
        const completedAt = roomCompletionDate(data.room);
        const overview = [
            ["Field", "Value"],
            ["Auction name", value(data.room.name)], ["Auction ID", value(data.room.id)],
            ["Auction code", value(data.room.room_code)], ["Auction creator / host", value(data.room.created_by_display_name || data.room.host_name || "")],
            ["Auction creation date", value(data.room.created_date)], ["Auction completion date", completedAt],
            ["Participating teams", teams.length], ["Player pool size", data.pool.length],
            ["Players sold", sold], ["Players unsold", unsold],
            ["Configured purse per team", value(data.room.purse_limit)], ["Configured squad size", value(data.room.squad_size)],
            ["Minimum player price", value(data.room.min_player_price)], ["Bidding increment method", value(data.room.bid_increment_mode || "")],
            ["Base bid increment", value(data.room.base_bid_increment)], ["Fixed bid increment", value(data.room.fixed_bid_increment)],
            ["Bid multipliers", Array.isArray(data.room.allowed_bid_multipliers) ? data.room.allowed_bid_multipliers.join(", ") : value(data.room.allowed_bid_multipliers)],
            ["Minimum custom bid increment", value(data.room.minimum_custom_bid_increment)], ["Auction status", value(data.room.status)],
        ];
        const financial = [["Team Name", "Team Owner", "Starting Purse", "Players Purchased", "Total Amount Spent", "Remaining Purse", "Squad Capacity", "Remaining Slots", "Average Purchase Price", "Highest Purchase", "Lowest Purchase"]];
        const purchases = [["Auction Name", "Team Name", "Team Owner", "Player Name", "Player ID", "Player Role", "Nationality", "Base Price", "Final Purchase Price", "Winning Bidder", "Purchase Status", "Purchase Sequence", "Player Statistics"]];
        teams.forEach((team) => {
            const p = team.participant;
            financial.push([p.team_name, owner(p), Number(team.startingPurse ?? data.room.purse_limit ?? 0), team.squad.length, team.spent, team.remaining, Number(data.room.squad_size || 0), team.short, team.average, team.highest, team.squad.length ? Math.min(...team.squad.map((x) => Number(x.purchase_price || 0))) : 0]);
            team.squad.forEach((s, index) => {
                const poolPlayer = s.pool || {};
                const stats = Object.fromEntries(Object.entries(poolPlayer).filter(([k, v]) => /score|runs|wickets|average|strike|economy|matches|centur|fifty|catch|stump/i.test(k) && ["string", "number", "boolean"].includes(typeof v)));
                purchases.push([data.room.name, p.team_name, owner(p), s.player_name || poolPlayer.full_name, s.player_key || poolPlayer.player_key || poolPlayer.id, poolPlayer.playing_role || poolPlayer.role || "", poolPlayer.nationality || poolPlayer.country || "", poolPlayer.base_price ?? "", s.purchase_price ?? "", s.winning_bidder_name || p.display_name || p.team_name, "SOLD", s.purchase_sequence || s.purchase_order || s.batting_order || index + 1, JSON.stringify(stats)]);
            });
        });
        const poolRows = [["Auction Name", "Player Name", "Player ID", "Role", "Nationality", "Base Price", "Final Purchase Price", "Winning Team", "Player Status", "Nomination Sequence", "Player Statistics"]];
        data.pool.forEach((p) => {
            const stats = Object.fromEntries(Object.entries(p).filter(([k, v]) => /score|runs|wickets|average|strike|economy|matches|centur|fifty|catch|stump/i.test(k) && ["string", "number", "boolean"].includes(typeof v)));
            poolRows.push([data.room.name, p.full_name, p.player_key || p.id, p.playing_role || p.role || "", p.nationality || p.country || "", p.base_price ?? "", p.sold_price ?? "", p.sold_to_team || "", String(p.status || "unknown").toUpperCase(), p.nomination_order ?? "", JSON.stringify(stats)]);
        });
        const bidRows = [["Player Name", "Bidder", "Team", "Bid Amount", "Bid Increment", "Bid Timestamp", "Winning Bid", "Bid Status", "Bid ID"]];
        const previousByPlayer = new Map();
        [...data.bids].sort((a,b) => new Date(a.created_date || a.bid_at || 0) - new Date(b.created_date || b.bid_at || 0)).forEach((bid) => {
            const participant = data.participants.find((p) => p.id === bid.participant_id || p.id === bid.bidder_id);
            const playerKey = bid.player_key || bid.player_id || bid.lot_key || bid.player_name || "unknown";
            const amount = Number(bid.amount ?? bid.bid_amount ?? bid.price ?? 0);
            const prior = previousByPlayer.get(playerKey);
            const increment = bid.increment ?? bid.bid_increment ?? (prior === undefined ? amount : amount - prior);
            previousByPlayer.set(playerKey, amount);
            bidRows.push([bid.player_name || bid.lot_name || "", bid.bidder_name || bid.created_by_name || participant?.display_name || "", participant?.team_name || bid.team_name || "", bid.amount ?? bid.bid_amount ?? bid.price ?? "", increment, bid.created_date || bid.bid_at || "", bid.status === "winning" || bid.is_winning ? "YES" : "NO", bid.status || "", bid.id || ""]);
        });
        return { overview, financial, purchases, pool: poolRows, bids: bidRows };
    }, [data, teams]);

    if (error) return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-destructive">{error}</div>;
    if (!data) return <div className="space-y-3"><Skeleton className="h-12 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div>;

    const exportCsv = () => {
        const csv = (rows) => rows.map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
        const files = [
            ["auction_overview.csv", exportData.overview],
            ["team_financial_summary.csv", exportData.financial],
            ["team_player_purchases.csv", exportData.purchases],
            ["complete_player_pool.csv", exportData.pool],
            ["bid_history.csv", exportData.bids],
        ].map(([name, rows]) => [name, "\ufeff" + csv(rows)]);
        const url = URL.createObjectURL(zipStored(files, "application/zip"));
        const link = document.createElement("a"); link.href = url; link.download = `${room.name || "auction"}-complete-results-csv.zip`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const exportXlsx = () => {
        const sheets = [
            ["Auction Overview", exportData.overview], ["Team Financial Summary", exportData.financial],
            ["Team Player Purchases", exportData.purchases], ["Complete Player Pool", exportData.pool], ["Bid History", exportData.bids],
        ];
        const colName = (n) => { let out = ""; for (let x = n + 1; x; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(65 + ((x - 1) % 26)) + out; return out; };
        const xml = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        const sheetXml = (rows, sheetIndex) => {
            const widths = Array.from({ length: Math.max(...rows.map((r) => r.length)) }, (_, i) => Math.min(48, Math.max(12, ...rows.map((r) => String(r[i] ?? "").length + 2))));
            const cols = widths.map((w, i) => `<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("");
            const body = rows.map((row, ri) => `<row r="${ri+1}">${row.map((v, ci) => {
                const ref = `${colName(ci)}${ri+1}`; const n = typeof v === "number" && Number.isFinite(v);
                const currencyCols = sheetIndex === 1 ? [2,4,5,8,9,10] : sheetIndex === 2 ? [7,8] : sheetIndex === 3 ? [5,6] : sheetIndex === 4 ? [3,4] : [];
                const style = ri === 0 ? 1 : (n && currencyCols.includes(ci) ? 2 : 0);
                return n ? `<c r="${ref}" s="${style}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr" s="${ri===0?1:0}"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
            }).join("")}</row>`).join("");
            const lastCol = colName(Math.max(0, widths.length - 1));
            return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData><autoFilter ref="A1:${lastCol}${rows.length}"/></worksheet>`;
        };
        const contentOverrides = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("");
        const sheetRefs = sheets.map(([name], i) => `<sheet name="${xml(name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("");
        const rels = sheets.map((_, i) => `<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join("");
        const files = [
            ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${contentOverrides}</Types>`],
            ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
            ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetRefs}</sheets></workbook>`],
            ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
            ["xl/styles.xml", `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="₹#,##0.00"/></numFmts><fonts count="2"><font><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="10"/><name val="Aptos"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17365D"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf fontId="0" fillId="0" borderId="0" xfId="0"/><xf fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
            ...sheets.map(([name, rows], i) => [`xl/worksheets/sheet${i+1}.xml`, sheetXml(rows, i)]),
        ];
        const url = URL.createObjectURL(zipStored(files)); const link = document.createElement("a"); link.href = url; link.download = `${room.name || "auction"}-complete-results.xlsx`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <div>
            <Link to="/room/$code" params={{ code }} className="mb-3 inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" /> Back to room
            </Link>
            <PageHeader
                eyebrow="Auction results"
                title={room.name}
                description={`${room.description || "Host-managed player pool"} · ${room.purse_limit} credits purse`}
                actions={
                    <>
                        <StatusPill status={room.status} />
                        <Button size="sm" variant="outline" onClick={exportCsv}>Export CSV</Button>
                        <Button size="sm" variant="outline" onClick={exportXlsx}>Export XLSX</Button>
                        <Button asChild size="sm" variant="outline"><Link to="/room/$code/match" params={{ code }}>Matches</Link></Button>
                    </>
                }
            />

            {(data.auctionResults || []).length > 0 ? <SectionCard title="Auction round history" subtitle="Each completed round is stored separately, including its bids and financial summary" bodyClassName="p-0">
                <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-[11.5px]"><thead className="bg-secondary/40 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="p-3">Round</th><th className="p-3">Completed</th><th className="p-3">Completion mode</th><th className="p-3 text-right">Sold</th><th className="p-3 text-right">Unsold</th><th className="p-3 text-right">Round spend</th></tr></thead><tbody>{[...(data.auctionResults || [])].sort((a, b) => Number(a.auction_round || 1) - Number(b.auction_round || 1)).map((round) => <tr key={round.id} className="border-t border-border/50"><td className="p-3 font-semibold">{Number(round.auction_round || 1) === 1 ? "Main auction" : `Unsold round ${round.auction_round}`}</td><td className="p-3 text-muted-foreground">{round.completed_at ? new Date(round.completed_at).toLocaleString() : "—"}</td><td className="p-3">{round.was_force_ended ? "Super Admin force end" : "Normal completion"}</td><td className="p-3 text-right num">{round.round_sold ?? round.total_sold ?? 0}</td><td className="p-3 text-right num">{round.round_unsold ?? round.total_unsold ?? 0}</td><td className="p-3 text-right num">{Number(round.round_spent ?? round.total_spent ?? 0).toLocaleString("en-IN")}</td></tr>)}</tbody></table></div>
            </SectionCard> : null}

            <SectionCard title="Team comparison" bodyClassName="p-0">
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-[12.5px]">
                        <thead>
                            <tr className="border-b border-border/60 text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                                <th className="px-4 py-2">Team</th>
                                <th className="px-2 py-2 text-right">Squad</th>
                                <th className="px-2 py-2 text-right">Spent</th>
                                <th className="px-2 py-2 text-right">Left</th>
                                <th className="px-2 py-2 text-right">Avg</th>
                                <th className="px-2 py-2 text-right">Top buy</th>
                                <th className="px-2 py-2 text-right">Bat</th>
                                <th className="px-2 py-2 text-right">Bowl</th>
                                <th className="px-2 py-2 text-right">AR</th>
                                <th className="px-4 py-2 text-right">WK</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/50">
                            {teams.map((t) => (
                                <tr key={t.participant.id} className={t.short ? "bg-destructive/5" : ""}>
                                    <td className="px-4 py-2">
                                        <span className="font-medium">{t.participant.team_name}</span>
                                        {t.participant.is_host ? <span className="ml-1.5 rounded bg-accent/15 px-1 text-[9px] uppercase text-accent">Host</span> : null}
                                        {t.short ? <span className="ml-1.5 text-[10.5px] text-destructive">{t.short} short</span> : null}
                                    </td>
                                    <td className="px-2 py-2 text-right num">{t.squad.length}/{room.squad_size}</td>
                                    <td className="px-2 py-2 text-right num">{t.spent}</td>
                                    <td className="px-2 py-2 text-right num text-muted-foreground">{t.remaining}</td>
                                    <td className="px-2 py-2 text-right num">{t.average}</td>
                                    <td className="px-2 py-2 text-right num text-accent">{t.highest}</td>
                                    <td className="px-2 py-2 text-right num">{t.batting}</td>
                                    <td className="px-2 py-2 text-right num">{t.bowling}</td>
                                    <td className="px-2 py-2 text-right num">{t.allRounders}</td>
                                    <td className="px-4 py-2 text-right num">{t.keepers}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </SectionCard>

            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {teams.map((t) => (
                    <SectionCard key={t.participant.id} title={t.participant.team_name} subtitle={`${t.squad.length} players · ${t.remaining} credits left`} bodyClassName="p-0">
                        {t.squad.length === 0 ? (
                            <p className="flex items-center justify-center gap-1.5 px-4 py-8 text-[12px] text-muted-foreground"><Users className="h-3.5 w-3.5" /> No players bought</p>
                        ) : (
                            <ul className="divide-y divide-border/50">
                                {t.squad.map((s) => (
                                    <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-1.5 text-[12px]">
                                        <span className="flex min-w-0 items-center gap-1.5">
                                            <span className="num w-4 text-[10px] text-muted-foreground">{s.batting_order}</span>
                                            <span className="truncate">{s.player_name}</span>
                                            {s.pool.playing_role ? <span className="shrink-0 text-[9.5px] uppercase text-muted-foreground">{s.pool.playing_role.slice(0, 3)}</span> : null}
                                        </span>
                                        <span className="num shrink-0 text-muted-foreground">{s.purchase_price}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </SectionCard>
                ))}
            </div>

            {teams.some((t) => t.short > 0) && room.status === "AUCTION_LIVE" ? (
                <div className="mt-4 flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 p-3 text-[12.5px] text-accent">
                    <Trophy className="h-4 w-4" /> Some teams still need players — keep nominating from the reserve pool.
                </div>
            ) : null}
        </div>
    );
}