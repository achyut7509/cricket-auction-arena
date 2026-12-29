import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getRoomState, settleLot } from "@/lib/server-fns";
import { getNextMinimumBid, getRoomBidIncrement } from "@/lib/bid-rules";

/**
 * Server-authoritative room snapshot, polled so all ten bidders converge on the
 * same state. Lots are settled by whichever client the server reports as expired —
 * the settle call is idempotent, so duplicate triggers cannot double-allocate.
 *
 * The server returns the heavy parts (lot, queue, squad, log) only when the lot or
 * a squad actually changed; the client keeps the previous ones otherwise. That keeps
 * a live-lot tick down to two reads instead of ten, well inside the entity limits.
 */
export function useRoomState(code) {
    const fetchState = useServerFn(getRoomState);
    const settle = useServerFn(settleLot);
    const [state, setState] = useState(null);
    const [serverOffset, setServerOffset] = useState(0);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(true);
    const [realtimeConnected, setRealtimeConnected] = useState(false);
    const socketRef = useRef(null);
    const signature = useRef("");
    const settling = useRef(new Set());
    const offsetRef = useRef(0);

    const refresh = useCallback(async () => {
        try {
            const res = await fetchState({ data: { roomCode: code, since: signature.current } });
            if (!res.ok) { setError(res.error || "Room unavailable."); return; }
            offsetRef.current = (res.serverNow || Date.now()) - Date.now();
            setServerOffset(offsetRef.current);
            const previousSignature = signature.current;
            signature.current = res.signature || "";
            if (typeof BroadcastChannel !== "undefined" && previousSignature !== signature.current) {
                const channel = new BroadcastChannel(`arena-room-${code}`);
                channel.postMessage({ type: "room-updated" });
                channel.close();
            }
            setState((prev) => {
                if (prev?.room?.id === res.room?.id
                    && Number(res.room?.auction_version || 0) < Number(prev.room?.auction_version || 0)) {
                    return prev; // Ignore a late response that would roll the room backwards.
                }
                return prev && prev.room?.id === res.room?.id
                    ? {
                        ...res,
                        lot: res.lot ?? prev.lot,
                        queue: res.queue ?? prev.queue,
                        mySquad: res.mySquad ?? prev.mySquad,
                        events: res.events ?? prev.events,
                        analyticsData: res.analyticsData ?? prev.analyticsData,
                    }
                    : res;
            });
            setError("");
        } catch (e) {
            setError(e.message || "Connection issue — retrying.");
        } finally {
            setLoading(false);
        }
    }, [code, fetchState]);

    useEffect(() => { refresh(); }, [refresh]);
    useEffect(() => {
        if (typeof BroadcastChannel === "undefined") return undefined;
        const channel = new BroadcastChannel(`arena-room-${code}`);
        channel.onmessage = (event) => {
            if (event.data?.type === "room-updated") refresh();
        };
        return () => channel.close();
    }, [code, refresh]);

    useEffect(() => {
        let stopped = false;
        let reconnectTimer;
        let heartbeatTimer;
        let pongTimer;
        let socket;
        const connect = () => {
            if (stopped || typeof window === "undefined" || typeof WebSocket === "undefined") return;
            const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
            socket = new WebSocket(`${protocol}//${window.location.host}/api/rooms/${encodeURIComponent(code)}/live`);
            socketRef.current = socket;
            socket.onopen = () => {
                if (stopped) return socket.close();
                setRealtimeConnected(true);
                refresh();
                heartbeatTimer = setInterval(() => {
                    if (socket.readyState !== WebSocket.OPEN) return;
                    socket.send("ping");
                    clearTimeout(pongTimer);
                    pongTimer = setTimeout(() => socket.close(4000, "Realtime heartbeat timeout"), 12000);
                }, 25000);
            };
            socket.onmessage = (event) => {
                let message;
                try { message = JSON.parse(event.data); } catch { return; }
                if (message.type === "pong") { clearTimeout(pongTimer); return; }
                if (message.type === "auction_force_ended") {
                    toast.info(message.message || "This auction has been terminated by the Auction Creator.");
                }
                if (message.type === "auction-terminated" || message.type === "room-deleted") {
                    setError(message.message || "This auction has been deleted by the Super Admin.");
                    try { socket.close(4001, "Auction no longer available"); } catch { /* already closed */ }
                    return;
                }
                if (message.serverNow) {
                    offsetRef.current = Number(message.serverNow) - Date.now();
                    setServerOffset(offsetRef.current);
                }
                if (message.room) {
                    setState((previous) => previous ? (
                        Number(message.room.auction_version || 0) < Number(previous.room?.auction_version || 0)
                            ? previous
                            : {
                        ...previous,
                        room: { ...previous.room, ...message.room },
                        nextMinBid: getNextMinimumBid(
                            message.room.current_high_bid ?? previous.room.current_high_bid ?? 0,
                            message.room.current_lot_base ?? previous.room.current_lot_base ?? 0,
                            getRoomBidIncrement({ ...previous.room, ...message.room }),
                        ),
                        highestBidder: Object.prototype.hasOwnProperty.call(message, "highestBidder")
                            ? message.highestBidder : previous.highestBidder,
                        events: message.event
                            ? [message.event, ...(previous.events || []).filter((event) => event.id !== message.event.id)].slice(0, 50)
                            : previous.events,
                    }) : previous);
                }
                if (message.type === "lot_expired") {
                    const currentCode = code;
                    settle({ data: { roomCode: currentCode } }).finally(() => refresh()).catch(() => {});
                    return;
                }
                if (message.refresh) refresh();
            };
            socket.onerror = () => { try { socket.close(); } catch { /* already closed */ } };
            socket.onclose = () => {
                clearInterval(heartbeatTimer);
                clearTimeout(pongTimer);
                if (socketRef.current === socket) socketRef.current = null;
                setRealtimeConnected(false);
                if (!stopped) reconnectTimer = setTimeout(connect, 2000);
            };
        };
        connect();
        return () => {
            stopped = true;
            clearTimeout(reconnectTimer);
            clearInterval(heartbeatTimer);
            clearTimeout(pongTimer);
            if (socket) { socket.onclose = null; socket.close(1000, "Room view closed"); }
            socketRef.current = null;
            setRealtimeConnected(false);
        };
    }, [code, refresh, settle]);

    useEffect(() => {
        if (realtimeConnected) return undefined;
        const participant = state?.me;
        const isActiveBidder = !!participant && !participant.is_spectator && participant.participant_role !== "spectator";
        // Polling is only a fallback while WebSocket is disconnected. Connected
        // spectators receive compact room events from the room Durable Object.
        const id = setInterval(refresh, isActiveBidder ? 1000 : 5000);
        return () => clearInterval(id);
    }, [refresh, realtimeConnected, state?.me?.is_spectator, state?.me?.participant_role]);

    useEffect(() => {
        const room = state?.room;
        if (!room || room.status !== "AUCTION_HELD" || !room.hold_ends_at) return undefined;
        const delay = Math.max(0, Number(room.hold_ends_at) - (Date.now() + offsetRef.current));
        const timer = setTimeout(() => refresh(), delay + 100);
        return () => clearTimeout(timer);
    }, [state?.room?.status, state?.room?.hold_ends_at, refresh]);

    useEffect(() => {
        const reconcile = () => {
            if (document.visibilityState === "visible") refresh();
        };
        const onPageShow = () => refresh();
        document.addEventListener("visibilitychange", reconcile);
        window.addEventListener("pageshow", onPageShow);
        window.addEventListener("online", onPageShow);
        return () => {
            document.removeEventListener("visibilitychange", reconcile);
            window.removeEventListener("pageshow", onPageShow);
            window.removeEventListener("online", onPageShow);
        };
    }, [refresh]);

    useEffect(() => {
        const room = state?.room;
        if (!room || !state?.lotExpired) return;
        const key = `${room.id}:${room.current_lot_key}`;
        if (settling.current.has(key)) return;
        settling.current.add(key);
        settle({ data: { roomCode: code } })
            .then((res) => {
                if (!res || res.ok === false) settling.current.delete(key);
                return refresh();
            })
            .catch(() => settling.current.delete(key));
    }, [state, code, settle, refresh]);

    return { state, error, loading, refresh, serverOffset, realtimeConnected };
}

export function useCountdown(serverDeadline, serverOffset = 0) {
    // serverOffset = server epoch - client epoch. Convert the server deadline
    // into the client's epoch once per render; never interpret seconds as ms.
    const rawDeadline = Number(serverDeadline || 0);
    const deadlineMs = rawDeadline > 0 && rawDeadline < 1_000_000_000_000 ? rawDeadline * 1000 : rawDeadline;
    const clientDeadline = deadlineMs > 0 ? deadlineMs - Number(serverOffset || 0) : 0;
    const [remaining, setRemaining] = useState(() => clientDeadline > 0 ? Math.max(0, clientDeadline - Date.now()) : 0);
    useEffect(() => {
        const update = () => setRemaining(clientDeadline > 0 ? Math.max(0, clientDeadline - Date.now()) : 0);
        update();
        const id = setInterval(update, 200);
        return () => clearInterval(id);
    }, [clientDeadline]);
    return remaining;
}