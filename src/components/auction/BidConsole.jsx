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

export function BidConsole({
    room, me, maxBid, nextMin, remaining, onBid, onSealedBid,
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
    const availableQuickBidCount = quickBidCards.filter((card) => card.amount >= nextMin && card.amount <= maxBid).length;
    const customIncrement = room?.flexible_custom_bidding
        ? Number(room?.minimum_custom_bid_increment || increment)
        : increment;
    const customMinimum = getNextMinimumBid(currentBid, basePrice, customIncrement);
    const customValidation = customAmount.trim() && Number.isSafeInteger(Number(customAmount))
        ? getBidIncrementValidation(Number(customAmount), currentBid, basePrice, customIncrement)
        : null;

    const squadFull = me ? (me.players_count || 0) >= room.squad_size : false;
    const leading = me && room?.current_high_bidder_id === me.id;
    const isSpectator = me?.is_spectator || me?.participant_role === "spectator";
    const timerStarted = Number(room?.lot_ends_at || 0) > 0;
    const holdState = calculateBidderHoldState(room || {});
    const holdsAllowed = holdState.maximum;
    const holdsRemaining = holdState.remaining;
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
            <div className="border-t border-border/60 bg-background/40 px-4 py-3">
                <div className="flex items-center justify-between">
                    <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-violet-300"><Lock className="h-3 w-3" /> Sealed bid</p>
                    <p className="flex items-center gap-1 text-[11.5px] text-muted-foreground"><Timer className="h-3 w-3" /> {isLive ? `${Math.ceil(remaining / 1000)}s` : room.status === "AUCTION_HELD" ? "On hold" : "Paused"}</p>
                </div>
                {mySealedBid != null ? (
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-violet-400/40 bg-violet-400/10 px-3 py-2.5 text-[12.5px] text-violet-200"><CheckCircle2 className="h-4 w-4" /> Bid locked in — hidden from everyone until the reveal.</div>
                ) : isSpectator ? (
                    <p className="mt-2 text-[12.5px] text-muted-foreground">Spectator view — sealed bidding controls are disabled.</p>
                ) : (
                    <>
                        <div className="mt-2 flex gap-2">
                            <Input type="number" value={amount} min={room.current_lot_base} max={maxBid} onChange={(e) => setAmount(e.target.value)} className="h-11 font-mono text-base" />
                            <Button className="h-11 px-5" disabled={disabled} onClick={submitSealed}>{localBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Seal bid"}</Button>
                        </div>
                        <p className="mt-1.5 text-[11px] text-muted-foreground">One bid per player · base {formatInr(basePrice)} · your ceiling {formatInr(maxBid)}</p>
                        {holdsAllowed > 0 ? (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/30 px-3 py-2">
                                <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" /> Auction hold: {holdsRemaining} of {holdsAllowed} remaining · {room.bidder_hold_seconds || 15}s each</div>
                                <Button size="sm" variant="outline" disabled={disabled || !!busy || localBusy || holdsRemaining <= 0 || !onUseHold} onClick={onUseHold}>Use hold</Button>
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        );
    }

    return (
        <div className="border-t border-border/60 bg-background/40 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{leading ? "You hold the highest bid" : `Next minimum ${formatInr(nextMin)}`}</p>
                <p className={cn("flex items-center gap-1 text-sm font-semibold tabular-nums", isLive && lateBidSeconds > 0 && remaining <= lateBidThresholdMs ? "text-destructive animate-pulse" : "text-muted-foreground")}><Timer className="h-4 w-4" /> {room.status === "AUCTION_HELD" ? "On hold" : !timerStarted ? "Waiting for host to start bidding" : isLive ? `${Math.max(0, Math.ceil(remaining / 1000))}s` : "Paused"}</p>
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label="Bid countdown" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(timerProgress)}>
                <div className={cn("h-full rounded-full transition-[width] duration-300", lateBidSeconds > 0 && remaining <= lateBidThresholdMs ? "bg-destructive" : "bg-primary")} style={{ width: `${timerProgress}%` }} />
            </div>
            <p className="mt-1 text-[9px] text-muted-foreground">
                {lateBidSeconds > 0
                    ? `Clock counts down from ${timerSeconds}s. Bids with less than ${lateBidSeconds}s left add a ${lateBidSeconds}s buffer.`
                    : `Clock counts down from ${timerSeconds}s with no late-bid extension.`}
            </p>

            {Number(room.timer_extension_count || 0) > 0 ? (
                <p className="mt-1 text-[10.5px] font-medium text-primary">{lateBidSeconds}-second late-bid extensions applied: {room.timer_extension_count}</p>
            ) : null}

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Three individual quick bid cards" aria-live="polite">
                {quickBidCards.map(({ card, amount: value, increment: stepIncrement }) => {
                    const validNow = value >= nextMin && value <= maxBid;
                    const cannotBid = isSpectator || disabled || !validNow || pendingAmounts.has(value);
                    return (
                        <button
                            key={`${card}-${value}`}
                            type="button"
                            disabled={cannotBid}
                            onClick={() => submitAmount(value, false, false)}
                            aria-label={`Bid ${formatInr(value)}`}
                            className="group min-w-0 rounded-xl border border-primary/40 bg-card px-2 py-4 text-center shadow-sm transition-all duration-150 hover:-translate-y-0.5 hover:border-primary hover:bg-primary/10 hover:shadow-md active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <span className="mb-1 block text-[9px] font-bold tracking-[0.16em] text-muted-foreground">{card} INCREMENT</span>
                            <span className="mb-1 block text-[10px] text-muted-foreground">+{formatInr(stepIncrement)}</span>
                            <span className="block text-xl font-black tabular-nums text-primary sm:text-2xl">{formatInr(value)}</span>
                            <span className="mt-1 block text-[10px] font-bold tracking-[0.12em] text-foreground">{pendingAmounts.has(value) ? "SUBMITTING…" : "PLACE BID"}</span>
                        </button>
                    );
                })}
            </div>
            {room?.custom_bidding_enabled !== false ? (
                <div className="mt-3 rounded-xl border border-border/70 bg-card/70 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor="custom-auction-bid" className="text-xs font-semibold uppercase tracking-wider text-foreground">Custom Bid</label>
                        <span className="text-[11px] text-muted-foreground">Minimum valid: {formatInr(customMinimum)}</span>
                    </div>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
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
                            className="h-11 min-w-0 flex-1 font-mono text-base"
                            aria-describedby="custom-bid-help custom-bid-error"
                        />
                        <Button
                            type="button"
                            className="h-11 sm:min-w-36"
                            disabled={disabled || !!busy || pendingAmounts.size > 0 || !customAmount.trim()}
                            onClick={submitCustomBid}
                        >
                            {pendingAmounts.has(Number(customAmount)) ? <Loader2 className="h-4 w-4 animate-spin" /> : "Submit Custom Bid"}
                        </Button>
                    </div>
                    <p id="custom-bid-help" className="mt-1.5 text-[10.5px] text-muted-foreground">You may jump multiple increments. Amounts must follow the configured {room?.bid_increment_mode === "fixed" ? "fixed" : "multiplier"} increment rules.</p>
                    {customError ? <p id="custom-bid-error" role="alert" className="mt-1.5 text-[11px] text-destructive">{customError}</p> : null}
                    {!customError && customValidation && !customValidation.valid ? <p className="mt-1.5 text-[11px] text-destructive">Invalid amount. Minimum valid bid is {formatInr(customValidation.minimum)}; follow the configured increment of {formatInr(customIncrement)}.</p> : null}
                    {!customError && customValidation?.valid ? <p className="mt-1.5 text-[11px] text-primary">Valid custom bid amount.</p> : null}
                </div>
            ) : null}
            {isSpectator ? <p className="mt-2 text-[10.5px] text-muted-foreground">Spectator view — bid cards update after each accepted bid.</p> : null}
            {!availableQuickBidCount && !isSpectator ? <p className="mt-2 text-[11px] text-muted-foreground">No quick-bid amount is within your remaining purse.</p> : null}
            <p className="mt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Configured increment: {formatInr(increment)} · amounts refresh after server acceptance</p>

            {!isSpectator && holdsAllowed > 0 ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/30 px-3 py-2">
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" /> {holdActive ? `Hold active by ${room.active_hold_by || "a bidder"}` : `${holdsRemaining} of ${holdsAllowed} shared holds remaining for this player`} · {holdState.durationSeconds}s each</div>
                    <Button size="sm" variant="outline" disabled={disabled || holdActive || !!busy || localBusy || holdsRemaining <= 0 || !onUseHold} onClick={onUseHold}>{holdActive ? "Hold active" : holdsRemaining <= 0 ? "No holds left" : "Request hold"}</Button>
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
