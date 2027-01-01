import test from "node:test";
import assert from "node:assert/strict";
import { calculatePlayerFantasyPoints, defaultScoringConfigurations, validateScoringConfiguration } from "../src/lib/fantasy-scoring.js";
import { simulateMatch } from "../src/lib/match-sim.server.js";

const configs = Object.fromEntries(
    defaultScoringConfigurations().map((config) => [config.format, config]),
);

function score(stats = {}, format = "T20", config = configs[format]) {
    return calculatePlayerFantasyPoints(stats, format, config);
}

test("awards only the highest batting and bowling milestones", () => {
    for (const [runs, expected] of [[25, 4], [50, 8], [75, 12], [100, 16], [105, 16]]) {
        assert.equal(score({ runs }).breakdown.battingMilestone, expected);
    }
    for (const [wickets, expected] of [[3, 8], [4, 12], [5, 16], [8, 28], [10, 36]]) {
        assert.equal(score({ wickets }).breakdown.bowlingMilestone, expected);
    }
});

test("scores actual boundaries, runs, starting XI and format-specific values", () => {
    const batter = score({ is_playing_xi: true, runs: 105, balls: 100, fours: 3, sixes: 4 });
    assert.equal(batter.breakdown.playingXI, 4);
    assert.equal(batter.breakdown.runs, 105);
    assert.equal(batter.breakdown.fours, 12);
    assert.equal(batter.breakdown.sixes, 24);
    assert.equal(batter.breakdown.battingMilestone, 16);
    assert.equal(batter.totalFantasyPoints, 161);

    assert.equal(score({ runs: 50 }, "ODI").breakdown.fours, 0);
    assert.equal(score({ runs: 50 }, "ODI").breakdown.battingMilestone, 8);
    assert.equal(score({ is_playing_xi: true, runs: 125 }, "Test").breakdown.playingXI, 4);
    assert.equal(score({ is_playing_xi: true, runs: 125 }, "Test").breakdown.battingMilestone, 20);
    assert.equal(score({ wickets: 2 }, "Test").breakdown.wickets, 50);
    assert.equal(score({ direct_run_outs: 1, shared_run_outs: 1 }, "Test").breakdown.directRunOuts, 11);
    assert.equal(score({ direct_run_outs: 1, shared_run_outs: 1 }, "Test").breakdown.sharedRunOuts, 8);
});

test("penalizes only eligible dismissed ducks and never divides by zero", () => {
    assert.equal(score({ runs: 0, is_out: true, dismissal_type: "bowled" }).breakdown.duck, -2);
    assert.equal(score({ runs: 0, is_out: false, dismissal_type: "" }).breakdown.duck, 0);
    assert.equal(score({ runs: 0, is_out: true, dismissal_type: "retired hurt" }).breakdown.duck, 0);
    assert.equal(score({ runs: 30, balls: 0 }).strikeRate, null);
});

test("applies strike-rate and economy thresholds only when configured eligibility is met", () => {
    const strike = score({ runs: 39, balls: 10 });
    assert.equal(strike.strikeRate, 390);
    assert.equal(strike.breakdown.strikeRate, 26);
    assert.equal(score({ runs: 39, balls: 9 }).breakdown.strikeRate, 0);
    assert.equal(score({ runs: 13, balls: 10 }).breakdown.strikeRate, 0);
    assert.equal(score({ runs: 1301, balls: 1000 }).breakdown.strikeRate, 2);

    const economyConfig = { ...configs.T20, minimum_overs_for_economy: 3.5 };
    assert.equal(score({ runs_conceded: 11, legal_balls_bowled: 22 }, "T20", economyConfig).economyRate, 3);
    assert.equal(score({ runs_conceded: 11, legal_balls_bowled: 22 }, "T20", economyConfig).breakdown.economy, 10);
    assert.equal(score({ runs_conceded: 10, legal_balls_bowled: 20 }, "T20", economyConfig).breakdown.economy, 0);
});

test("scores wicket, dot-ball, LBW, maiden and fielding categories independently", () => {
    const result = score({
        wickets: 2,
        dot_balls: 3,
        bowled_lbw: 1,
        maidens: 1,
        catches: 3,
        direct_run_outs: 1,
        shared_run_outs: 2,
        stumpings: 1,
    });
    assert.equal(result.breakdown.wickets, 60);
    assert.equal(result.breakdown.dotBalls, 6);
    assert.equal(result.breakdown.lbwBowled, 8);
    assert.equal(result.breakdown.maidenOvers, 12);
    assert.equal(result.breakdown.catches, 24);
    assert.equal(result.breakdown.catchesBonus, 4);
    assert.equal(result.breakdown.directRunOuts, 10);
    assert.equal(result.breakdown.sharedRunOuts, 10);
    assert.equal(result.breakdown.stumpings, 12);
});

test("validates thresholds and rejects scoring a format with another format's rules", () => {
    assert.deepEqual(validateScoringConfiguration(configs.T20), []);
    assert.deepEqual(validateScoringConfiguration(configs.ODI), []);
    assert.deepEqual(validateScoringConfiguration(configs.Test), []);
    assert.throws(() => calculatePlayerFantasyPoints({}, "ODI", configs.T20), /matching scoring configuration/);

    const invalid = {
        ...configs.T20,
        strike_rate_thresholds: [{ min: 0, max: 100, points: 0 }, { min: 90, max: 120, points: 1 }],
    };
    assert.ok(validateScoringConfiguration(invalid).some((message) => message.includes("overlapping")));
});

test("simulator returns four Test innings and records run-outs as non-bowler wickets", () => {
    const squad = (team) => Array.from({ length: 11 }, (_, index) => ({
        player_key: `${team}-${index}`,
        player_name: `${team} Player ${index}`,
        participant_id: team,
        team_name: team,
        playing_role: index < 5 ? "Batter" : "Bowler",
        is_keeper: index === 10,
        batting_order: index + 1,
        performance_score: 60,
    }));
    const result = simulateMatch({
        teamA: { participant_id: "a", team_name: "Alpha" },
        teamB: { participant_id: "b", team_name: "Beta" },
        squadA: squad("a"),
        squadB: squad("b"),
        pool: {},
        format: "Test",
        seed: 91234,
    });

    assert.equal(result.inningsCount, 4);
    assert.equal(result.innings.length, 4);
    assert.ok(result.deliveries.some((delivery) => delivery.innings === 4));
    const bowlerWickets = new Map();
    const directRunOuts = new Map();
    const sharedRunOuts = new Map();
    for (const delivery of result.deliveries) {
        if (delivery.is_wicket && delivery.wicket_type !== "run out") {
            bowlerWickets.set(delivery.bowler_key, (bowlerWickets.get(delivery.bowler_key) || 0) + 1);
        }
        if (delivery.wicket_type === "run out" && delivery.run_out_type === "direct") {
            directRunOuts.set(delivery.fielder_key, (directRunOuts.get(delivery.fielder_key) || 0) + 1);
        }
        if (delivery.wicket_type === "run out" && delivery.run_out_type === "shared") {
            for (const key of [delivery.fielder_key, delivery.second_fielder_key]) {
                sharedRunOuts.set(key, (sharedRunOuts.get(key) || 0) + 1);
            }
        }
    }
    assert.ok(result.deliveries.some((delivery) => delivery.wicket_type === "run out"));
    for (const performance of result.performances) {
        assert.equal(performance.wickets, bowlerWickets.get(performance.player_key) || 0);
        assert.equal(performance.direct_run_outs, directRunOuts.get(performance.player_key) || 0);
        assert.equal(performance.shared_run_outs, sharedRunOuts.get(performance.player_key) || 0);
    }
});

test("simulator supports five-player squads in T20, ODI and Test formats", () => {
    const squad = (team) => Array.from({ length: 5 }, (_, index) => ({
        player_key: `${team}-${index}`,
        player_name: `${team} Player ${index}`,
        participant_id: team,
        team_name: team,
        playing_role: index < 2 ? "Batter" : "Bowler",
        batting_order: index + 1,
        performance_score: 60,
    }));
    for (const [format, expectedInnings, expectedOvers] of [
        ["T20", 2, 20],
        ["ODI", 2, 50],
        ["Test", 4, 90],
    ]) {
        const result = simulateMatch({
            teamA: { id: "team-a", team_name: "Alpha" },
            teamB: { id: "team-b", team_name: "Beta" },
            squadA: squad("team-a"),
            squadB: squad("team-b"),
            pool: {},
            format,
            seed: 91234,
        });

        assert.equal(result.inningsCount, expectedInnings, `${format} innings count`);
        assert.equal(result.oversLimit, expectedOvers, `${format} overs limit`);
        assert.ok(result.innings.every((innings) => ["team-a", "team-b"].includes(innings.participant_id)));
        assert.ok(result.innings.every((innings) => innings.wickets <= 4), `${format} must respect the 5-player squad limit`);
        assert.ok(result.deliveries.every((delivery) => delivery.batter_key && delivery.bowler_key));
    }
});
