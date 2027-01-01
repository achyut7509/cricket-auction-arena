export const DEFAULT_BIDDER_SCORING_WEIGHTS = Object.freeze({
    playerPerformance: 40,
    teamMatch: 20,
    squadComposition: 15,
    auctionEfficiency: 10,
    leadership: 10,
    consistency: 5,
});

export const BIDDER_RATING_CALCULATION_VERSION = 1;

const round = (value, places = 2) => {
    const factor = 10 ** places;
    return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
};
const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const numeric = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;

export function isValidBidderScoringWeights(weights) {
    return weights
        && Object.keys(weights).length === Object.keys(DEFAULT_BIDDER_SCORING_WEIGHTS).length
        && Object.keys(DEFAULT_BIDDER_SCORING_WEIGHTS).every((key) =>
            Number.isFinite(Number(weights[key])) && Number(weights[key]) >= 0,
        )
        && Object.keys(DEFAULT_BIDDER_SCORING_WEIGHTS)
            .reduce((sum, key) => sum + Number(weights[key]), 0) === 100;
}

function scoringWeightsOrDefault(weights) {
    return isValidBidderScoringWeights(weights)
        ? Object.fromEntries(Object.keys(DEFAULT_BIDDER_SCORING_WEIGHTS).map((key) => [key, Number(weights[key])]))
        : { ...DEFAULT_BIDDER_SCORING_WEIGHTS };
}

function roleGroup(role) {
    const value = String(role || "").toLowerCase().replace(/[^a-z]/g, "");
    if (value.includes("keeper") || value === "wk" || value.includes("wicketkeep")) return "wicketkeeper";
    if (value.includes("allround") || value === "ar" || value.includes("allrounder")) return "allrounder";
    if (value.includes("bowl") || value.includes("spinner") || value.includes("pace")) return "bowler";
    if (value.includes("bat") || value.includes("opener")) return "batter";
    return "other";
}

function completedMatch(match) {
    return String(match.status || "").toLowerCase() === "completed";
}

function buildTeamSquadIndex(squads) {
    const byTeam = new Map();
    const byPlayer = new Map();
    for (const player of squads) {
        if (!byTeam.has(player.participant_id)) byTeam.set(player.participant_id, []);
        byTeam.get(player.participant_id).push(player);
        byPlayer.set(`${player.participant_id}:${player.player_key}`, player);
    }
    return { byTeam, byPlayer };
}

function countRoleComposition(squad, eligibleRoles, requirements, minimumSquadSize) {
    const roleCounts = new Map();
    for (const player of squad) {
        const role = roleGroup(player.playing_role);
        roleCounts.set(role, (roleCounts.get(role) || 0) + 1);
    }

    const configuredRequirements = requirements && typeof requirements === "object"
        ? Object.entries(requirements)
            .map(([role, count]) => [roleGroup(role), numeric(count)])
            .filter(([role, count]) => role !== "other" && count > 0)
        : [];
    let roleScore;
    if (configuredRequirements.length) {
        const requiredPlayers = configuredRequirements.reduce((sum, [, count]) => sum + count, 0);
        const fulfilled = configuredRequirements.reduce(
            (sum, [role, count]) => sum + Math.min(roleCounts.get(role) || 0, count),
            0,
        );
        roleScore = requiredPlayers ? fulfilled / requiredPlayers * 100 : 100;
    } else {
        const relevantRoles = [...new Set(eligibleRoles.filter((role) => role !== "other"))];
        if (!relevantRoles.length) {
            roleScore = 100;
        } else {
            const represented = relevantRoles.filter((role) => roleCounts.has(role));
            const total = relevantRoles.reduce((sum, role) => sum + (roleCounts.get(role) || 0), 0);
            const entropy = total > 0
                ? -relevantRoles.reduce((sum, role) => {
                    const count = roleCounts.get(role) || 0;
                    if (!count) return sum;
                    const share = count / total;
                    return sum + share * Math.log(share);
                }, 0)
                : 0;
            const maximumEntropy = relevantRoles.length > 1 ? Math.log(relevantRoles.length) : 1;
            const balance = relevantRoles.length > 1 ? entropy / maximumEntropy : 1;
            roleScore = 50 * represented.length / relevantRoles.length + 50 * balance;
        }
    }

    const completion = clamp(squad.length / Math.max(1, minimumSquadSize)) * 0.75;
    return clamp(completion + clamp(roleScore) * 0.25);
}

function scoreComparator(a, b) {
    return b.performanceScore - a.performanceScore
        || b.totalFantasyPoints - a.totalFantasyPoints
        || b.topPerformingPlayers - a.topPerformingPlayers
        || b.playerPerformanceScore - a.playerPerformanceScore
        || b.wins - a.wins
        || b.auctionEfficiencyScore - a.auctionEfficiencyScore
        || b.consistencyScore - a.consistencyScore
        || a.teamName.localeCompare(b.teamName);
}

function sameRankScore(a, b) {
    return a.performanceScore === b.performanceScore
        && a.totalFantasyPoints === b.totalFantasyPoints
        && a.topPerformingPlayers === b.topPerformingPlayers
        && a.playerPerformanceScore === b.playerPerformanceScore
        && a.wins === b.wins
        && a.auctionEfficiencyScore === b.auctionEfficiencyScore
        && a.consistencyScore === b.consistencyScore;
}

function deriveTeamMatchResults(team, matches, pointsRow, maxPossiblePoints) {
    const playedMatches = matches.filter((match) => match.team_a_id === team.id || match.team_b_id === team.id);
    const wins = playedMatches.filter((match) => match.winner_id === team.id).length;
    const ties = playedMatches.filter((match) => match.is_tie).length;
    const draws = playedMatches.filter((match) => !match.winner_id && !match.is_tie && match.is_draw).length;
    const noResults = playedMatches.filter((match) => match.is_no_result).length;
    const losses = Math.max(0, playedMatches.length - wins - ties - draws - noResults);
    const points = pointsRow ? numeric(pointsRow.points) : wins * 2 + ties + draws;
    return {
        played: playedMatches.length,
        wins,
        losses,
        ties,
        draws,
        points,
        matchPerformanceScore: maxPossiblePoints > 0 ? clamp(points / maxPossiblePoints * 100) : 0,
    };
}

function getConsistencyScore(matchPoints) {
    if (matchPoints.length === 0) return 0;
    if (matchPoints.length === 1) return 50;
    const mean = matchPoints.reduce((sum, value) => sum + value, 0) / matchPoints.length;
    if (mean <= 0) return 0;
    const variance = matchPoints.reduce((sum, value) => sum + (value - mean) ** 2, 0) / matchPoints.length;
    const coefficientOfVariation = Math.sqrt(variance) / mean;
    return clamp(100 / (1 + coefficientOfVariation));
}

function standingsPositions(pointsTable) {
    return new Map(
        [...pointsTable]
            .sort((a, b) => numeric(b.points) - numeric(a.points) || numeric(b.net_run_rate) - numeric(a.net_run_rate))
            .map((row, index) => [row.participant_id, index + 1]),
    );
}

export function buildBidderLeaderboard({
    participants,
    matches,
    performances,
    pointsTable,
    squads,
    playerPool,
    room,
    previousRanks = {},
}) {
    const teams = participants.filter((participant) =>
        !participant.is_spectator && participant.participant_role !== "spectator",
    );
    const doneMatches = matches.filter(completedMatch);
    if (doneMatches.length === 0) {
        return {
            leaderboard: [],
            playerLeaderboard: [],
            completedMatches: 0,
            expectedMatches: numeric(room.tournament_expected_matches)
                || Math.floor(teams.length * (teams.length - 1) / 2),
            isFinal: false,
            weights: scoringWeightsOrDefault(room.bidder_scoring_weights),
            calculationVersion: BIDDER_RATING_CALCULATION_VERSION,
        };
    }

    const teamIndex = buildTeamSquadIndex(squads);
    const teamById = new Map(teams.map((team) => [team.id, team]));
    const poolByKey = new Map(playerPool.map((player) => [player.player_key, player]));
    const teamTotals = new Map(teams.map((team) => [team.id, {
        totalFantasyPoints: 0,
        matchPoints: new Map(),
        playerContributions: new Map(),
    }]));
    const playerTotals = new Map();
    const seenPerformance = new Set();
    const uniqueFixtures = new Set();

    for (const match of doneMatches) {
        const fixture = [match.team_a_id, match.team_b_id].sort().join(":");
        uniqueFixtures.add(fixture);
        for (const teamId of [match.team_a_id, match.team_b_id]) {
            const aggregate = teamTotals.get(teamId);
            if (aggregate) aggregate.matchPoints.set(match.id, 0);
        }
    }

    for (const performance of performances) {
        if (!doneMatches.some((match) => match.id === performance.match_id)) continue;
        const aggregate = teamTotals.get(performance.participant_id);
        const squadPlayer = teamIndex.byPlayer.get(`${performance.participant_id}:${performance.player_key}`);
        if (!aggregate || !squadPlayer) continue;

        const uniqueKey = `${performance.match_id}:${performance.participant_id}:${performance.player_key}`;
        if (seenPerformance.has(uniqueKey)) continue;
        seenPerformance.add(uniqueKey);

        const points = numeric(performance.fantasy_points);
        aggregate.totalFantasyPoints += points;
        aggregate.matchPoints.set(
            performance.match_id,
            (aggregate.matchPoints.get(performance.match_id) || 0) + points,
        );

        const playerId = `${performance.participant_id}:${performance.player_key}`;
        let player = playerTotals.get(playerId);
        if (!player) {
            const source = poolByKey.get(performance.player_key) || {};
            player = {
                playerKey: performance.player_key,
                name: performance.player_name || squadPlayer.player_name || source.full_name || "Player",
                participantId: performance.participant_id,
                teamName: teamById.get(performance.participant_id)?.team_name || squadPlayer.team_name || "Team",
                role: squadPlayer.playing_role || source.playing_role || "",
                totalFantasyPoints: 0,
                rawFantasyPoints: 0,
                runs: 0,
                balls: 0,
                outs: 0,
                wickets: 0,
                catches: 0,
                stumpings: 0,
                runOuts: 0,
                ballsBowled: 0,
                runsConceded: 0,
                matches: new Set(),
                pointsByMatch: new Map(),
                captain: !!squadPlayer.is_captain,
                viceCaptain: !!squadPlayer.is_vice_captain,
                purchasePrice: numeric(squadPlayer.purchase_price),
                basePrice: numeric(source.base_price),
                performanceScore: numeric(source.performance_score),
            };
            playerTotals.set(playerId, player);
        }

        const rawPoints = numeric(performance.raw_fantasy_points ?? performance.fantasy_points);
        const activity = numeric(performance.balls) > 0
            || numeric(performance.balls_bowled) > 0
            || numeric(performance.runs) > 0
            || numeric(performance.wickets) > 0
            || numeric(performance.catches) > 0
            || numeric(performance.stumpings) > 0
            || numeric(performance.run_outs) > 0
            || performance.is_playing_xi
            || performance.is_player_of_match;
        player.totalFantasyPoints += points;
        player.rawFantasyPoints += rawPoints;
        player.runs += numeric(performance.runs);
        player.balls += numeric(performance.balls);
        player.outs += performance.is_out ? 1 : 0;
        player.wickets += numeric(performance.wickets);
        player.catches += numeric(performance.catches);
        player.stumpings += numeric(performance.stumpings);
        player.runOuts += numeric(performance.run_outs);
        player.ballsBowled += numeric(performance.balls_bowled);
        player.runsConceded += numeric(performance.runs_conceded);
        player.pointsByMatch.set(
            performance.match_id,
            (player.pointsByMatch.get(performance.match_id) || 0) + points,
        );
        if (activity) player.matches.add(performance.match_id);
    }

    for (const player of playerTotals.values()) {
        const teamAggregate = teamTotals.get(player.participantId);
        if (!teamAggregate) continue;
        teamAggregate.playerContributions.set(player.playerKey, player);
    }

    const roleBenchmarks = new Map();
    for (const player of playerTotals.values()) {
        if (!player.matches.size) continue;
        const role = roleGroup(player.role);
        const average = player.totalFantasyPoints / player.matches.size;
        roleBenchmarks.set(role, Math.max(roleBenchmarks.get(role) || 0, average));
    }

    const playerRows = [...playerTotals.values()]
        .filter((player) => player.matches.size > 0)
        .map((player) => {
            const averageFantasyPoints = player.totalFantasyPoints / player.matches.size;
            const benchmark = roleBenchmarks.get(roleGroup(player.role)) || 0;
            const rating = benchmark > 0 ? clamp(Math.max(0, averageFantasyPoints) / benchmark * 100) : 0;
            return {
                playerKey: player.playerKey,
                name: player.name,
                participantId: player.participantId,
                teamName: player.teamName,
                role: player.role || "—",
                matchesPlayed: player.matches.size,
                runs: player.runs,
                wickets: player.wickets,
                catches: player.catches,
                totalFantasyPoints: round(player.totalFantasyPoints),
                averageFantasyPoints: round(averageFantasyPoints),
                playerRating: round(rating),
                battingAverage: player.outs > 0 ? round(player.runs / player.outs) : null,
                strikeRate: player.balls > 0 ? round(player.runs / player.balls * 100) : null,
                economy: player.ballsBowled > 0 ? round(player.runsConceded / player.ballsBowled * 6) : null,
            };
        })
        .sort((a, b) =>
            b.totalFantasyPoints - a.totalFantasyPoints
            || b.runs - a.runs
            || b.wickets - a.wickets
            || a.name.localeCompare(b.name),
        )
        .map((player, index) => ({ ...player, rank: index + 1 }));
    for (let index = 1; index < playerRows.length; index += 1) {
        if (samePlayerRank(playerRows[index], playerRows[index - 1])) {
            playerRows[index].rank = playerRows[index - 1].rank;
        }
    }

    const playerRatingById = new Map(playerRows.map((player) => [`${player.participantId}:${player.playerKey}`, player.playerRating]));
    const teamMatchPoints = new Map(pointsTable.map((row) => [row.participant_id, row]));
    const positionByTeam = standingsPositions(pointsTable);
    const expectedMatches = Math.max(
        0,
        numeric(room.tournament_expected_matches)
            || Math.floor(teams.length * (teams.length - 1) / 2),
    );
    const pointsRules = room.points_rules && typeof room.points_rules === "object" ? room.points_rules : {};
    const maxPointsPerMatch = Math.max(
        1,
        numeric(pointsRules.win) || 2,
        numeric(pointsRules.tie),
        numeric(pointsRules.draw),
    );
    const maxPossiblePoints = Math.max(0, teams.length - 1) * maxPointsPerMatch;
    const weights = scoringWeightsOrDefault(room.bidder_scoring_weights);
    const eligibleRoles = squads.map((player) => roleGroup(player.playing_role));
    const tournamentIsFinal = expectedMatches > 0 && uniqueFixtures.size >= expectedMatches;
    const topPlayerCount = (players) => players.filter((player) =>
        (playerRatingById.get(`${player.participantId}:${player.playerKey}`) || 0) >= 80,
    ).length;

    const draftRows = teams.map((team) => {
        const teamPlayers = [...(teamIndex.byTeam.get(team.id) || [])];
        const totals = teamTotals.get(team.id);
        const playerContributions = [...totals.playerContributions.values()]
            .filter((player) => player.matches.size > 0);
        const playerRatings = playerContributions
            .map((player) => playerRatingById.get(`${team.id}:${player.playerKey}`))
            .filter(Number.isFinite);
        const playerPerformanceScore = playerRatings.length
            ? playerRatings.reduce((sum, value) => sum + value, 0) / playerRatings.length
            : 0;
        const matchScores = [...totals.matchPoints.values()];
        const matchResult = deriveTeamMatchResults(
            team,
            doneMatches,
            teamMatchPoints.get(team.id),
            maxPossiblePoints,
        );
        const minimumSquadSize = Math.max(1, numeric(room.min_squad_size || room.squad_size) || 1);
        const squadCompositionScore = countRoleComposition(
            teamPlayers,
            eligibleRoles,
            room.role_requirements,
            minimumSquadSize,
        );
        const totalSpent = teamPlayers.reduce((sum, player) => sum + numeric(player.purchase_price), 0);
        const averageCost = teamPlayers.length ? totalSpent / teamPlayers.length : 0;
        const preAuctionQualities = teamPlayers
            .map((player) => numeric(poolByKey.get(player.player_key)?.performance_score ?? player.performance_score))
            .filter((score) => score > 0);
        const cap = playerContributions.find((player) => player.captain);
        const viceCap = playerContributions.find((player) => player.viceCaptain);
        const leadershipPoints = (cap?.totalFantasyPoints || 0) + (viceCap?.totalFantasyPoints || 0);
        const playerContributionRows = playerContributions
            .map((player) => ({
                playerKey: player.playerKey,
                name: player.name,
                role: player.role || "—",
                matchesPlayed: player.matches.size,
                fantasyPoints: round(player.totalFantasyPoints),
                contributionScore: playerRatingById.get(`${team.id}:${player.playerKey}`) || 0,
                captain: player.captain,
                viceCaptain: player.viceCaptain,
                purchasePrice: player.purchasePrice,
            }))
            .sort((a, b) => b.fantasyPoints - a.fantasyPoints);
        return {
            participantId: team.id,
            teamName: team.team_name || "Team",
            bidderName: team.display_name || team.participant_name || team.team_name || "Bidder",
            avatar: team.avatar || "",
            totalFantasyPoints: round(totals.totalFantasyPoints),
            playerPerformanceScore,
            topPerformingPlayers: topPlayerCount(playerContributions),
            matchesPlayed: matchResult.played,
            ...matchResult,
            squadCompositionScore,
            auctionEfficiencyScore: 0,
            preAuctionQualityScore: preAuctionQualities.length
                ? preAuctionQualities.reduce((sum, score) => sum + clamp(score), 0) / preAuctionQualities.length
                : null,
            leadershipScore: 0,
            leadershipPoints,
            captainContribution: cap ? {
                name: cap.name,
                rawPoints: round(cap.rawFantasyPoints),
                multiplierAdjustedPoints: round(cap.totalFantasyPoints),
            } : null,
            viceCaptainContribution: viceCap ? {
                name: viceCap.name,
                rawPoints: round(viceCap.rawFantasyPoints),
                multiplierAdjustedPoints: round(viceCap.totalFantasyPoints),
            } : null,
            consistencyScore: getConsistencyScore(matchScores),
            averageFantasyPoints: matchScores.length
                ? round(matchScores.reduce((sum, value) => sum + value, 0) / matchScores.length)
                : 0,
            highestMatchPoints: matchScores.length ? round(Math.max(...matchScores)) : 0,
            lowestMatchPoints: matchScores.length ? round(Math.min(...matchScores)) : 0,
            totalSpent: round(totalSpent),
            purseRemaining: numeric(team.purse_remaining),
            playersPurchased: teamPlayers.length,
            averagePurchasePrice: round(averageCost),
            highestPricedPlayer: [...teamPlayers]
                .sort((a, b) => numeric(b.purchase_price) - numeric(a.purchase_price))[0]?.player_name || null,
            playerContributions: playerContributionRows,
            topPerformer: playerContributionRows[0] || null,
            lowestPerformer: playerContributionRows[playerContributionRows.length - 1] || null,
            contributingPlayers: playerContributions.filter((player) => player.totalFantasyPoints > 0).length,
            averagePlayerPoints: playerContributions.length
                ? round(playerContributions.reduce((sum, player) => sum + player.totalFantasyPoints, 0) / playerContributions.length)
                : 0,
            performanceTrend: [...totals.matchPoints.entries()].map(([matchId, points]) => ({
                matchId,
                fantasyPoints: round(points),
            })),
            tournamentPosition: positionByTeam.get(team.id) || null,
            matchScores,
            teamPlayers,
        };
    });

    const highestPlayerTotal = Math.max(0, ...draftRows.map((row) => row.totalFantasyPoints));
    const highestPointsPerCredit = Math.max(0, ...draftRows.map((row) =>
        row.totalSpent > 0 ? Math.max(0, row.totalFantasyPoints) / row.totalSpent : 0,
    ));
    const highestLeadership = Math.max(0, ...draftRows.map((row) => row.leadershipPoints));
    for (const row of draftRows) {
        const deliveredPerformance = highestPlayerTotal > 0
            ? clamp(Math.max(0, row.totalFantasyPoints) / highestPlayerTotal * 100)
            : 0;
        const valuePerCredit = row.totalSpent > 0
            ? Math.max(0, row.totalFantasyPoints) / row.totalSpent
            : 0;
        const purchaseEfficiency = highestPointsPerCredit > 0
            ? clamp(valuePerCredit / highestPointsPerCredit * 100)
            : 0;
        row.auctionEfficiencyScore = row.preAuctionQualityScore == null
            ? (deliveredPerformance + purchaseEfficiency) / 2
            : deliveredPerformance * 0.4 + purchaseEfficiency * 0.4 + row.preAuctionQualityScore * 0.2;
        row.leadershipScore = highestLeadership > 0
            ? clamp(row.leadershipPoints / highestLeadership * 100)
            : 0;
        row.bestValuePurchase = row.playerContributions
            .filter((player) => player.purchasePrice > 0)
            .sort((a, b) =>
                (b.fantasyPoints / b.purchasePrice) - (a.fantasyPoints / a.purchasePrice),
            )[0]?.name || null;
        const scoreBreakdown = {
            playerPerformance: row.playerPerformanceScore,
            teamMatch: row.matchPerformanceScore,
            squadComposition: row.squadCompositionScore,
            auctionEfficiency: row.auctionEfficiencyScore,
            leadership: row.leadershipScore,
            consistency: row.consistencyScore,
        };
        row.scoreBreakdown = Object.fromEntries(Object.entries(scoreBreakdown).map(([key, score]) => [
            key,
            { score: round(score), weight: weights[key], contribution: round(score * weights[key] / 100) },
        ]));
        row.weightedPerformanceScore = clamp(Object.entries(scoreBreakdown)
            .reduce((sum, [key, score]) => sum + score * weights[key] / 100, 0));
    }

    const normalizationValue = (row) => tournamentIsFinal
        ? row.totalFantasyPoints
        : row.matchesPlayed > 0 ? row.totalFantasyPoints / row.matchesPlayed : 0;
    const highestTeamFantasyPoints = Math.max(0, ...draftRows.map(normalizationValue));
    for (const row of draftRows) {
        row.performanceScore = highestTeamFantasyPoints > 0
            ? clamp(normalizationValue(row) / highestTeamFantasyPoints * 100)
            : 0;
        row.scoreBasis = tournamentIsFinal ? "tournament_total" : "average_per_match";
    }

    draftRows.sort(scoreComparator);
    let sharedRank = 0;
    const leaderboard = draftRows.map((row, index) => {
        if (index === 0 || !sameRankScore(row, draftRows[index - 1])) sharedRank = index + 1;
        const previousRank = previousRanks[row.participantId] ?? null;
        const publicRow = { ...row };
        delete publicRow.matchScores;
        delete publicRow.teamPlayers;
        delete publicRow.preAuctionQualityScore;
        return {
            ...publicRow,
            performanceScore: round(row.performanceScore),
            weightedPerformanceScore: round(row.weightedPerformanceScore),
            playerPerformanceScore: round(row.playerPerformanceScore),
            matchPerformanceScore: round(row.matchPerformanceScore),
            squadCompositionScore: round(row.squadCompositionScore),
            auctionEfficiencyScore: round(row.auctionEfficiencyScore),
            leadershipScore: round(row.leadershipScore),
            consistencyScore: round(row.consistencyScore),
            rank: sharedRank,
            rankMovement: previousRank == null ? null : previousRank - sharedRank,
            scoreBreakdown: Object.fromEntries(Object.entries(row.scoreBreakdown).map(([key, value]) => [
                key,
                { ...value, contribution: round(value.contribution) },
            ])),
        };
    });

    return {
        leaderboard,
        playerLeaderboard: playerRows,
        completedMatches: uniqueFixtures.size,
        expectedMatches,
        isFinal: tournamentIsFinal,
        weights,
        calculationVersion: BIDDER_RATING_CALCULATION_VERSION,
    };
}

function samePlayerRank(a, b) {
    return a.totalFantasyPoints === b.totalFantasyPoints
        && a.runs === b.runs
        && a.wickets === b.wickets
        && a.playerRating === b.playerRating;
}
