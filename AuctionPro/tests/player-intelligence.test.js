import test from "node:test";
import assert from "node:assert/strict";
import { playerIntelligence, purseForecast, alternativesFor, scarcityReport, squadIntelligence } from "../src/lib/player-intelligence.js";

const sample = [
 {player_key:"a",runs:900,batting_average:45,strike_rate:155,highest:110,"30s":5,"50s":8,"4s":90,"6s":70,ducks:1,"Not outs":5,wickets:2,economy:9,"Bowling SR":55,"Bowling Avg":50,"Captaincy Matches":20,"Captaincy Win %":60,base_price:100},
 {player_key:"b",runs:300,batting_average:22,strike_rate:110,highest:55,"30s":2,"50s":1,"4s":25,"6s":5,ducks:8,wickets:45,economy:6.2,"Bowling SR":18,"Bowling Avg":18,"3 Wickets":9,"5 Wickets":2,base_price:40},
 {player_key:"c",runs:500,batting_average:35,strike_rate:130,highest:80,"30s":4,"50s":3,"4s":45,"6s":20,ducks:2,wickets:20,economy:7,"Bowling SR":24,"Bowling Avg":24,base_price:60}
];
test("player intelligence derives statistical profiles without role fields",()=>{
 const rows=playerIntelligence(sample);
 assert.equal(rows.length,3);
 assert.ok(rows[0].intelligence.batting>rows[1].intelligence.batting);
 assert.ok(rows[1].intelligence.bowling>rows[0].intelligence.bowling);
 assert.ok(rows[0].intelligence.profile.includes("Power-Hitting Profile"));
 assert.ok(rows.every(p=>!Object.hasOwn(p,"role_used")));
});
test("purse forecast reserves minimum price for remaining slots",()=>{
 const f=purseForecast({startingPurse:1000,spent:400,squadSize:5,purchased:2,minPlayerPrice:20});
 assert.equal(f.remaining,600); assert.equal(f.slots,3); assert.equal(f.reserve,60);
 assert.equal(f.strategic,540); assert.equal(f.maxNext,560);
});
test("alternatives are ranked by statistical similarity",()=>{
 const result=alternativesFor(sample[0],[sample[1],sample[2]]);
 assert.equal(result.length,2);
 assert.ok(result[0].similarity>=result[1].similarity);
});
test("scarcity uses remaining players and team demand",()=>{
 const result=scarcityReport(sample,[{strengths:{batting:20,bowling:80,impact:80,power:20}}]);
 assert.ok(result.length>=5);
 assert.ok(result.every(x=>x.available>=0 && x.teamsRequiring>=0));
});
test("squad intelligence returns seven dimensions",()=>{
 const result=squadIntelligence(sample);
 for(const key of ["batting","bowling","consistency","power","impact","economy","leadership"]) assert.ok(Number.isFinite(result[key]));
});
