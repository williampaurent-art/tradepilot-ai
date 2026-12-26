import test from "node:test";
import assert from "node:assert/strict";
import { buildQuantumResearchLedger, buildIndependentShadowJournalLedger } from "../src/quantum-research-ledger.js";
const sample=(hour,extra={})=>({createdAt:Date.parse("2026-12-01T"+hour+":00:00Z"),outcome:"WIN",targetMove:10,stopMove:5,direction:"BUY",score:75,instrument:"XAUUSD",features:{trendM1:"BULLISH",trendM5:"BULLISH",trendM15:"BULLISH",adxM1:25},...extra});
test("baseline and strict challenger are tracked",()=>{const r=buildQuantumResearchLedger([sample("10"),sample("11",{outcome:"LOSS"})]);assert.equal(r.baseline.resolvedTrades,2);assert.equal(r.challenger.resolvedTrades,2);assert.equal(r.challenger.id,"STRICT_MTF_SCORE70_V1");assert.equal(r.promotion,"NONE");assert.equal(r.gateReady,false);});
test("conservative, early and instrument cohorts are separate",()=>{const r=buildQuantumResearchLedger([sample("10"),sample("11",{score:85}),sample("12",{score:85,features:{trendM1:"BULLISH",trendM5:"BULLISH",trendM15:"BULLISH",adxM1:15}}),sample("13",{instrument:"BTCUSD"}),sample("14",{instrument:undefined})]);assert.equal(r.variants.CONSERVATIVE_SCORE80_ADX20_V1.resolvedTrades,1);assert.equal(r.variants.EARLY_MOMENTUM_M1_M5_V1.resolvedTrades,5);assert.equal(r.variants.XAUUSD_STRICT_MTF_V1.resolvedTrades,3);assert.equal(r.variants.BTCUSD_STRICT_MTF_V1.resolvedTrades,1);});
test("pending and timeouts are excluded",()=>{const r=buildQuantumResearchLedger([sample("10",{outcome:"TIMEOUT"}),sample("11",{outcome:"PENDING"})]);assert.equal(r.baseline.resolvedTrades,0);assert.equal(r.baseline.pending,1);assert.equal(r.baseline.timeouts,1);});
test("bad risk plans are excluded",()=>{const r=buildQuantumResearchLedger([sample("10",{stopMove:0})]);assert.equal(r.baseline.resolvedTrades,0);});
test("unknown trends do not qualify",()=>{const r=buildQuantumResearchLedger([sample("10",{features:{trendM1:"UPTREND",trendM5:"BULLISH",trendM15:"BULLISH"}})]);assert.equal(r.challenger.resolvedTrades,0);});
test("independent shadow journal is instrument-isolated and exposes gross-only blocker",()=>{
 const state={strategies:{S1:{trades:[
  {instrument:"XAUUSD",outcome:"WIN",rMultiple:1.5,resolvedAt:Date.parse("2026-12-01T10:01:00Z"),spreadAtEntry:0.1},
  {instrument:"XAUUSD",outcome:"LOSS",rMultiple:-1,resolvedAt:Date.parse("2026-12-01T11:01:00Z"),spreadAtEntry:0.1},
  {instrument:"BTCUSD",outcome:"WIN",rMultiple:2,resolvedAt:Date.parse("2026-12-02T10:01:00Z")},
  {instrument:"XAUUSD",outcome:"TIMEOUT",rMultiple:0.25,resolvedAt:Date.parse("2026-12-02T10:01:00Z")},
  {instrument:"XAUUSD",outcome:"TIMEOUT",rMultiple:null,resolvedAt:Date.parse("2026-12-03T10:01:00Z")},
  {instrument:"XAUUSD",outcome:"PENDING"}
 ]}}};
 const gold=buildIndependentShadowJournalLedger(state,"XAUUSD");
 assert.equal(gold.strategies.S1.trades,5);
 assert.equal(gold.strategies.S1.resolvedDirectionalTrades,2);
 assert.equal(gold.strategies.S1.timeouts,2);
 assert.equal(gold.strategies.S1.pending,1);
 assert.equal(gold.strategies.S1.daily.length,2);
 assert.equal(gold.strategies.S1.daily[0].simulatedR,0.5);
 assert.equal(gold.gateReady,false);
 assert.equal(gold.costs.commissionR,"NOT_CAPTURED");
 assert.equal(gold.accounting.metric,"simulatedR");
 assert.ok(gold.timeoutTreatment.includes("spread d'entrée"));
 const btc=buildIndependentShadowJournalLedger(state,"BTCUSD");
 assert.equal(btc.strategies.S1.trades,1);
 assert.equal(btc.strategies.S1.daily[0].simulatedR,2);
});
test("missing R values cannot silently enter the independent daily ledger",()=>{
 const r=buildIndependentShadowJournalLedger({strategies:{S:{trades:[
  {instrument:"BTCUSD",outcome:"WIN",resolvedAt:Date.parse("2026-12-01T10:00:00Z")}
 ]}}},"BTCUSD");
 assert.equal(r.strategies.S.trades,1);
 assert.equal(r.strategies.S.missingR,1);
 assert.equal(r.strategies.S.daily.length,0);
});
