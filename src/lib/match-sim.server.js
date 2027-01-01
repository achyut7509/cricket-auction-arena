// Ball-by-ball cricket simulation driven by the Host-managed player statistics.
// Deterministic per match seed so every client renders the same authoritative result.
// Server-only module.

export const MATCH_SIMULATION_VERSION = "match-sim-v1";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const OVERS = { T10: 10, T20: 20, ODI: 50, Test: 90 };

function pick(rand, weights) {
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    for (let i = 0; i < weights.length; i += 1) {
        r -= weights[i];
        if (r <= 0) return i;
    }
    return weights.length - 1;
}

const ORDINARY = ["", "a sharp single", "worked into the gap for two", "squeezed away for three"];

function battingOrder(squad, pool) {
    const withScore = squad.map((s) => ({ ...s, pool: pool[s.player_key] || {} }));
    const explicit = withScore.every((s) => Number.isFinite(s.batting_order) && s.batting_order > 0);
    if (explicit) return withScore.sort((a, b) => a.batting_order - b.batting_order);
    return withScore.sort((a, b) => (b.pool.batting_score ?? b.performance_score ?? 0) - (a.pool.batting_score ?? a.performance_score ?? 0));
}

function bowlingAttack(squad, pool) {
    const withPool = squad.map((s) => ({ ...s, pool: pool[s.player_key] || {} }));
    const ranked = withPool
        .filter((s) => (s.pool.balls_bowled || 0) > 0 || s.playing_role === "Bowler" || s.playing_role === "All-rounder")
        .sort((a, b) => (b.pool.bowling_score ?? 0) - (a.pool.bowling_score ?? 0));
    const attack = ranked.slice(0, 6);
    if (attack.length >= 5) return attack;
    const extras = withPool
        .filter((s) => !attack.find((a) => a.player_key === s.player_key))
        .sort((a, b) => (b.performance_score ?? 0) - (a.performance_score ?? 0));
    return [...attack, ...extras].slice(0, 5);
}

/**
 * @param {object} input teamA/teamB {participant_id, team_name}, squadA/squadB arrays,
 *   pool map keyed by player_key, match format, and deterministic simulation seed.
 */
export function simulateMatch({ teamA, teamB, squadA, squadB, pool, format = "T20", seed }) {
    const oversLimit = OVERS[format] || 20;
    const rand = rng(seed || 1234567);
    const deliveries = [];
    const perfs = new Map();
    const playingXIA = battingOrder(squadA, pool).slice(0, 11);
    const playingXIB = battingOrder(squadB, pool).slice(0, 11);

    const side = (team, squad) => ({
        id: team.participant_id || team.id,
        name: team.team_name,
        batters: battingOrder(squad, pool).map((s) => ({
            key: s.player_key,
            name: s.player_name,
            role: s.playing_role,
            is_keeper: !!s.is_keeper,
            runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: "",
        })),
        attack: bowlingAttack(squad, pool).map((s) => ({
            key: s.player_key,
            name: s.player_name,
            balls: 0, runs: 0, wickets: 0, maidens: 0, bowledLbw: 0,
        })),
        fielders: squad.map((s) => ({ key: s.player_key, name: s.player_name, is_keeper: !!s.is_keeper })),
    });

    const A = side(teamA, playingXIA);
    const B = side(teamB, playingXIB);

    const perfFor = (playerKey, name, teamName, participantId) => {
        const id = `${participantId}:${playerKey}`;
        if (!perfs.has(id)) {
            perfs.set(id, {
                player_key: playerKey, player_name: name, team_name: teamName, participant_id: participantId,
                runs: 0, balls: 0, fours: 0, sixes: 0, is_out: false, dismissal_type: "",
                is_playing_xi: false, wickets: 0, dot_balls: 0, balls_bowled: 0,
                runs_conceded: 0, maidens: 0, catches: 0, stumpings: 0,
                run_outs: 0, direct_run_outs: 0, shared_run_outs: 0, bowled_lbw: 0,
            });
        }
        return perfs.get(id);
    };
    for (const [team, squad, playingXI] of [
        [A, squadA, playingXIA],
        [B, squadB, playingXIB],
    ]) {
        const selected = new Set(playingXI.map((player) => player.player_key));
        squad.forEach((player) => {
            perfFor(player.player_key, player.player_name, team.name, team.id).is_playing_xi =
                selected.has(player.player_key);
        });
    }

    const stats = (p) => pool[p.key] || {};

    function playInnings(batting, bowling, inningsNo, target) {
        const inningsBatters = batting.batters.map((player) => ({
            ...player, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: "",
        }));
        const inningsAttack = bowling.attack.map((player) => ({
            ...player, balls: 0, runs: 0, wickets: 0, maidens: 0, bowledLbw: 0,
        }));
        let runs = 0;
        let wickets = 0;
        let legalBalls = 0;
        let striker = 0;
        let nonStriker = 1;
        let nextBatter = 2;
        let lastBowler = null;
        let overRuns = 0;
        let overBowlerRuns = 0;
        let overWickets = 0;
        let overBowler = null;
        const oversArr = [];

        const currentOver = () => Math.floor(legalBalls / 6);
        const remainingBalls = () => oversLimit * 6 - legalBalls;
        const maximumWickets = Math.max(0, Math.min(10, inningsBatters.length - 1));
        const allOut = () => wickets >= maximumWickets;

        while (legalBalls < oversLimit * 6 && !allOut()) {
            if (target != null && runs >= target) break;

            // choose bowler for this over
            if (legalBalls % 6 === 0) {
                const eligible = inningsAttack.filter((b) => b.key !== lastBowler);
                const bowler = eligible.length
                    ? eligible[pick(rand, eligible.map((b) => 1 + (stats(b).wickets || 0) / 12))]
                    : inningsAttack[0];
                overBowler = bowler;
                lastBowler = bowler.key;
                overRuns = 0;
                overBowlerRuns = 0;
                overWickets = 0;
            }

            const batter = inningsBatters[striker];
            const bStats = stats(batter);
            const wStats = stats(overBowler);
            const batterSkill = clamp((bStats.batting_average || 24) / 30, 0.45, 1.7);
            const bowlerSkill = clamp(26 / (wStats.bowling_average || 30), 0.45, 1.7);

            let aggression = clamp((bStats.strike_rate || 125) / 128, 0.6, 1.6);
            if (target != null) {
                const rrr = ((target - runs) / Math.max(remainingBalls(), 1)) * 6;
                aggression *= clamp(0.85 + (rrr - 8) / 16, 0.8, 1.85);
            }
            if (currentOver() >= oversLimit - 3) aggression *= 1.1;
            if (batter.balls < 3) aggression *= 0.92;

            const sequence = deliveries.length + 1;
            const ballInOver = (legalBalls % 6) + 1;
            const commentaryBase = {
                match_id: null, innings: inningsNo, sequence, over_number: currentOver() + 1, ball_in_over: ballInOver,
                batting_team: batting.name, batter_key: batter.key, batter_name: batter.name,
                bowler_key: overBowler.key, bowler_name: overBowler.name,
            };

            // extras first
            const extraRoll = rand();
            if (extraRoll < 0.022) {
                runs += 1; overRuns += 1; overBowlerRuns += 1; overBowler.runs += 1;
                const pf = perfFor(overBowler.key, overBowler.name, bowling.name, bowling.id);
                pf.runs_conceded += 1;
                deliveries.push({
                    ...commentaryBase, runs: 0, extras: 1, extra_type: "wide", is_legal: false, is_wicket: false,
                    commentary: `Wide down the leg side.`, score_runs: runs, score_wickets: wickets, score_balls: legalBalls
                });
                continue;
            }
            if (extraRoll < 0.030) {
                runs += 1; overRuns += 1; overBowlerRuns += 1; overBowler.runs += 1;
                const pf = perfFor(overBowler.key, overBowler.name, bowling.name, bowling.id);
                pf.runs_conceded += 1;
                const batterPf = perfFor(batter.key, batter.name, batting.name, batting.id);
                batter.balls += 1;
                batterPf.balls += 1;
                deliveries.push({
                    ...commentaryBase, runs: 0, extras: 1, extra_type: "no-ball", is_legal: false, is_wicket: false,
                    commentary: `No ball, overstepped.`, score_runs: runs, score_wickets: wickets, score_balls: legalBalls
                });
                continue;
            }

            legalBalls += 1;
            batter.balls += 1;
            overBowler.balls += 1;
            const batPf = perfFor(batter.key, batter.name, batting.name, batting.id);
            const bowlPf = perfFor(overBowler.key, overBowler.name, bowling.name, bowling.id);
            batPf.balls += 1;
            bowlPf.balls_bowled += 1;

            const wicketChance = clamp((0.052 * bowlerSkill) / batterSkill * (0.85 + aggression * 0.3) * (batter.balls < 3 ? 1.3 : 1), 0.018, 0.2);
            const isWicket = rand() < wicketChance;

            if (isWicket) {
                wickets += 1;
                overWickets += 1;
                batter.out = true;
                batPf.is_out = true;
                const roll = rand();
                let wicketType = "caught";
                let fielder = null;
                let secondFielder = null;
                if (roll < 0.5) { wicketType = "caught"; fielder = bowling.fielders[Math.floor(rand() * bowling.fielders.length)]; }
                else if (roll < 0.68) wicketType = "bowled";
                else if (roll < 0.8) wicketType = "lbw";
                else if (roll < 0.88) {
                    wicketType = "run out";
                    fielder = bowling.fielders[Math.floor(rand() * bowling.fielders.length)];
                    if (rand() < 0.5 && bowling.fielders.length > 1) {
                        secondFielder = bowling.fielders.find((player) => player.key !== fielder.key);
                    }
                }
                else if (roll < 0.95) { wicketType = "stumped"; fielder = bowling.fielders.find((f) => f.is_keeper) || bowling.fielders[0]; }
                else { wicketType = "caught and bowled"; fielder = { key: overBowler.key, name: overBowler.name }; }

                batPf.dismissal_type = wicketType;
                if (wicketType !== "run out") { overBowler.wickets += 1; bowlPf.wickets += 1; }
                if (wicketType === "bowled" || wicketType === "lbw") { overBowler.bowledLbw += 1; bowlPf.bowled_lbw += 1; }
                if (fielder && (wicketType === "caught" || wicketType === "caught and bowled")) {
                    perfFor(fielder.key, fielder.name, bowling.name, bowling.id).catches += 1;
                }
                if (fielder && wicketType === "stumped") { const fp = perfFor(fielder.key, fielder.name, bowling.name, bowling.id); fp.stumpings += 1; }
                if (fielder && wicketType === "run out") {
                    const fp = perfFor(fielder.key, fielder.name, bowling.name, bowling.id);
                    if (secondFielder) {
                        fp.shared_run_outs += 1;
                        const secondFp = perfFor(secondFielder.key, secondFielder.name, bowling.name, bowling.id);
                        secondFp.shared_run_outs += 1;
                        secondFp.run_outs += 1;
                    } else {
                        fp.direct_run_outs += 1;
                    }
                    fp.run_outs += 1;
                }

                batter.dismissal = wicketType === "caught" && fielder ? `c ${fielder.name.split(" ").pop()} b ${overBowler.name.split(" ").pop()}` : wicketType === "run out" ? "run out" : wicketType;
                if (wicketType === "run out" && fielder) {
                    batter.dismissal = secondFielder
                        ? `run out (${fielder.name.split(" ").pop()}, ${secondFielder.name.split(" ").pop()})`
                        : `run out (${fielder.name.split(" ").pop()})`;
                }
                bowlPf.dot_balls += 1;
                deliveries.push({
                    ...commentaryBase, runs: 0, extras: 0, extra_type: "", is_legal: true, is_wicket: true, wicket_type: wicketType,
                    dismissed_key: batter.key, dismissed_name: batter.name,
                    fielder_key: fielder?.key || "", fielder_name: fielder?.name || "",
                    second_fielder_key: secondFielder?.key || "", second_fielder_name: secondFielder?.name || "",
                    run_out_type: secondFielder ? "shared" : wicketType === "run out" ? "direct" : "",
                    commentary: `OUT! ${batter.name} ${wicketType}.`, score_runs: runs, score_wickets: wickets, score_balls: legalBalls
                });

                if (allOut()) break;
                striker = nextBatter;
                nextBatter += 1;
                continue;
            }

            const aggr = aggression;
            const outcome = pick(rand, [
                40 / aggr, 27, 8.5, 1.2, 10 * aggr, 5 * aggr * aggr,
            ]);
            const runsOffBat = [0, 1, 2, 3, 4, 6][outcome];
            let extra = 0;
            let extraType = "";
            if (runsOffBat === 0 && rand() < 0.03) { extra = 1; extraType = rand() < 0.5 ? "bye" : "leg bye"; }

            const totalRuns = runsOffBat + extra;
            runs += totalRuns;
            overRuns += totalRuns;
            batter.runs += runsOffBat;
            if (runsOffBat === 4) { batter.fours += 1; batPf.fours += 1; }
            if (runsOffBat === 6) { batter.sixes += 1; batPf.sixes += 1; }
            batPf.runs += runsOffBat;
            if (totalRuns === 0) bowlPf.dot_balls += 1;
            const bowlerRuns = runsOffBat + (extraType === "bye" || extraType === "leg bye" ? 0 : extra);
            overBowlerRuns += bowlerRuns;
            overBowler.runs += bowlerRuns;
            bowlPf.runs_conceded += runsOffBat + (extraType === "bye" || extraType === "leg bye" ? 0 : extra);

            const commentary = isWicket ? "" : runsOffBat === 6
                ? `SIX! ${batter.name} launches it over long-on.`
                : runsOffBat === 4
                    ? `FOUR! Cracked through the covers.`
                    : runsOffBat === 0
                        ? `Dot ball, good length.`
                        : `${batter.name} takes ${ORDINARY[runsOffBat] || runsOffBat}`;

            deliveries.push({
                ...commentaryBase, runs: runsOffBat, extras: extra, extra_type: extraType, is_legal: true, is_wicket: false,
                commentary, score_runs: runs, score_wickets: wickets, score_balls: legalBalls
            });

            if (runsOffBat % 2 === 1) [striker, nonStriker] = [nonStriker, striker];

            if (legalBalls % 6 === 0) {
                if (overBowlerRuns === 0) { overBowler.maidens += 1; bowlPf.maidens += 1; }
                oversArr.push({ over: currentOver(), runs: overRuns, wickets: overWickets });
                [striker, nonStriker] = [nonStriker, striker];
            }
        }

        if (legalBalls % 6 !== 0 && overBowler) oversArr.push({ over: currentOver(), runs: overRuns, wickets: overWickets });

        return {
            participant_id: batting.id, team_name: batting.name, runs, wickets, balls: legalBalls,
            overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
            batting: inningsBatters, bowling: inningsAttack, oversArr, allOut: allOut(),
        };
    }

    const first = playInnings(A, B, 1, null);
    const secondTarget = first.runs + 1;
    const second = playInnings(B, A, 2, format === "Test" ? null : secondTarget);
    const innings = [first, second];
    let winnerId = null;
    let resultText = "";
    let isTie = false;
    let isDraw = false;
    let target = secondTarget;

    if (format === "Test") {
        const followOn = second.runs - first.runs >= 200 && rand() < 0.5;
        const thirdBatting = followOn ? B : A;
        const thirdBowling = followOn ? A : B;
        const third = playInnings(thirdBatting, thirdBowling, 3, null);
        innings.push(third);

        const fourthBatting = followOn ? A : B;
        const fourthBowling = followOn ? B : A;
        const battingFirstTotal = first.runs + (followOn ? 0 : third.runs);
        const battingSecondTotal = second.runs + (followOn ? third.runs : 0);
        target = fourthBatting.id === A.id
            ? battingSecondTotal - battingFirstTotal + 1
            : battingFirstTotal - battingSecondTotal + 1;
        target = Math.max(1, target);
        const fourth = playInnings(fourthBatting, fourthBowling, 4, target);
        innings.push(fourth);

        if (fourth.runs >= target) {
            winnerId = fourthBatting.id;
            const wicketsRemaining = Math.max(0, fourthBatting.batters.length - 1 - fourth.wickets);
            resultText = `${fourthBatting.name} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? "" : "s"}`;
        } else if (fourth.allOut) {
            const margin = target - fourth.runs - 1;
            if (margin === 0) {
                isTie = true;
                resultText = "Test match tied";
            } else {
                winnerId = fourthBowling.id;
                resultText = `${fourthBowling.name} won by ${margin} run${margin === 1 ? "" : "s"}`;
            }
        } else {
            isDraw = true;
            resultText = "Test match drawn";
        }
    } else if (second.runs >= secondTarget) {
        winnerId = B.id;
        const wicketsRemaining = Math.max(0, B.batters.length - 1 - second.wickets);
        resultText = `${B.name} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? "" : "s"}`;
    } else if (second.runs === first.runs) {
        isTie = true;
        resultText = "Match tied";
    } else {
        winnerId = A.id;
        resultText = `${A.name} won by ${first.runs - second.runs} run${first.runs - second.runs === 1 ? "" : "s"}`;
    }

    const performances = Array.from(perfs.values());

    return {
        deliveries: deliveries.map((d) => ({ ...d, match_id: null })),
        performances,
        innings: innings.map((inn) => ({
            participant_id: inn.participant_id,
            team_name: inn.team_name,
            runs: inn.runs,
            wickets: inn.wickets,
            balls: inn.balls,
            overs: inn.overs,
            allOut: inn.allOut,
        })),
        innings1: { ...first, batting: undefined, bowling: undefined },
        innings2: { ...second, batting: undefined, bowling: undefined },
        innings3: innings[2] ? { ...innings[2], batting: undefined, bowling: undefined } : null,
        innings4: innings[3] ? { ...innings[3], batting: undefined, bowling: undefined } : null,
        inningsCount: innings.length,
        oversLimit,
        winnerId,
        winnerName: winnerId === A.id ? A.name : winnerId === B.id ? B.name : "",
        resultText,
        isTie,
        isDraw,
        target,
    };
}

/** Net run rate uses the full allotted overs when a side is bowled out. */
export function netRunRate(row, oversLimit) {
    const faced = row.all_out ? oversLimit * 6 : Math.max(row.balls_faced, 1);
    const bowled = row.all_out_against ? oversLimit * 6 : Math.max(row.balls_bowled, 1);
    const forRate = (row.runs_for / faced) * 6;
    const againstRate = (row.runs_against / bowled) * 6;
    return Math.round((forRate - againstRate) * 1000) / 1000;
}