import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock3, Loader2, Lock, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { getBidIncrementValidation, getNextMinimumBid, getQuickBidCards, getRoomBidIncrement } from "@/lib/bid-rules";
import { calculateBidderHoldState } from "@/lib/auction-calculations";

function newKey() {
    return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function formatInr(value) {
    const amount = Number.isSafeInteger(Number(value)) ? Number(value) : 0;
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);
}

function PurseSummary({ summary }) {
    if (!summary) return null;
    const cards = [
        ["Purse left", formatInr(summary.remaining)],
        ["Max you can bid", formatInr(summary.maximum)],
        ["Players needed", summary.playersNeeded],
    ];
    return (
        <div className="grid grid-cols-3 gap-1.5 border-t border-border/60 px-3 py-2.5">
            {cards.map(([label, value]) => (
                <div key={label} className="min-w-0 rounded-lg border border-border/70 bg-background/60 px-2 py-1.5">
                    <p className="truncate text-[8px] text-muted-foreground">{label}</p>
                    <p className="num mt-0.5 truncate text-[12px] font-bold text-foreground">{value}</p>
                </div>
            ))}
        </div>
    );
}

export function BidConsole({
    room, me, maxBid, nextMin, remaining, purseSummary, onBid, onSealedBid,
    onUseHold, mySealedBid, busy, isLive,
}) {
    const increment = getRoomBidIncrement(room);
    const currentBid = Number(room?.current_high_bid || 0);
    const basePrice = Number(room?.current_lot_base || 0);
    const timerSeconds = Math.max(1, Number(room?.bid_timer_seconds || 60));
    const lateBidSeconds = Math.max(0, Number(room?.countdown_extension_seconds ?? 15));
    const lateBidThresholdMs = lateBidSeconds * 1000;
    const timerProgress = Math.max(0, Math.min(100, (remaining / (timerSeconds * 1000)) * 100));
    const [amount, setAmount] = useState(nextMin || basePrice || 0);
    const [customAmount, setCustomAmount] = useState("");
    const [customError, setCustomError] = useState("");
    const [pendingAmounts, setPendingAmounts] = useState(() => new Set());
    const [localBusy, setLocalBusy] = useState(false);

    useEffect(() => {
        setAmount(nextMin || basePrice || 0);
    }, [nextMin, currentBid, basePrice]);

    const quickBidCards = useMemo(
        () => getQuickBidCards(currentBid, basePrice, increment, room),
        [currentBid, basePrice, increment],
    );
    const availableQuickBidCount = quickBidCards.slice(0, 2).filter((card) => card.amount >= nextMin && card.amount <= maxBid).length;
    const customIncrement = room?.flexible_custom_bidding
        ? Number(room?.minimum_custom_bid_increment || increment)
        : increment;
    const customMinimum = getNextMinimumBid(currentBid, basePrice, customIncrement);
    const customValidation = customAmount.trim() && Number.isSafeInteger(Number(customAmount))
        ? getBidIncrementValidation(Number(customAmount), currentBid, basePrice, customIncrement)
        : null;

    const squadFull = me ? (me.players_count || 0) >= room.squad_size : false;
    const isSpectator = me?.is_spectator || me?.participant_role === "spectator";
    const timerStarted = Number(room?.lot_ends_at || 0) > 0;
    const remainingSeconds = Math.max(0, Math.ceil(remaining / 1000));
    const countdownDisplay = `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, "0")}`;
    const holdState = calculateBidderHoldState(room || {});
    const holdsAllowed = holdState.maximum;
    const holdsRemaining = holdState.remaining;
    const holdsDescription = `${holdsRemaining} of ${holdsAllowed} holds left · ${holdState.durationSeconds}s each`;
    // Resolve hold state before deriving whether bidding is closed. Reading this
    // const earlier triggers a temporal-dead-zone runtime error in production.
    const holdActive = holdState.active || Number(room?.hold_ends_at || 0) > Date.now();
    const closed = !isLive || !timerStarted || remaining <= 0 || holdActive;
    const disabled = !me || isSpectator || squadFull || closed || nextMin > maxBid;

    const submitAmount = async (value, allIn = false, customBid = false) => {
        const bidAmount = Math.round(Number(value));
        if (disabled || pendingAmounts.has(bidAmount)) return;
        setPendingAmounts((current) => new Set(current).add(bidAmount));
        try {
            return await onBid(bidAmount, newKey(), allIn, customBid, currentBid);
        } finally {
            setPendingAmounts((current) => {
                const next = new Set(current);
                next.delete(bidAmount);
                return next;
            });
        }
    };

    const submitCustomBid = async () => {
        const entered = Number(customAmount);
        if (!Number.isSafeInteger(entered) || entered <= 0) {
            setCustomError("Enter a positive whole-rupee amount.");
            return;
        }
        const validation = getBidIncrementValidation(entered, currentBid, basePrice, increment);
        if (!validation.valid) {
            setCustomError(`Enter ${formatInr(validation.minimum)} or a higher amount in exact ${formatInr(customIncrement)} increments from ${formatInr(validation.reference)}.`);
            return;
        }
        if (entered > maxBid) {
            setCustomError(`Your maximum affordable bid is ${formatInr(maxBid)}.`);
            return;
        }
        setCustomError("");
        const result = await submitAmount(entered, false, true);
        if (result?.ok) setCustomAmount("");
    };

    const submitSealed = async () => {
        if (disabled) return;
        setLocalBusy(true);
        try { await onSealedBid(Math.round(Number(amount))); } finally { setLocalBusy(false); }
    };

    if (room?.auction_type === "sealed") {
        return (
            <div className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm">
                <div className="px-4 py-3">
                <div className="flex items-center justify-between">
                    <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-primary"><Lock className="h-3 w-3" /> Sealed bid</p>
                    <p className="flex items-center gap-1 text-[11.5px] text-muted-foreground"><Timer className="h-3 w-3" /> {isLive ? `${Math.ceil(remaining / 1000)}s` : room.status === "AUCTION_HELD" ? "On hold" : "Paused"}</p>
                </div>
                {mySealedBid != null ? (
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2.5 text-[12.5px] text-primary"><CheckCircle2 className="h-4 w-4" /> Bid locked in — hidden from everyone until the reveal.</div>
                ) : isSpectator ? (
                    <p className="mt-2 text-[12.5px] text-muted-foreground">Spectator view — sealed bidding controls are disabled.</p>
                ) : (
                    <div>
                        <div className="mt-2 flex gap-2">
                            <Input type="number" value={amount} min={room.current_lot_base} max={maxBid} onChange={(e) => setAmount(e.target.value)} className="h-11 bg-background font-mono text-base text-foreground" />
                            <Button className="h-11 px-5" disabled={disabled} onClick={submitSealed}>{localBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Seal bid"}</Button>
                        </div>
                        <p className="mt-1.5 text-[11px] text-muted-foreground">One bid per player · base {formatInr(basePrice)} · your ceiling {formatInr(maxBid)}</p>
                    </div>
                )}
                </div>
                <PurseSummary summary={purseSummary} />
                {me && !isSpectator && holdsAllowed > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-background/30 px-4 py-2">
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />{holdActive ? `Hold by ${room.active_hold_by || "a bidder"} · ` : ""}{holdsDescription}</div>
                        <Button size="sm" variant="outline" disabled={disabled || !!busy || localBusy || holdsRemaining <= 0 || !onUseHold} onClick={onUseHold}>{holdActive ? "On hold" : "Request hold"}</Button>
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm">
            <div className="px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                    <p className="truncate text-[11px] text-muted-foreground">Highest bid · {currentBid > 0 ? room?.current_high_bidder_name || "Leading team" : "No bids yet"}</p>
                    <p className="num text-3xl font-extrabold tracking-tight">{formatInr(currentBid || basePrice)}</p>
                </div>
                <p className={cn("flex items-center gap-1 text-xl font-bold tabular-nums", isLive && lateBidSeconds > 0 && remaining <= lateBidThresholdMs ? "text-destructive" : "text-foreground")}>
                    <Timer className="h-4 w-4" /> {room.status === "AUCTION_HELD" ? "On hold" : !timerStarted ? "Waiting" : isLive ? countdownDisplay : "Paused"}
                </p>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Bid countdown" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(timerProgress)}>
                <div className={cn("h-full rounded-full transition-[width] duration-300", lateBidSeconds > 0 && remaining <= lateBidThresholdMs ? "bg-destructive" : "bg-primary")} style={{ width: `${timerProgress}%` }} />
            </div>
            <p className="mt-1.5 text-[10px] text-muted-foreground">
                {lateBidSeconds > 0
                    ? `Clock counts down from ${timerSeconds}s. Bids with less than ${lateBidSeconds}s left add a ${lateBidSeconds}s buffer.`
                    : `Clock counts down from ${timerSeconds}s with no late-bid extension.`}
            </p>

            {Number(room.timer_extension_count || 0) > 0 ? (
                <p className="mt-1 text-[10px] font-medium text-primary">{lateBidSeconds}-second late-bid extensions applied: {room.timer_extension_count}</p>
            ) : null}

            <div className="mt-3 grid grid-cols-2 gap-2" aria-label="Quick bid amounts" aria-live="polite">
                {quickBidCards.slice(0, 2).map(({ card, amount: value, increment: stepIncrement }, index) => {
                    const validNow = value >= nextMin && value <= maxBid;
                    const cannotBid = isSpectator || disabled || !validNow || pendingAmounts.has(value);
                    return (
                        <button
                            key={`${card}-${value}`}
                            type="button"
                            disabled={cannotBid}
                            onClick={() => submitAmount(value, false, false)}
                            aria-label={`Bid ${formatInr(value)}`}
                            className={cn(
                                "group min-w-0 rounded-xl border px-2 py-3 text-center shadow-sm transition-all duration-150 hover:-translate-y-0.5 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-40",
                                index === 0
                                    ? "border-border bg-secondary text-secondary-foreground hover:bg-secondary/80"
                                    : "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
                            )}
                        >
                            <span className="block text-base font-bold tabular-nums sm:text-lg">{pendingAmounts.has(value) ? "Submitting…" : `Bid ${formatInr(value)}`}</span>
                            <span className={cn("mt-0.5 block text-[10px]", index === 0 ? "text-secondary-foreground/75" : "text-primary-foreground/75")}>+{formatInr(stepIncrement)} · {card}</span>
                        </button>
                    );
                })}
            </div>
            {room?.custom_bidding_enabled !== false ? (
                <div className="mt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="custom-auction-bid" className="text-xs font-semibold text-foreground">Custom bid</label>
                        <span className="text-[10px] text-muted-foreground">Min {formatInr(customMinimum)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-row gap-2">
                        <Input
                            id="custom-auction-bid"
                            type="number"
                            inputMode="numeric"
                            min={customMinimum}
                            step="1"
                            value={customAmount}
                            onChange={(event) => { setCustomAmount(event.target.value); setCustomError(""); }}
                            placeholder={`Enter ${formatInr(customMinimum)} or more`}
                            disabled={disabled || !!busy || pendingAmounts.size > 0}
                            className="h-11 min-w-0 flex-1 border-input bg-background font-mono text-base text-foreground placeholder:text-muted-foreground"
                            aria-describedby="custom-bid-help custom-bid-error"
                        />
                        <Button
                            type="button"
                            className="h-11 min-w-24"
                            disabled={disabled || !!busy || pendingAmounts.size > 0 || !customAmount.trim()}
                            onClick={submitCustomBid}
                        >
                            {pendingAmounts.has(Number(customAmount)) ? <Loader2 className="h-4 w-4 animate-spin" /> : "Bid"}
                        </Button>
                    </div>
                    <p id="custom-bid-help" className="sr-only">Amounts must follow the configured bid increment rules.</p>
                    {customError ? <p id="custom-bid-error" role="alert" className="mt-1.5 text-[11px] text-destructive">{customError}</p> : null}
                    {!customError && customValidation && !customValidation.valid ? <p className="mt-1.5 text-[11px] text-destructive">Invalid amount. Minimum valid bid is {formatInr(customValidation.minimum)}.</p> : null}
                </div>
            ) : null}
            {!availableQuickBidCount && !isSpectator ? <p className="mt-2 text-[11px] text-destructive">No quick bid fits your remaining purse.</p> : null}
            </div>

            <PurseSummary summary={purseSummary} />
            {me && !isSpectator && holdsAllowed > 0 ? (
                <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-background/30 px-4 py-2 text-[10px] text-muted-foreground">
                    <span className="flex items-center gap-1"><Clock3 className="h-3 w-3" />{holdActive ? `Hold by ${room.active_hold_by || "a bidder"} · ` : ""}{holdsDescription}</span>
                    <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={disabled || holdActive || !!busy || localBusy || holdsRemaining <= 0 || !onUseHold} onClick={onUseHold}>{holdActive ? "On hold" : "Request hold"}</Button>
                </div>
            ) : null}
            {squadFull ? <p className="mt-2 text-[11px] text-accent">Squad full — {room.max_squad_size || room.squad_size} players bought.</p> : null}
            {!squadFull && nextMin > maxBid ? <p className="mt-2 text-[11px] text-destructive">Not enough purse left to bid and still fill your squad.</p> : null}
            {!me ? <p className="mt-2 text-[11px] text-muted-foreground">Join the room to bid.</p> : null}
            {isSpectator ? <p className="mt-2 text-[11px] text-muted-foreground">Spectator view — bidding is disabled.</p> : null}
            {room.status === "AUCTION_HELD" ? <p className="mt-2 text-[11px] text-accent">Bidding is temporarily paused by an auction hold.</p> : null}
        </div>
    );
}
