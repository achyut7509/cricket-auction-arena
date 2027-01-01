// Statistical player intelligence. Deliberately does not use or infer a declared playing role.
import { canonicalPlayerAttribute, inferImportedValue, normalizePlayerAttributes, normalizeAttributeName } from "./player-attributes.js";
const clamp = (n, lo=0, hi=100) => Math.max(lo, Math.min(hi, n));
const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const first = (p, keys) => { for (const k of keys) { const v=n(p?.[k]); if(v!==null) return v; } return null; };
const positive = (v) => v == null ? null : Math.max(0,v);
function percentileScores(records, get, inverse=false) {
  const sorted=records.map((record,index)=>({index,value:get(record)}))
    .filter(({value})=>Number.isFinite(value))
    .sort((a,b)=>a.value-b.value);
  const scores=Array(records.length).fill(null);
  if(sorted.length<2)return scores;
  for(let start=0;start<sorted.length;){
    let end=start+1;
    while(end<sorted.length&&sorted[end].value===sorted[start].value)end++;
    const rank=inverse?sorted.length-end+(end-start)/2:start+(end-start)/2;
    const score=100*rank/sorted.length;
    for(let i=start;i<end;i++)scores[sorted[i].index]=score;
    start=end;
  }
  return scores;
}
function weighted(parts) {
  const valid=parts.filter(([v,w])=>v!==null && Number.isFinite(v));
  const weight=valid.reduce((s,[,w])=>s+w,0);
  return weight ? valid.reduce((s,[v,w])=>s+v*w,0)/weight : null;
}
export function playerIntelligence(records=[]) {
  const sourceRows=records.map(normalizePlayerAttributes);
  const dynamicKeys=[...new Map(sourceRows.flatMap((p)=>Object.keys(p.custom_attributes||{}))
    .map((name)=>[normalizeAttributeName(name),name])).values()]
    .filter((name)=>{
      const normalized=normalizeAttributeName(name);
      return !canonicalPlayerAttribute(name)
        && /(run|wicket|average|avg|strike|econom|dismiss|catch|stump|form|performance|points|score|rating|impact|pace|speed|attack|defen|rank|overs|match|innings|dot|maid|boundary|hundred|fifty|thirty|consisten|trend)/.test(normalized);
    });
  const rows=sourceRows.map((p,i)=>({
    ...p,
    _key:String(p.player_key ?? p.id ?? p.full_name ?? p.player_name ?? i),
    _runs:first(p,["runs","total_runs","Runs"]),
    _avg:first(p,["batting_average","batting_avg","Batting Avg"]),
    _sr:first(p,["strike_rate","batting_sr","batting_strike_rate","Batting SR"]),
    _highest:first(p,["highest_score","highest","Highest"]),
    _30:first(p,["thirties","scores_30s","30s"]),
    _50:first(p,["fifties","scores_50s","50s"]),
    _4:first(p,["fours","4s","4s"]),
    _6:first(p,["sixes","6s","6s"]),
    _ducks:first(p,["ducks","Ducks"]),
    _notouts:first(p,["not_outs","notouts","not outs","Not outs"]),
    _wk:first(p,["wickets","Wickets"]),
    _best:first(p,["best_bowling","best"]),
    _3:first(p,["three_wicket_hauls","wickets_3","3_wickets","3 Wickets"]),
    _5:first(p,["five_wicket_hauls","wickets_5","5_wickets","5 Wickets"]),
    _eco:first(p,["economy_rate","economy","Economy"]),
    _bsr:first(p,["bowling_strike_rate","bowling_sr","Bowling SR"]),
    _bavg:first(p,["bowling_average","bowling_avg","Bowling Avg"]),
    _cm:first(p,["captaincy_matches","Captaincy Matches"]),
    _cwp:first(p,["captaincy_win_percentage","captaincy_win_pct","Captaincy Win %"]),
    _matches:first(p,["matches","Matches Played"]),
    _recent:first(p,["recent_form_score","recent_performance_score","last_5_matches_score"]),
    _customStats:Object.fromEntries(dynamicKeys.map((key)=>{
      const original=Object.keys(p.custom_attributes||{}).find((name)=>normalizeAttributeName(name)===normalizeAttributeName(key));
      const value=inferImportedValue(p.custom_attributes?.[original]);
      return [key,typeof value==="number"?value:null];
    })),
  }));
  const specs=[
    ["runs",r=>r._runs,false],["avg",r=>r._avg,false],["sr",r=>r._sr,false],["highest",r=>r._highest,false],
    ["30",r=>r._30,false],["50",r=>r._50,false],["4",r=>r._4,false],["6",r=>r._6,false],
    ["notouts",r=>r._notouts,false],["ducks",r=>r._ducks,true],["wk",r=>r._wk,false],
    ["best",r=>r._best,false],["3",r=>r._3,false],["5",r=>r._5,false],["eco",r=>r._eco,true],
    ["bsr",r=>r._bsr,true],["bavg",r=>r._bavg,true],    ["cm",r=>r._cm,false],["cwp",r=>r._cwp,false],["recent",r=>r._recent,false]
  ];
  const dynamicDirections=new Map(dynamicKeys.map((key)=>[key,/econom|bowling avg|dismissals conceded/i.test(key)]));
  const rankedSpecs=specs.map(([key,get,inverse])=>[key,percentileScores(rows,get,inverse)]);
  const rankedCustom=dynamicKeys.map((key)=>percentileScores(rows,(row)=>row._customStats[key],dynamicDirections.get(key)));
  const rankedExperience=percentileScores(rows,(row)=>row._matches);
  return rows.map((r,index)=>{
    const q=Object.fromEntries(rankedSpecs.map(([key,scores])=>[key,scores[index]]));
    const customValues=rankedCustom.map((scores)=>scores[index]);
    const customMetricCount=customValues.filter((value)=>value!==null).length;
    const customScore=weighted(customValues.map((value)=>[value,1]));
    const batting=weighted([[q.runs,.20],[q.avg,.20],[q.sr,.15],[q["50"],.10],[q["30"],.05],[q.highest,.05],[q["4"],.05],[q["6"],.10],[q.notouts,.05],[q.ducks,.05]]);
    const bowling=weighted([[q.wk,.25],[q.bavg,.15],[q.eco,.15],[q.bsr,.15],[q["3"],.10],[q["5"],.15],[q.best,.05]]);
    const consistency=weighted([[q.avg,.32],[q["30"],.14],[q["50"],.18],[q.ducks,.18],[q.notouts,.08],[q.recent,.10]]);
    const power=weighted([[q.sr,.35],[q["6"],.25],[q["4"],.15],[q.highest,.10],[q.runs,.15]]);
    const impact=weighted([[q.wk,.35],[q["3"],.20],[q["5"],.20],[q.bsr,.15],[q.best,.10]]);
    const economy=weighted([[q.eco,.50],[q.bavg,.25],[q.bsr,.25]]);
    const leadership=weighted([[q.cwp,.55],[q.cm,.45]]);
    const recentForm=q.recent;
    const experience=rankedExperience[index];
    const dims={batting,bowling,consistency,power,impact,economy,leadership,experience,recentForm,customStatistics:customScore};
    const evidence=Object.values(dims).filter(v=>v!==null).length;
    const coreOverall=weighted([[batting,.25],[bowling,.25],[consistency,.12],[power,.12],[impact,.12],[economy,.09],[leadership,.05],[experience,.08]]);
    const overall=customScore===null?coreOverall:weighted([[coreOverall,.8],[customScore,.2]]);
    const strengths=[];
    if(batting!==null && batting>=70) strengths.push("Batting-Dominant");
    if(bowling!==null && bowling>=70) strengths.push("Bowling-Dominant");
    if(batting!==null && bowling!==null && batting>=60 && bowling>=60) strengths.push("Dual-Strength Contributor");
    if(power!==null && power>=70) strengths.push("Power-Hitting Profile");
    if(consistency!==null && consistency>=70) strengths.push("Consistent Run Scorer");
    if(impact!==null && impact>=70) strengths.push("Wicket-Taking Profile");
    return {...r,intelligence:{...dims,overall:overall===null?null:Math.round(overall),evidence,customMetrics:customMetricCount,profile:evidence<3?"Insufficient Statistical Evidence":strengths.length?strengths:["Developing / Mixed Statistical Profile"]}};
  });
}
export function squadIntelligence(players=[]) {
  const rows=playerIntelligence(players), keys=["batting","bowling","consistency","power","impact","economy","leadership"];
  return Object.fromEntries(keys.map(k=>[k,rows.length?Math.round(rows.reduce((s,p)=>s+(p.intelligence[k]??0),0)/rows.length):0]));
}
export function scarcityReport(available=[], teams=[]) {
  const rows=playerIntelligence(available);
  const defs=[["High batting average",p=>p._avg!==null && p.intelligence.batting>=65],["High strike rate / power",p=>p.intelligence.power>=70],["Consistent run scorers",p=>p.intelligence.consistency>=70],["High wicket-taking",p=>p.intelligence.impact>=65],["Economical bowling",p=>p.intelligence.economy>=70],["Dual-strength contributors",p=>p.intelligence.batting>=60 && p.intelligence.bowling>=60]];
  return defs.map(([profile,test])=>{const candidates=rows.filter(test).sort((a,b)=>(b.intelligence.overall??0)-(a.intelligence.overall??0));const demand=teams.filter(t=>profile.includes("bowling")?t.strengths?.bowling<55:profile.includes("wicket")?t.strengths?.impact<55:profile.includes("power")?t.strengths?.power<55:profile.includes("Dual")?(t.strengths?.batting<55||t.strengths?.bowling<55):t.strengths?.batting<55).length;const ratio=demand?candidates.length/demand:Infinity;return {profile,available:candidates.length,teamsRequiring:demand,competingTeams:demand,level:ratio<.5?"Critical":ratio<1?"High":ratio<2?"Moderate":"Low",candidates:candidates.slice(0,3)};});
}
export function alternativesFor(target, available, limit=3) {
  if(!target) return [];
  const rows=playerIntelligence([target,...available]);
  const t=rows[0].intelligence, dims=["batting","bowling","consistency","power","impact","economy","leadership"];
  return rows.slice(1).map(p=>{const vals=dims.filter(k=>t[k]!==null&&p.intelligence[k]!==null);const similarity=vals.length?100-vals.reduce((s,k)=>s+Math.abs(t[k]-p.intelligence[k]),0)/vals.length:0;return {...p,similarity:Math.round(similarity),priceDifference:n(p.base_price)-n(target.base_price)};}).sort((a,b)=>b.similarity-a.similarity).slice(0,limit);
}
export function purseForecast({startingPurse=0,spent=0,squadSize=0,purchased=0,minPlayerPrice=0}) {
  const remaining=Math.max(0,Number(startingPurse)-Number(spent)),slots=Math.max(0,Number(squadSize)-Number(purchased));
  const reserve=slots*Number(minPlayerPrice),strategic=Math.max(0,remaining-reserve);
  const maxNext=slots?Math.max(0,remaining-Math.max(0,slots-1)*Number(minPlayerPrice)):0;
  const ratio=reserve?remaining/reserve:Infinity;
  return {remaining,slots,reserve,strategic,averageAffordable:slots?remaining/slots:0,maxNext,budgetUtilization:Number(startingPurse)>0?100*Number(spent)/Number(startingPurse):0,health:remaining<reserve?"Critical":ratio<1.5?"High Risk":ratio<2.5?"Moderate Risk":"Healthy"};
}
