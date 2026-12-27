import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock3, Loader2, Lock, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { getQuickBidCards, isValidIncrementBid, normalizeCustomBid, isFinalRequiredSlot } from "@/lib/bid-rules";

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
    const increment = Math.max(1, Number(room?.base_bid_increment || 5));
    const currentBid = Number(room?.current_high_bid || 0);
    const basePrice = Number(room?.current_lot_base || 0);
    const [amount, setAmount] = useState(nextMin || basePrice || 0);
    const [customAmount, setCustomAmount] = useState(nextMin || basePrice || 0);
    const [localBusy, setLocalBusy] = useState(false);
    const [customHint, setCustomHint] = useState("");

    useEffect(() => {
        setAmount(nextMin || basePrice || 0);
        setCustomAmount(nextMin || basePrice || 0);
    }, [nextMin, currentBid, basePrice]);

    const quickBidCards = useMemo(
        () => getQuickBidCards(currentBid, basePrice, increment),
        [currentBid, basePrice, increment],
    );
    const availableQuickBidCount = quickBidCards.reduce((count, card) => count + card.amounts.filter((value) => value >= nextMin && value <= maxBid).length, 0);

    const squadFull = me ? (me.players_count || 0) >= room.squad_size : false;
    const leading = me && room?.current_high_bidder_id === me.id;
    const isSpectator = me?.is_spectator || me?.participant_role === "spectator";
    const closed = !isLive || remaining <= 0;
    const disabled = !me || isSpectator || squadFull || closed || busy || localBusy || nextMin > maxBid;
    const holdsAllowed = Math.max(0, Number(room?.bidder_hold_count || 0));
    const holdsRemaining = Math.max(0, holdsAllowed - Number(me?.holds_used || 0));
    const normalizedCustomAmount = normalizeCustomBid(customAmount, currentBid, basePrice, increment);
    const customValid = String(customAmount).trim() !== ""
        && normalizedCustomAmount <= maxBid
        && isValidIncrementBid(normalizedCustomAmount, currentBid, basePrice, increment);
    const finalRequiredSlot = isFinalRequiredSlot(room?.min_squad_size || room?.squad_size || 0, me?.players_count || 0);
    const allInAllowedNow = !!room?.all_in_enabled && finalRequiredSlot && maxBid > 0;

    const submitAmount = async (value, allIn = false, customBid = false) => {
        if (disabled || leading) return;
        setLocalBusy(true);
        try {
            await onBid(Math.round(Number(value)), newKey(), allIn, customBid);
        } finally {
            setLocalBusy(false);
        }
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
                                <Button size="sm" variant="outline" disabled={disabled || holdsRemaining <= 0 || !onUseHold} onClick={onUseHold}>Use hold</Button>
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
                <p className={cn("flex items-center gap-1 text-sm font-semibold tabular-nums", isLive && remaining <= 15000 ? "text-destructive animate-pulse" : "text-muted-foreground")}><Timer className="h-4 w-4" /> {isLive ? `${Math.max(0, Math.ceil(remaining / 1000))}s` : room.status === "AUCTION_HELD" ? "On hold" : "Paused"}</p>
            </div>

            {Number(room.timer_extension_count || 0) > 0 ? (
                <p className="mt-1 text-[10.5px] font-medium text-primary">15-second late-bid timer resets applied: {room.timer_extension_count}</p>
            ) : null}

            <div className="mt-3 rounded-xl border border-primary/30 bg-primary/[0.035] p-3" aria-label="Three dynamic quick bidding cards" aria-live="polite">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-foreground">Quick bid cards</p>
                    <p className="text-[10px] text-muted-foreground">Reference {formatInr(currentBid > 0 ? currentBid : basePrice)} · Step {formatInr(increment)}</p>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {quickBidCards.map(({ card, amounts }) => (
                        <section key={card} className="min-w-0 rounded-xl border border-primary/30 bg-card p-2.5 shadow-sm">
                            <p className="mb-2 text-center text-[10px] font-extrabold uppercase tracking-[0.14em] text-primary">Card {card}</p>
                            <div className="grid grid-cols-3 gap-1.5">
                                {amounts.map((value, index) => {
                                    const validNow = value >= nextMin && value <= maxBid;
                                    const cannotBid = isSpectator || disabled || leading || !validNow;
                                    return (
                                        <button key={`${card}-${index}-${value}`} type="button" disabled={cannotBid} onClick={() => submitAmount(value, false, false)} title={isSpectator ? "Spectators can view bids but cannot bid" : !validNow ? (value < nextMin ? `Next valid bid is ${formatInr(nextMin)}` : `Maximum affordable bid is ${formatInr(maxBid)}`) : `Place exact bid ${formatInr(value)}`} className="min-w-0 rounded-lg border border-primary/25 bg-background px-1 py-3 text-center transition hover:border-primary hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-45">
                                            <span className="block text-[8px] font-semibold uppercase tracking-wide text-muted-foreground">Option {index + 1}</span>
                                            <span className="mt-1 block truncate text-sm font-extrabold tabular-nums text-primary sm:text-base">{formatInr(value)}</span>
                                            <span className="mt-0.5 block text-[8px] text-muted-foreground">{isSpectator ? "View only" : validNow ? "Bid exact" : value < nextMin ? "Previous bid" : "Over limit"}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    ))}
                </div>
                {isSpectator ? <p className="mt-2 text-[10.5px] text-muted-foreground">Spectator view — these amounts update with every accepted bid.</p> : null}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Increment {formatInr(increment)} · options update after every accepted bid</p>
                {!isSpectator && allInAllowedNow ? (
                    <button type="button" disabled={disabled || leading} onClick={() => submitAmount(maxBid, true)} className="ml-auto rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11.5px] font-semibold text-destructive">ALL-IN — {formatInr(maxBid)}</button>
                ) : null}
            </div>
            {!availableQuickBidCount ? <p className="mt-2 text-[11px] text-muted-foreground">No valid bid option within your remaining purse.</p> : null}

            {!isSpectator && room.custom_bidding_enabled ? (
                <div className="mt-3 rounded-lg border border-border/70 bg-card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>Minimum: <strong className="text-foreground">{formatInr(nextMin)}</strong></span>
                        <span>Maximum: <strong className="text-foreground">{formatInr(maxBid)}</strong></span>
                        <span>Step: <strong className="text-foreground">{formatInr(increment)}</strong></span>
                    </div>
                    <div className="mt-2 flex gap-2">
                        <Input type="number" min={nextMin} max={maxBid} step={increment} value={customAmount} onChange={(e) => { setCustomAmount(e.target.value); setCustomHint(""); }} />
                        <Button disabled={disabled || leading || !customValid} onClick={async () => {
                            const typed = Number(customAmount);
                            const corrected = normalizedCustomAmount;
                            if (typed !== corrected) setCustomHint(`${formatInr(typed)} is not a valid increment. Your bid will be adjusted to ${formatInr(corrected)}.`);
                            setCustomAmount(String(corrected));
                            await submitAmount(corrected, false, true);
                        }}>Submit custom</Button>
                    </div>
                    <p className="mt-1.5 text-[10.5px] text-muted-foreground">Custom bid is rounded UP to the next valid multiple of {formatInr(increment)} from the current bid (or base price).</p>
                    {Number.isFinite(Number(customAmount)) && Number(customAmount) !== normalizedCustomAmount ? <p className="mt-1 rounded-md bg-primary/10 px-2 py-1.5 text-[11px] text-primary">Suggested valid bid: {formatInr(normalizedCustomAmount)}. {formatInr(Number(customAmount))} is not a valid increment.</p> : null}
                    {customHint ? <p className="mt-1 rounded-md bg-primary/10 px-2 py-1.5 text-[11px] text-primary">{customHint}</p> : null}
                </div>
            ) : null}

            {!isSpectator && holdsAllowed > 0 ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-secondary/30 px-3 py-2">
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" /> Auction hold: {holdsRemaining} of {holdsAllowed} remaining · {room.bidder_hold_seconds || 15}s each</div>
                    <Button size="sm" variant="outline" disabled={disabled || holdsRemaining <= 0 || !onUseHold} onClick={onUseHold}>Use hold</Button>
                </div>
            ) : null}

            {squadFull ? <p className="mt-2 text-[11px] text-accent">Squad full — {room.max_squad_size || room.squad_size} players bought.</p> : null}
            {!squadFull && finalRequiredSlot && allInAllowedNow ? <p className="mt-2 text-[11px] text-destructive">All-In is available because this is your final required squad slot.</p> : null}
            {!squadFull && nextMin > maxBid ? <p className="mt-2 text-[11px] text-destructive">Not enough purse left to bid and still fill your squad.</p> : null}
            {!me ? <p className="mt-2 text-[11px] text-muted-foreground">Join the room to bid.</p> : null}
            {isSpectator ? <p className="mt-2 text-[11px] text-muted-foreground">Spectator view — bidding is disabled.</p> : null}
            {room.status === "AUCTION_HELD" ? <p className="mt-2 text-[11px] text-accent">Bidding is temporarily paused by an auction hold.</p> : null}
        </div>
    );
}
