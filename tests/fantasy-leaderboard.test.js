import test from "node:test";
import assert from "node:assert/strict";
import {
    buildBidderLeaderboard,
    DEFAULT_BIDDER_SCORING_WEIGHTS,
    isValidBidderScoringWeights,
} from "../src/lib/fantasy-leaderboard.js";

const teams = [
    { id: "a", team_name: "Falcons", display_name: "Asha", purse_remaining: 80 },
    { id: "b", team_name: "Tigers", display_name: "Bilal", purse_remaining: 90 },
];
const matches = [
    { id: "m1", status: "completed", team_a_id: "a", team_b_id: "b", winner_id: "a" },
    { id: "m2", status: "completed", team_a_id: "a", team_b_id: "b", winner_id: "b" },
    { id: "unfinished", status: "playing", team_a_id: "a", team_b_id: "b" },
];
const squads = [
    { participant_id: "a", player_key: "p1", player_name: "Player One", playing_role: "Batter", purchase_price: 10, is_captain: true },
    { participant_id: "a", player_key: "p2", player_name: "Player Two", playing_role: "Batter", purchase_price: 10, is_vice_captain: true },
    { participant_id: "b", player_key: "p3", player_name: "Player Three", playing_role: "Batter", purchase_price: 10, is_captain: true },
];
const performances = [
    { match_id: "m1", participant_id: "a", player_key: "p1", player_name: "Player One", runs: 40, balls: 30, fantasy_points: 60, raw_fantasy_points: 30 },
    { match_id: "m1", participant_id: "a", player_key: "p2", player_name: "Player Two", runs: 20, balls: 20, fantasy_points: 40, raw_fantasy_points: 26.7 },
    { match_id: "m2", participant_id: "a", player_key: "p1", player_name: "Player One", runs: 35, balls: 25, fantasy_points: 50, raw_fantasy_points: 25 },
    { match_id: "m1", participant_id: "b", player_key: "p3", player_name: "Player Three", runs: 50, balls: 40, fantasy_points: 50 },
    { match_id: "m2", participant_id: "b", player_key: "p3", player_name: "Player Three", runs: 50, balls: 40, fantasy_points: 50 },
    { match_id: "unfinished", participant_id: "a", player_key: "p1", player_name: "Player One", runs: 100, balls: 50, fantasy_points: 1000 },
    { match_id: "m1", participant_id: "b", player_key: "outsider", player_name: "Not Purchased", runs: 100, balls: 50, fantasy_points: 1000 },
];

function calculate(overrides = {}) {
    return buildBidderLeaderboard({
        participants: [...teams, { id: "spectator", team_name: "Viewer", is_spectator: true }],
        matches,
        performances,
        pointsTable: [
            { participant_id: "a", points: 2, wins: 1, net_run_rate: 0.1 },
            { participant_id: "b", points: 4, wins: 1, net_run_rate: 0.2 },
        ],
        squads,
        playerPool: [],
        room: { min_squad_size: 1, tournament_expected_matches: 2 },
        ...overrides,
    });
}

test("validates custom weights and uses the documented default weighted model", () => {
    assert.equal(isValidBidderScoringWeights(DEFAULT_BIDDER_SCORING_WEIGHTS), true);
    assert.equal(isValidBidderScoringWeights({ ...DEFAULT_BIDDER_SCORING_WEIGHTS, leadership: 9 }), false);
    assert.equal(isValidBidderScoringWeights({ ...DEFAULT_BIDDER_SCORING_WEIGHTS, unrecognized: 1 }), false);
});

test("scores only owned players from completed matches and applies multiplier-adjusted points once", () => {
    const result = calculate();
    const ashTeam = result.leaderboard.find((row) => row.participantId === "a");
    const bilalTeam = result.leaderboard.find((row) => row.participantId === "b");

    assert.equal(result.completedMatches, 1);
    assert.equal(result.expectedMatches, 2);
    assert.equal(result.isFinal, false);
    assert.equal(ashTeam.totalFantasyPoints, 150);
    assert.equal(ashTeam.captainContribution.rawPoints, 55);
    assert.equal(ashTeam.captainContribution.multiplierAdjustedPoints, 110);
    assert.equal(ashTeam.viceCaptainContribution.multiplierAdjustedPoints, 40);
    assert.equal(ashTeam.playerContributions.some((player) => player.name === "Not Purchased"), false);
    assert.ok(ashTeam.performanceScore >= 0 && ashTeam.performanceScore <= 100);
    assert.ok(bilalTeam.performanceScore >= 0 && bilalTeam.performanceScore <= 100);
    assert.equal(ashTeam.performanceScore, 100);
    assert.equal(bilalTeam.performanceScore, 66.67);
    assert.equal(result.playerLeaderboard.length, 3);
    assert.equal(result.playerLeaderboard.find((player) => player.playerKey === "p1").matchesPlayed, 2);
    assert.equal(result.playerLeaderboard.find((player) => player.playerKey === "p1").runs, 75);
});

test("uses creator weights for the final rating and shares exactly tied ranks", () => {
    const weights = {
        playerPerformance: 100,
        teamMatch: 0,
        squadComposition: 0,
        auctionEfficiency: 0,
        leadership: 0,
        consistency: 0,
    };
    const result = calculate({ room: { min_squad_size: 1, tournament_expected_matches: 2, bidder_scoring_weights: weights } });
    for (const row of result.leaderboard) {
        assert.equal(row.weightedPerformanceScore, row.playerPerformanceScore);
    }

    const tied = buildBidderLeaderboard({
        participants: [
            { id: "a", team_name: "Alpha" },
            { id: "b", team_name: "Beta" },
        ],
        matches: [{ id: "m1", status: "completed", team_a_id: "a", team_b_id: "b", is_tie: true }],
        performances: [
            { match_id: "m1", participant_id: "a", player_key: "p1", runs: 10, balls: 10, fantasy_points: 10 },
            { match_id: "m1", participant_id: "b", player_key: "p2", runs: 10, balls: 10, fantasy_points: 10 },
        ],
        pointsTable: [
            { participant_id: "a", points: 1 },
            { participant_id: "b", points: 1 },
        ],
        squads: [
            { participant_id: "a", player_key: "p1", playing_role: "Batter" },
            { participant_id: "b", player_key: "p2", playing_role: "Batter" },
        ],
        playerPool: [],
        room: { min_squad_size: 1, tournament_expected_matches: 1, bidder_scoring_weights: weights },
    });
    assert.equal(tied.leaderboard[0].rank, 1);
    assert.equal(tied.leaderboard[1].rank, 1);
});

test("excludes unfinished matches and shows provisional state until all unique fixtures are completed", () => {
    const provisional = calculate({
        matches: [
            { id: "m1", status: "completed", team_a_id: "a", team_b_id: "b", winner_id: "a" },
            { id: "m2", status: "playing", team_a_id: "a", team_b_id: "b" },
        ],
        room: { min_squad_size: 1, tournament_expected_matches: 2 },
    });
    assert.equal(provisional.completedMatches, 1);
    assert.equal(provisional.isFinal, false);
    assert.equal(provisional.leaderboard.find((row) => row.participantId === "a").totalFantasyPoints, 100);
});

test("publishes no ratings before a completed match exists", () => {
    const result = buildBidderLeaderboard({
        participants: teams,
        matches: [{ id: "m1", status: "playing", team_a_id: "a", team_b_id: "b" }],
        performances,
        pointsTable: [],
        squads,
        playerPool: [],
        room: {},
    });

    test("assigns zero when every team scores zero and ranks using equal aggregate fixture sets", () => {
        const result = buildBidderLeaderboard({
            participants: teams,
            matches: [
                { id: "m1", status: "completed", team_a_id: "a", team_b_id: "b" },
                { id: "m2", status: "completed", team_a_id: "a", team_b_id: "b" },
            ],
            performances: [
                { match_id: "m1", participant_id: "a", player_key: "p1", fantasy_points: 0 },
                { match_id: "m1", participant_id: "b", player_key: "p3", fantasy_points: 0 },
                { match_id: "m2", participant_id: "a", player_key: "p1", fantasy_points: 0 },
                { match_id: "m2", participant_id: "b", player_key: "p3", fantasy_points: 0 },
            ],
            pointsTable: [],
            squads,
            playerPool: [],
            room: { min_squad_size: 1, tournament_expected_matches: 2 },
        });
        assert.deepEqual(result.leaderboard.map((row) => row.performanceScore), [0, 0]);
        assert.deepEqual(result.leaderboard.map((row) => row.rank), [1, 1]);
    });
    assert.deepEqual(result.leaderboard, []);
    assert.equal(result.expectedMatches, 1);
});
