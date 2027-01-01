const aliases = {
    full_name: ["player name", "full name", "name", "player"],
    nationality: ["country", "nationality", "nation"],
    playing_role: ["role", "playing role", "player role", "category", "player category"],
    batting_style: ["batting style", "bat style"],
    bowling_style: ["bowling style", "bowl style"],
    previous_team: ["previous team", "previous franchise", "prev team", "franchise", "team affiliation"],
    base_price: ["base price", "baseprice", "reserve price", "starting price", "auction price"],
    matches: ["matches", "match", "matches played", "appearances"],
    runs: ["runs", "total runs", "career runs"],
    highest: ["highest", "highest score", "high score", "hs"],
    batting_avg: ["batting average", "batting avg", "bat avg", "bat avg."],
    batting_sr: ["strike rate", "batting strike rate", "batting sr", "sr"],
    wickets: ["wickets", "wicket", "wkts", "wkt"],
    economy: ["economy", "economy rate", "economy rate (rpo)", "econ"],
    bowling_avg: ["bowling average", "bowling avg", "bowl avg"],
    bowling_sr: ["bowling strike rate", "bowling sr", "bowl sr"],
    not_outs: ["not outs", "notouts", "not out"],
    thirties: ["30s", "thirties", "scores of 30"],
    fifties: ["50s", "fifties", "scores of 50"],
    hundreds: ["100s", "hundreds", "centuries"],
    fours: ["4s", "fours", "boundaries"],
    sixes: ["6s", "sixes"],
    ducks: ["ducks"],
    catches: ["catches", "catches taken"],
    stumpings: ["stumpings", "dismissals by stumping"],
    run_outs: ["run outs", "runouts"],
    experience: ["experience", "experience years", "years of experience"],
    player_of_match_awards: ["player of the match", "player of match awards", "pom", "potm"],
    recent_form_score: ["recent form", "recent form score", "recent performance score", "last 5 matches score"],
    balls_faced: ["balls faced", "balls"],
    innings: ["innings", "innings played"],
    seasons_played_count: ["seasons", "seasons played"],
    captaincy_win_percentage: ["captaincy win percentage", "captaincy win %", "win percentage"],
    captaincy_matches: ["captaincy matches"],
};

const aliasesByName = new Map(
    Object.entries(aliases).flatMap(([key, names]) =>
        [[key, key], ...names.map((name) => [name, key])],
    ),
);

const numericAttributes = new Set([
    "base_price", "matches", "runs", "highest", "batting_avg", "batting_sr",
    "wickets", "economy", "bowling_avg", "bowling_sr", "not_outs", "thirties",
    "fifties", "hundreds", "fours", "sixes", "ducks", "catches", "stumpings",
    "run_outs", "experience", "player_of_match_awards",
    "recent_form_score", "balls_faced", "innings", "seasons_played_count",
    "captaincy_win_percentage", "captaincy_matches",
]);
const integerAttributes = new Set([
    "matches", "runs", "highest", "wickets", "not_outs", "thirties", "fifties",
    "hundreds", "fours", "sixes", "ducks", "catches", "stumpings", "run_outs",
    "player_of_match_awards",
    "balls_faced", "innings", "seasons_played_count", "captaincy_matches",
    "captaincy_matches",
]);

export function isRefreshableSnapshotStatus(status) {
    return ["available", "nominated", "unsold"].includes(String(status ?? "").toLowerCase());
}

export function normalizeAttributeName(value) {
    return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function canonicalPlayerAttribute(value) {
    return aliasesByName.get(normalizeAttributeName(value)) || null;
}

export function normalizePlayerAttributes(player = {}) {
    const normalized = { ...player };
    const custom = player.custom_attributes && typeof player.custom_attributes === "object"
        ? player.custom_attributes
        : {};
    for (const [name, value] of Object.entries(custom)) {
        const key = canonicalPlayerAttribute(name);
        if (key && (normalized[key] === null || normalized[key] === undefined || normalized[key] === "")) {
            normalized[key] = value;
        }
    }
    return normalized;
}

export function projectPlayerSnapshotAttributes(player = {}) {
    return {
        full_name: player.full_name,
        nationality: player.nationality || "",
        playing_role: player.playing_role || "",
        batting_style: player.batting_style || "",
        bowling_style: player.bowling_style || "",
        previous_team: player.previous_team || "",
        experience: player.experience ?? null,
        matches: player.matches ?? null,
        runs: player.runs ?? null,
        highest_score: player.highest ?? null,
        batting_average: player.batting_avg ?? null,
        strike_rate: player.batting_sr ?? null,
        not_outs: player.not_outs ?? null,
        thirties: player.thirties ?? null,
        fifties: player.fifties ?? null,
        hundreds: player.hundreds ?? null,
        fours: player.fours ?? null,
        sixes: player.sixes ?? null,
        ducks: player.ducks ?? null,
        wickets: player.wickets ?? null,
        bowling_best: player.bowling_best ?? null,
        economy_rate: player.economy ?? null,
        bowling_average: player.bowling_avg ?? null,
        bowling_strike_rate: player.bowling_sr ?? null,
        catches: player.catches ?? null,
        stumpings: player.stumpings ?? null,
        run_outs: player.run_outs ?? null,
        player_of_match_awards: player.player_of_match_awards ?? null,
        recent_performance_score: player.recent_performance_score ?? null,
        recent_form_score: player.recent_form_score ?? null,
        last_5_matches_score: player.last_5_matches_score ?? null,
        custom_attributes: player.custom_attributes && typeof player.custom_attributes === "object"
            ? player.custom_attributes
            : {},
    };
}

export function inferImportedValue(raw, canonicalKey = null) {
    const text = String(raw ?? "").trim();
    if (!text) return null;
    if (!canonicalKey || numericAttributes.has(canonicalKey)) {
        const numericText = canonicalKey && numericAttributes.has(canonicalKey)
            ? text.replace(/[₹,\s]/g, "").replace(/%$/, "")
            : text.replace(/,/g, "");
        if (/^-?\d+(?:\.\d+)?$/.test(numericText)) {
            const value = Number(numericText);
            if (Number.isFinite(value)) return value;
        }
    }
    return text;
}

export function importedAttributeType(values = []) {
    const populated = values.map((value) => inferImportedValue(value)).filter((value) => value != null);
    if (populated.length && populated.every((value) => typeof value === "number")) return "number";
    return "text";
}

export function validateMappedAttribute(value, key) {
    if (value == null || !numericAttributes.has(key)) return null;
    if (typeof value !== "number" || !Number.isFinite(value)) return `${key} must be a valid number`;
    if (integerAttributes.has(key) && !Number.isInteger(value)) return `${key} must be a whole number`;
    if (key === "base_price" && value < 0) return "base_price must be a non-negative number";
    return null;
}

const STAT_FIELDS = [
    ["Matches", ["matches"]],
    ["Runs", ["runs"]],
    ["Highest score", ["highest_score", "highest"]],
    ["Recent form", ["recent_form_score", "recent_performance_score", "last_5_matches_score"]],
    ["Batting average", ["batting_average", "batting_avg"]],
    ["Strike rate", ["strike_rate", "batting_sr"]],
    ["Wickets", ["wickets"]],
    ["Economy", ["economy_rate", "economy"]],
    ["Bowling average", ["bowling_average", "bowling_avg"]],
    ["Bowling strike rate", ["bowling_strike_rate", "bowling_sr"]],
    ["Fours", ["fours"]],
    ["Sixes", ["sixes"]],
    ["Hundreds", ["hundreds"]],
    ["Catches", ["catches"]],
    ["Stumpings", ["stumpings"]],
    ["Player of the match", ["player_of_match_awards"]],
];

function firstValue(record, keys) {
    for (const key of keys) {
        const value = record?.[key];
        if (value !== null && value !== undefined && value !== "") return value;
    }
    return undefined;
}

export function getPlayerStatistics(player) {
    const custom = player?.custom_attributes && typeof player.custom_attributes === "object"
        ? player.custom_attributes
        : {};
    return STAT_FIELDS.map(([label, keys]) => {
        let value = firstValue(player, keys);
        if (value === undefined) {
            const customEntry = Object.entries(custom).find(([name]) =>
                keys.includes(canonicalPlayerAttribute(name)),
            );
            value = customEntry?.[1];
        }
        return value === undefined || value === null || value === ""
            ? null
            : { label, value };
    }).filter(Boolean);
}

export function getPlayerDetailAttributes(player) {
    const custom = player?.custom_attributes && typeof player.custom_attributes === "object"
        ? Object.entries(player.custom_attributes)
        : [];
    const excluded = new Set(["full_name", "base_price"]);
    const normalized = normalizePlayerAttributes(player);
    const originalNames = new Set(custom.map(([name]) => normalizeAttributeName(name)));
    const customDetails = custom.filter(([name, value]) => {
        const key = canonicalPlayerAttribute(name);
        return value !== null && value !== undefined && value !== ""
            && (!key || !excluded.has(key) && (normalized[key] === null || normalized[key] === undefined || normalized[key] === ""));
    });
    const direct = Object.entries(player || {})
        .filter(([key, value]) =>
            ["experience"].includes(key)
            && value !== null && value !== undefined && value !== ""
            && !excluded.has(canonicalPlayerAttribute(key) || key)
            && !originalNames.has(normalizeAttributeName(key)),
        )
        .map(([key, value]) => [key.replace(/_/g, " "), value]);
    return [...direct, ...customDetails];
}
