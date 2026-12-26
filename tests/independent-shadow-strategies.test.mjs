// Regression coverage for isolated, persistable shadow-trade snapshots.
import test from "node:test";
import assert from "node:assert/strict";
import { updateIndependentShadowStrategies } from "../src/independent-shadow-strategies.js";
const market = { trendM1:"BULLISH", trendM5:"BULLISH", trendM15:"BULLISH", atrM1:2, adxM1:{adx:25} };
const quote = { mid:100, spread:0.1 };
test("independent strategies open their own virtual entries without a confirmed signal", () => {
 const r=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 120000);
 assert.equal(r.summary.SHADOW_STRICT_MTF_V1.trades,1);
 assert.equal(r.summary.SHADOW_CONSERVATIVE_V1.trades,1);
 assert.equal(r.summary.SHADOW_EARLY_MOMENTUM_V1.trades,1);
 assert.equal(r.liveTrading,false);
});
test("candidate rules remain separate and do not enter against a conflicting higher timeframe", () => {
 const r=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:90,market:{...market,trendM15:"BEARISH"},liveQuote:quote}, [], 120000);
 assert.equal(r.summary.SHADOW_STRICT_MTF_V1.trades,0);
 assert.equal(r.summary.SHADOW_CONSERVATIVE_V1.trades,0);
 assert.equal(r.summary.SHADOW_EARLY_MOMENTUM_V1.trades,0);
});
test("virtual trade resolves TP and SL conservatively as a loss", () => {
 const opened=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 120000);
 const state=opened;
 const bar={time:180000,high:105,low:97,open:100,close:102};
 const resolved=updateIndependentShadowStrategies(state,{instrument:"XAUUSD",score:85,market,liveQuote:quote},[bar],240000);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.losses,1);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.expectancyR,-1);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.netR,-1);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.maxDrawdownR,1);
 assert.equal(opened.strategies.SHADOW_STRICT_MTF_V1.trades[0].outcome,"PENDING");
 assert.equal(opened.summary.SHADOW_STRICT_MTF_V1.pending,1);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.performanceByRegime.TREND.trades,1);
});
test("a clean TP records positive R, expectancy and profit factor", () => {
 const opened=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 120000);
 const bar={time:180000,high:105,low:99,open:100,close:104};
 const resolved=updateIndependentShadowStrategies(opened,{instrument:"XAUUSD",score:85,market,liveQuote:quote},[bar],240000);
 const stats=resolved.summary.SHADOW_STRICT_MTF_V1;
 assert.equal(stats.wins,1);
 assert.equal(stats.expectancyR,1.5);
 assert.equal(stats.profitFactor,"INFINITY_NO_LOSSES");
 assert.equal(stats.averageDurationMinutes,1);
});

test("no entries are opened when quote spread is excessive", () => {
 const r=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:90,market,liveQuote:{...quote,spread:1}}, [], 120000);
 assert.equal(r.summary.SHADOW_STRICT_MTF_V1.trades,0);
});

test("a pending Gold trade does not block a separate BTC challenger entry", () => {
 const gold=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 120000);
 const btc=updateIndependentShadowStrategies(gold, {instrument:"BTCUSD",score:85,market:{...market,atrM1:100},liveQuote:{mid:50000,spread:5}}, [], 180000);
 assert.equal(btc.summary.SHADOW_STRICT_MTF_V1.trades,2);
 assert.equal(btc.summary.SHADOW_STRICT_MTF_V1.pending,2);
 assert.equal(btc.strategies.SHADOW_STRICT_MTF_V1.trades[0].instrument,"XAUUSD");
 assert.equal(btc.strategies.SHADOW_STRICT_MTF_V1.trades[1].instrument,"BTCUSD");
});

test("entry diagnostics distinguish strict rejections from an eligible early neutral-M5 setup", () => {
 const r=updateIndependentShadowStrategies({}, {
   instrument:"BTCUSD", score:67,
   market:{trendM1:"BULLISH",trendM5:"NEUTRAL",trendM15:"NEUTRAL",atrM1:26.89,adxM1:{adx:35.09}},
   liveQuote:{mid:49318.55,spread:0.1}
 }, [], 120000);
 const d=r.entryDiagnostics;
 assert.equal(d.SHADOW_STRICT_MTF_V1.eligible,false);
 assert.ok(d.SHADOW_STRICT_MTF_V1.reasons.includes("SCORE_BELOW_MINIMUM"));
 assert.ok(d.SHADOW_STRICT_MTF_V1.reasons.includes("M5_TREND_UNAVAILABLE_OR_NEUTRAL"));
 assert.ok(d.SHADOW_CONSERVATIVE_V1.reasons.includes("SCORE_BELOW_MINIMUM"));
 assert.equal(d.SHADOW_EARLY_MOMENTUM_V1.eligible,true);
 assert.equal(d.SHADOW_EARLY_MOMENTUM_V1.direction,"BUY");
 assert.deepEqual(d.SHADOW_EARLY_MOMENTUM_V1.reasons,[]);
 assert.equal(r.summary.SHADOW_EARLY_MOMENTUM_V1.trades,1);
 assert.equal(r.summary.SHADOW_STRICT_MTF_V1.trades,0);
});
test("entry diagnostics mark a strategy blocked while its prior virtual trade is pending", () => {
 const opened=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 120000);
 const next=updateIndependentShadowStrategies(opened, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 180000);
 assert.equal(next.entryDiagnostics.SHADOW_STRICT_MTF_V1.eligible,false);
 assert.ok(next.entryDiagnostics.SHADOW_STRICT_MTF_V1.reasons.includes("STRATEGY_ALREADY_HAS_PENDING_TRADE"));
});

test("early momentum may enter when M5 and M15 are neutral but do not oppose M1", () => {
 const r=updateIndependentShadowStrategies({}, {
   instrument:"BTCUSD", score:83,
   market:{trendM1:"BULLISH",trendM5:"NEUTRAL",trendM15:"NEUTRAL",atrM1:29.31,adxM1:{adx:48.23}},
   liveQuote:{mid:49318.55,spread:0.1}
 }, [], 120000);
 assert.equal(r.entryDiagnostics.SHADOW_EARLY_MOMENTUM_V1.eligible,true);
 assert.equal(r.entryDiagnostics.SHADOW_EARLY_MOMENTUM_V1.direction,"BUY");
 assert.equal(r.summary.SHADOW_EARLY_MOMENTUM_V1.trades,1);
 assert.equal(r.entryDiagnostics.SHADOW_STRICT_MTF_V1.eligible,false);
 assert.equal(r.entryDiagnostics.SHADOW_CONSERVATIVE_V1.eligible,false);
});
test("early momentum still rejects an opposing M5 or M15 trend", () => {
 const m5=updateIndependentShadowStrategies({}, {
   instrument:"BTCUSD",score:90,
   market:{...market,trendM5:"BEARISH"},
   liveQuote:quote
 },[],120000);
 assert.ok(m5.entryDiagnostics.SHADOW_EARLY_MOMENTUM_V1.reasons.includes("M5_OPPOSES_EARLY_DIRECTION"));
 const m15=updateIndependentShadowStrategies({}, {
   instrument:"BTCUSD",score:90,
   market:{...market,trendM15:"BEARISH"},
   liveQuote:quote
 },[],120000);
 assert.ok(m15.entryDiagnostics.SHADOW_EARLY_MOMENTUM_V1.reasons.includes("M15_OPPOSES_EARLY_DIRECTION"));
});

test("resolving a shadow trade never mutates the previous persisted snapshot", () => {
 const previous=updateIndependentShadowStrategies({}, {instrument:"BTCUSD",score:85,market,liveQuote:quote}, [], 120000);
 const snapshot=JSON.stringify(previous);
 const resolved=updateIndependentShadowStrategies(previous, {instrument:"BTCUSD",score:85,market,liveQuote:quote}, [
   {time:180000,high:105,low:99,open:100,close:104}
 ], 240000);
 assert.equal(JSON.stringify(previous),snapshot);
 assert.equal(previous.strategies.SHADOW_STRICT_MTF_V1.trades[0].outcome,"PENDING");
 assert.equal(resolved.strategies.SHADOW_STRICT_MTF_V1.trades[0].outcome,"WIN");
});

test("performance evidence stays insufficient until 30 resolved TP/SL outcomes", () => {
 const opened=updateIndependentShadowStrategies({}, {instrument:"BTCUSD",score:85,market,liveQuote:quote}, [], 120000);
 const bar={time:180000,high:105,low:99,open:100,close:104};
 const resolved=updateIndependentShadowStrategies(opened,{instrument:"BTCUSD",score:85,market,liveQuote:quote},[bar],240000);
 const stats=resolved.summary.SHADOW_STRICT_MTF_V1;
 assert.equal(stats.evidence.status,"INSUFFICIENT_DATA");
 assert.equal(stats.evidence.resolvedDirectionalTrades,1);
 assert.equal(stats.winRateOnTpSlOnly,100);
 assert.ok(stats.winRateConfidence95.lower < 100);
 assert.ok(stats.winRateConfidence95.upper <= 100);
 assert.equal(stats.evidence.timeoutsExcludedFromR,0);
});

test("timeout is marked to market at the last completed M1 close with an explicit entry-spread proxy",()=>{
 const opened=updateIndependentShadowStrategies({}, {instrument:"XAUUSD",score:85,market,liveQuote:quote}, [], 120000);
 const expiry=opened.strategies.SHADOW_STRICT_MTF_V1.trades[0].expiresAt;
 const resolved=updateIndependentShadowStrategies(opened,{instrument:"XAUUSD",score:0,market,liveQuote:quote},[
  {time:expiry-60000,open:100,high:102.9,low:100.5,close:102.8}
 ],expiry);
 const trade=resolved.strategies.SHADOW_STRICT_MTF_V1.trades[0];
 assert.equal(trade.outcome,"TIMEOUT");
 assert.equal(trade.resolution,"MAX_HOLD_MARK_TO_MARKET_ENTRY_SPREAD_PROXY");
 assert.equal(trade.grossRMultiple,1.4);
 assert.equal(trade.timeoutSpreadCostR,0.05);
 assert.equal(trade.rMultiple,1.35);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.evidence.timeoutsExcludedFromR,0);
});
test("timeout without a completed close remains unpriced and excluded from R",()=>{
 const opened=updateIndependentShadowStrategies({}, {instrument:"BTCUSD",score:85,market,liveQuote:quote}, [], 120000);
 const expiry=opened.strategies.SHADOW_STRICT_MTF_V1.trades[0].expiresAt;
 const resolved=updateIndependentShadowStrategies(opened,{instrument:"BTCUSD",score:0,market,liveQuote:quote},[],expiry);
 const trade=resolved.strategies.SHADOW_STRICT_MTF_V1.trades[0];
 assert.equal(trade.outcome,"TIMEOUT");
 assert.equal(trade.resolution,"MAX_HOLD_UNPRICED");
 assert.equal(trade.rMultiple,null);
 assert.equal(resolved.summary.SHADOW_STRICT_MTF_V1.evidence.timeoutsExcludedFromR,1);
});
