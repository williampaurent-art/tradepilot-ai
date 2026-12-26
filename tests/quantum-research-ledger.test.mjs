import test from "node:test";
import assert from "node:assert/strict";
import { buildQuantumResearchLedger } from "../src/quantum-research-ledger.js";
const day=(hour,extra={})=>({createdAt:Date.parse("2026-12-01T"+hour+":00:00Z"),outcome:"WIN",targetMove:10,stopMove:5,direction:"BUY",score:75,features:{trendM1:"BULLISH",trendM5:"BULLISH",trendM15:"BULLISH"},...extra});
test("builds baseline and strict multi-timeframe shadow challenger",()=>{
 const r=buildQuantumResearchLedger([day("10"),day("11",{outcome:"LOSS"}),day("12",{score:65}),day("13",{features:{trendM1:"BULLISH",trendM5:"BEARISH",trendM15:"BULLISH"}}),day("14",{direction:"SELL"})]);
 assert.equal(r.status,"SHADOW_CHALLENGER_GROSS_PROXY");assert.equal(r.baseline.periods,1);assert.equal(r.baseline.daily[0].grossRProxy,7);
 assert.equal(r.challenger.id,"STRICT_MTF_SCORE70_V1");assert.equal(r.challenger.resolvedTrades,2);assert.equal(r.challenger.daily[0].grossRProxy,1);
 assert.equal(r.pairedGrossR[0].championGrossRProxy,7);assert.equal(r.pairedGrossR[0].challengerGrossRProxy,1);assert.equal(r.gateReady,false);assert.equal(r.promotion,"NONE");assert.equal(r.liveTrading,false);
 assert.ok(r.blockers.some(x=>x.includes("commissions")));
});
test("timeouts and pending samples are visible but excluded",()=>{
 const r=buildQuantumResearchLedger([day("10",{outcome:"TIMEOUT"}),day("11",{outcome:"PENDING"})]);
 assert.equal(r.baseline.resolvedTrades,0);assert.equal(r.baseline.pending,1);assert.equal(r.baseline.timeouts,1);assert.equal(r.status,"COLLECTING_BASELINE");assert.equal(r.challenger.status,"COLLECTING");
});
test("malformed resolved samples are excluded and counted",()=>{
 const r=buildQuantumResearchLedger([day("10",{stopMove:0})]);assert.equal(r.baseline.missingRiskPlan,1);assert.equal(r.baseline.resolvedTrades,0);
});
test("unknown or conflicting trend labels never qualify",()=>{
 const r=buildQuantumResearchLedger([day("10",{features:{trendM1:"UPTREND",trendM5:"BULLISH",trendM15:"BULLISH"}})]);
 assert.equal(r.challenger.resolvedTrades,0);assert.equal(r.challenger.qualifiedResolvedTrades,0);assert.equal(r.gateReady,false);
});
