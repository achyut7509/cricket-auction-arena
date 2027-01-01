function isSpectator(participant) {
    return participant.is_spectator || participant.participant_role === "spectator";
}

function isActive(participant) {
    return participant.leave_status !== "left";
}

function participantKey(participant) {
    return String(participant.user_id || `participant:${participant.id}`);
}

function joinedAt(participant) {
    const value = Date.parse(participant.joined_at || participant.created_date || "");
    return Number.isFinite(value) ? value : 0;
}

function compareParticipants(a, b) {
    if (Boolean(a.is_host) !== Boolean(b.is_host)) return a.is_host ? -1 : 1;
    return joinedAt(a) - joinedAt(b) || String(a.id).localeCompare(String(b.id));
}

export function getUniqueActiveBidders(participants = [], maxBidders = Number.POSITIVE_INFINITY) {
    const unique = new Map();
    for (const participant of participants) {
        if (!isActive(participant) || isSpectator(participant)) continue;
        const key = participantKey(participant);
        const current = unique.get(key);
        if (!current || compareParticipants(participant, current) < 0) unique.set(key, participant);
    }

    return [...unique.values()]
        .sort(compareParticipants)
        .slice(0, Math.max(0, Number(maxBidders)));
}
