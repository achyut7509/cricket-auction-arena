export function selectRandomAvailablePlayer(players, excludeKey, random = Math.random) {
    const candidates = (players || []).filter((player) => player.player_key !== excludeKey);
    if (!candidates.length) return null;

    const index = Math.floor(random() * candidates.length);
    return candidates[Math.max(0, Math.min(index, candidates.length - 1))];
}
