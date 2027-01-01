const LEGACY_FANTASY_DEFAULTS = Object.freeze({
    run: 1,
    four: 1,
    six: 2,
    fifty: 8,
    hundred: 16,
    duck: -2,
    wicket: 25,
    bowledLbw: 8,
    threeWicket: 4,
    fourWicket: 8,
    fiveWicket: 16,
    maiden: 12,
    catch: 8,
    stumping: 12,
    runOut: 12,
    playerOfMatch: 10,
});

const T20_STRIKE_RATE = [
    { min: null, max: 50, points: -8 },
    { min: 50, max: 60, points: -6 },
    { min: 60, max: 70, points: -4 },
    { min: 70, max: 100, points: -2 },
    { min: 100, max: 130, points: 0 },
    { min: 130.01, max: 150.01, points: 2 },
    { min: 150.01, max: 170.01, points: 4 },
    { min: 170.01, max: 190.01, points: 6 },
    { min: 190.01, max: 210.01, points: 8 },
    { min: 210.01, max: 230.01, points: 10 },
    { min: 230.01, max: 250.01, points: 12 },
    { min: 250.01, max: 270.01, points: 14 },
    { min: 270.01, max: 290.01, points: 16 },
    { min: 290.01, max: 310.01, points: 18 },
    { min: 310.01, max: 330.01, points: 20 },
    { min: 330.01, max: 350.01, points: 22 },
    { min: 350.01, max: 370.01, points: 24 },
    { min: 370.01, max: 390.01, points: 26 },
    { min: 390.01, max: null, points: 28 },
];

const T20_ECONOMY = [
    { min: null, max: 2, points: 14 },
    { min: 2, max: 3, points: 12 },
    { min: 3, max: 4, points: 10 },
    { min: 4, max: 5, points: 8 },
    { min: 5, max: 6, points: 6 },
    { min: 6, max: 7, points: 4 },
    { min: 7, max: 8, points: 2 },
    { min: 8, max: 10, points: 0 },
    { min: 10, max: 11, points: -2 },
    { min: 11, max: 12, points: -4 },
    { min: 12, max: 13, points: -6 },
    { min: 13, max: 14, points: -8 },
    { min: 14, max: 15, points: -10 },
    { min: 15, max: 16, points: -12 },
    { min: 16, max: 17, points: -14 },
    { min: 17, max: 18, points: -16 },
    { min: 18, max: 19, points: -18 },
    { min: 19, max: 20, points: -20 },
    { min: 20, max: null, points: -22 },
];

function legacyFormatConfiguration(format, legacy = {}) {
    const points = { ...LEGACY_FANTASY_DEFAULTS, ...legacy };
    return {
        format,
        configuration_name: `${format} legacy scoring`,
        minimum_balls_for_strike_rate: null,
        minimum_overs_for_economy: null,
        batting_rules: {
            playing_xi: 0,
            run: points.run,
            four: points.four,
            six: points.six,
            duck: points.duck,
            duck_eligible_dismissals: ["bowled", "caught", "lbw", "run out", "stumped", "hit wicket", "caught and bowled"],
        },
        bowling_rules: {
            dot_ball: 0,
            wicket: points.wicket,
            lbw_bowled: points.bowledLbw,
            maiden: points.maiden,
            economy_rate_thresholds: [],
        },
        fielding_rules: {
            catch: points.catch,
            catches_bonus_threshold: 3,
            catches_bonus: 0,
            direct_run_out: points.runOut,
            shared_run_out: points.runOut,
            stumping: points.stumping,
        },
        milestone_rules: {
            batting: [
                { runs: 50, points: points.fifty },
                { runs: 100, points: points.hundred },
            ],
            bowling: [
                { wickets: 3, points: points.threeWicket },
                { wickets: 4, points: points.fourWicket },
                { wickets: 5, points: points.fiveWicket },
            ],
        },
        strike_rate_thresholds: [],
        special_rules: { player_of_match: points.playerOfMatch },
    };
}

function t20Configuration() {
    const bowlingMilestones = Array.from({ length: 8 }, (_, index) => ({
        wickets: index + 3,
        points: (index + 1) * 4 + 4,
    }));
    return {
        format: "T20",
        configuration_name: "T20 fantasy scoring",
        minimum_balls_for_strike_rate: 10,
        minimum_overs_for_economy: null,
        batting_rules: {
            playing_xi: 4,
            run: 1,
            four: 4,
            six: 6,
            duck: -2,
            duck_eligible_dismissals: ["bowled", "caught", "lbw", "run out", "stumped", "hit wicket", "caught and bowled"],
        },
        bowling_rules: {
            dot_ball: 2,
            wicket: 30,
            lbw_bowled: 8,
            maiden: 12,
            economy_rate_thresholds: T20_ECONOMY,
        },
        fielding_rules: {
            catch: 8,
            catches_bonus_threshold: 3,
            catches_bonus: 4,
            direct_run_out: 10,
            shared_run_out: 5,
            stumping: 12,
        },
        milestone_rules: {
            batting: [
                { runs: 25, points: 4 },
                { runs: 50, points: 8 },
                { runs: 75, points: 12 },
                { runs: 100, points: 16 },
            ],
            bowling: bowlingMilestones,
        },
        strike_rate_thresholds: T20_STRIKE_RATE,
        special_rules: { player_of_match: LEGACY_FANTASY_DEFAULTS.playerOfMatch },
    };
}

function testConfiguration(legacy) {
    const config = legacyFormatConfiguration("Test", legacy);
    return {
        ...config,
        configuration_name: "Test fantasy scoring",
        batting_rules: {
            ...config.batting_rules,
            playing_xi: 4,
            run: 1,
            four: 4,
            six: 6,
            duck: -2,
        },
        bowling_rules: {
            ...config.bowling_rules,
            wicket: 25,
            lbw_bowled: 8,
            maiden: 12,
        },
        fielding_rules: {
            ...config.fielding_rules,
            catch: 8,
            catches_bonus_threshold: 3,
            catches_bonus: 4,
            direct_run_out: 11,
            shared_run_out: 8,
            stumping: 12,
        },
        milestone_rules: {
            batting: [
                { runs: 25, points: 4 },
                { runs: 50, points: 8 },
                { runs: 75, points: 12 },
                { runs: 100, points: 16 },
                { runs: 125, points: 20 },
                { runs: 150, points: 24 },
            ],
            bowling: [],
        },
        strike_rate_thresholds: [],
    };
}

export function defaultScoringConfigurations(legacyFantasyRules = {}) {
    return [
        t20Configuration(),
        legacyFormatConfiguration("ODI", legacyFantasyRules),
        testConfiguration(legacyFantasyRules),
        legacyFormatConfiguration("T10", legacyFantasyRules),
    ].map((config) => ({
        ...config,
        version: 1,
        is_active: true,
        scoring_version: 1,
    }));
}

function asNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
}

function count(value) {
    return Math.max(0, asNumber(value));
}

function matchingThreshold(value, thresholds = []) {
    return thresholds.find((threshold) =>
        (threshold.min == null || value >= threshold.min)
        && (threshold.max == null || value < threshold.max),
    )?.points || 0;
}

function highestMilestone(value, milestones = [], key) {
    return milestones
        .filter((milestone) => value >= asNumber(milestone[key]))
        .sort((a, b) => asNumber(b[key]) - asNumber(a[key]))[0]?.points || 0;
}

function normalizedDismissal(value) {
    return String(value || "").toLowerCase().replace(/[^a-z]/g, "");
}

function round(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculatePlayerFantasyPoints(playerStats, matchFormat, scoringConfig) {
    if (!playerStats || !scoringConfig || scoringConfig.format !== matchFormat) {
        throw new Error(`A matching scoring configuration is required for ${matchFormat}.`);
    }

    const batting = scoringConfig.batting_rules || {};
    const bowling = scoringConfig.bowling_rules || {};
    const fielding = scoringConfig.fielding_rules || {};
    const runsScored = count(playerStats.runs);
    const ballsFaced = count(playerStats.balls_faced ?? playerStats.balls);
    const fours = count(playerStats.fours);
    const sixes = count(playerStats.sixes);
    const wickets = count(playerStats.wickets);
    const legalBallsBowled = count(playerStats.legal_balls_bowled ?? playerStats.balls_bowled);
    const runsConceded = count(playerStats.runs_conceded);
    const catches = count(playerStats.catches);
    const directRunOuts = count(playerStats.direct_run_outs ?? playerStats.run_outs);
    const sharedRunOuts = count(playerStats.shared_run_outs);
    const battingMilestone = highestMilestone(runsScored, scoringConfig.milestone_rules?.batting, "runs");
    const bowlingMilestone = highestMilestone(wickets, scoringConfig.milestone_rules?.bowling, "wickets");
    const strikeRate = ballsFaced > 0 ? round(runsScored / ballsFaced * 100) : null;
    const economyRate = legalBallsBowled > 0 ? round(runsConceded * 6 / legalBallsBowled) : null;
    const dismissals = (batting.duck_eligible_dismissals || []).map(normalizedDismissal);
    const dismissal = normalizedDismissal(playerStats.dismissal_type);
    const isEligibleDuck = !!playerStats.is_out
        && runsScored === 0
        && dismissal !== ""
        && dismissals.includes(dismissal);
    const minimumStrikeBalls = scoringConfig.minimum_balls_for_strike_rate;
    const hasStrikeEligibility = minimumStrikeBalls != null
        && ballsFaced >= count(minimumStrikeBalls)
        && strikeRate != null;
    const minimumEconomyOvers = scoringConfig.minimum_overs_for_economy;
    const hasEconomyEligibility = minimumEconomyOvers != null
        && legalBallsBowled >= count(minimumEconomyOvers) * 6
        && legalBallsBowled > 0;
    const dotBalls = count(playerStats.dot_balls);
    const stumpings = count(playerStats.stumpings);
    const directRunOutPoints = directRunOuts * asNumber(fielding.direct_run_out);
    const sharedRunOutPoints = sharedRunOuts * asNumber(fielding.shared_run_out);
    const breakdown = {
        playingXI: playerStats.is_playing_xi ? asNumber(batting.playing_xi) : 0,
        runs: runsScored * asNumber(batting.run),
        fours: fours * asNumber(batting.four),
        sixes: sixes * asNumber(batting.six),
        battingMilestone,
        strikeRate: hasStrikeEligibility
            ? matchingThreshold(strikeRate, scoringConfig.strike_rate_thresholds)
            : 0,
        duck: isEligibleDuck ? asNumber(batting.duck) : 0,
        dotBalls: dotBalls * asNumber(bowling.dot_ball),
        wickets: wickets * asNumber(bowling.wicket),
        lbwBowled: count(playerStats.bowled_lbw) * asNumber(bowling.lbw_bowled),
        maidenOvers: count(playerStats.maidens) * asNumber(bowling.maiden),
        bowlingMilestone,
        economy: hasEconomyEligibility
            ? matchingThreshold(economyRate, bowling.economy_rate_thresholds)
            : 0,
        catches: catches * asNumber(fielding.catch),
        catchesBonus: catches >= count(fielding.catches_bonus_threshold)
            ? asNumber(fielding.catches_bonus)
            : 0,
        directRunOuts: directRunOutPoints,
        sharedRunOuts: sharedRunOutPoints,
        stumpings: stumpings * asNumber(fielding.stumping),
        playerOfMatch: playerStats.is_player_of_match
            ? asNumber(scoringConfig.special_rules?.player_of_match)
            : 0,
    };
    const totalFantasyPoints = round(Object.values(breakdown).reduce((sum, points) => sum + points, 0));
    const battingPoints = round(
        breakdown.runs + breakdown.fours + breakdown.sixes + breakdown.battingMilestone
        + breakdown.strikeRate + breakdown.duck,
    );
    const bowlingPoints = round(
        breakdown.dotBalls + breakdown.wickets + breakdown.lbwBowled + breakdown.maidenOvers
        + breakdown.bowlingMilestone + breakdown.economy,
    );
    const fieldingPoints = round(
        breakdown.catches + breakdown.catchesBonus + breakdown.directRunOuts
        + breakdown.sharedRunOuts + breakdown.stumpings,
    );
    return {
        playerId: playerStats.player_key || playerStats.player_id || null,
        format: matchFormat,
        totalFantasyPoints,
        breakdown,
        categories: {
            batting: battingPoints,
            bowling: bowlingPoints,
            fielding: fieldingPoints,
            bonus: round(breakdown.playingXI + breakdown.playerOfMatch),
            penalty: round(Math.min(0, breakdown.duck + breakdown.strikeRate + breakdown.economy)),
        },
        strikeRate,
        economyRate,
        scoringConfigId: scoringConfig.id || null,
        scoringVersion: scoringConfig.version,
    };
}

export function validateScoringConfiguration(config) {
    const errors = [];
    if (!config || !["T20", "ODI", "Test", "T10"].includes(config.format)) {
        return ["Format must be T20, ODI, Test, or the legacy T10 format."];
    }
    for (const [label, value] of [
        ["minimum_balls_for_strike_rate", config.minimum_balls_for_strike_rate],
        ["minimum_overs_for_economy", config.minimum_overs_for_economy],
    ]) {
        if (value != null && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
            errors.push(`${label} must be a non-negative number or empty.`);
        }
    }
    const groups = [
        ["batting_rules", config.batting_rules],
        ["bowling_rules", config.bowling_rules],
        ["fielding_rules", config.fielding_rules],
        ["special_rules", config.special_rules],
    ];
    for (const [group, rules] of groups) {
        if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
            errors.push(`${group} must be an object.`);
            continue;
        }
        for (const [key, value] of Object.entries(rules)) {
            if (key === "duck_eligible_dismissals") {
                if (!Array.isArray(value) || value.some((dismissal) => typeof dismissal !== "string")) {
                    errors.push(`${group}.${key} must be an array of dismissal names.`);
                }
            } else if (key === "economy_rate_thresholds") {
                if (!Array.isArray(value)) errors.push(`${group}.${key} must be an array.`);
            } else if (typeof value !== "number" || !Number.isFinite(value)) {
                errors.push(`${group}.${key} must be a finite number.`);
            }
        }
    }
    const validateRanges = (name, ranges) => {
        if (!Array.isArray(ranges)) {
            errors.push(`${name} must be an array.`);
            return;
        }
        const sorted = ranges.slice().sort((a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity));
        let previousMax = -Infinity;
        for (const range of sorted) {
            if (typeof range.points !== "number" || !Number.isFinite(range.points)
                || (range.min != null && (!Number.isFinite(range.min) || range.min < 0))
                || (range.max != null && (!Number.isFinite(range.max) || range.max < 0))
                || (range.min != null && range.max != null && range.min >= range.max)) {
                errors.push(`${name} contains an invalid threshold.`);
            }
            const min = range.min ?? -Infinity;
            const max = range.max ?? Infinity;
            if (min < previousMax) errors.push(`${name} contains overlapping thresholds.`);
            previousMax = Math.max(previousMax, max);
        }
    };
    validateRanges("strike_rate_thresholds", config.strike_rate_thresholds);
    validateRanges("bowling_rules.economy_rate_thresholds", config.bowling_rules?.economy_rate_thresholds);
    for (const [name, rows, key] of [
        ["batting milestones", config.milestone_rules?.batting, "runs"],
        ["bowling milestones", config.milestone_rules?.bowling, "wickets"],
    ]) {
        if (!Array.isArray(rows)) {
            errors.push(`${name} must be an array.`);
            continue;
        }
        const thresholds = rows.map((row) => row?.[key]);
        if (thresholds.some((value) => !Number.isFinite(value) || value <= 0)
            || new Set(thresholds).size !== thresholds.length
            || rows.some((row) => !Number.isFinite(row?.points))) {
            errors.push(`${name} need unique positive thresholds and finite point values.`);
        }
    }
    if (!config.milestone_rules || typeof config.milestone_rules !== "object") {
        errors.push("milestone_rules must be an object.");
    }
    return errors;
}
