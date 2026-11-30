import test from "node:test";
import assert from "node:assert/strict";
import { buildOracleIntelligence } from "../src/oracle-intelligence.js";

const base = Date.UTC(2026, 10, 29, 13, 0, 0);
function candle(time, close, wick="none") {
  return { time, open: close - .2, high: close + (wick === "upper" ? 1 : .4),
    low: close - (wick === "lower" ? 1 : .4), close };
}
function frame(timeframe, interval, trend="BAISSIER", reversal={}) {
  return { timeframe, ok:true, analysis:{
    dataQuality:{ok:true}, trend:{direction:trend}, structure:{}, liquidity:{},
    reversalSignals:reversal,
    candles:Array.from({length:30},(_,i)=>candle(base-interval*29+i*interval, 100+i*.01))
  }};
}
test("gives exact previous, current and next M5 candle windows",()=>{
  const results=[frame("M5",300000),frame("M1",60000),frame("M15",900000)];
  const now=Date.UTC(2026,10,29,13,9,27);
  const result=buildOracleIntelligence({results,quote:{quoteAgeSeconds:1},marketOpen:true,now});
  assert.equal(result.nextM5.lastClosed.openTime, "2026-11-29T13:00:00.000Z");
  assert.equal(result.nextM5.lastClosed.closeTime, "2026-11-29T13:05:00.000Z");
  assert.equal(result.nextM5.current.openTime, "2026-11-29T13:05:00.000Z");
  assert.equal(result.nextM5.current.closeTime, "2026-11-29T13:10:00.000Z");
  assert.equal(result.nextM5.target.openTime, "2026-11-29T13:10:00.000Z");
  assert.equal(result.nextM5.target.closeTime, "2026-11-29T13:15:00.000Z");
  assert.equal(result.nextM5.status, "HORODATAGE_COHERENT");
  assert.equal(result.liveTrading,false);
});
test("uses provider candle alignment instead of assuming UTC interval boundaries",()=>{
  const results=[frame("M5",300000),frame("M1",60000),frame("M15",900000)];
  const m5=results.find(x=>x.timeframe==="M5").analysis.candles.at(-1);
  m5.time=Date.UTC(2026,10,29,13,2,0);
  const now=Date.UTC(2026,10,29,13,9,27);
  const result=buildOracleIntelligence({results,quote:{quoteAgeSeconds:1},marketOpen:true,now});
  assert.equal(result.nextM5.current.openTime,"2026-11-29T13:07:00.000Z");
  assert.equal(result.nextM5.target.openTime,"2026-11-29T13:12:00.000Z");
  assert.equal(result.nextM5.forecastTargetMatchesClock,null);
});
test("does not claim reversal confluence from one isolated signal",()=>{
  const results=[frame("M1",60000,"BAISSIER",{direction:"HAUSSIER",stage:"RETOURNEMENT_PRECOCE"})];
  const result=buildOracleIntelligence({results,quote:{quoteAgeSeconds:1},marketOpen:true,now:base+60000});
  assert.equal(result.reversalRadar.status,"SIGNES_ISOLES");
  assert.equal(result.reversalRadar.direction,"NEUTRE");
});
test("same-timeframe reversal and structure do not count as independent confirmation",()=>{
  const m1=frame("M1",60000,"BAISSIER",{direction:"HAUSSIER",stage:"RETOURNEMENT_CONFIRME"});
  m1.analysis.structure.choch="CHOCH_HAUSSIER";
  const result=buildOracleIntelligence({results:[m1],quote:{quoteAgeSeconds:2},marketOpen:true,now:base+60000});
  assert.equal(result.reversalRadar.status,"SIGNES_ISOLES");
  assert.equal(result.reversalRadar.direction,"NEUTRE");
  assert.equal(result.reversalRadar.independentSources,1);
});

test("reversal radar requires fresh quote and distinct timeframe confirmation",()=>{
  const m1=frame("M1",60000,"BAISSIER",{direction:"HAUSSIER",stage:"RETOURNEMENT_CONFIRME"});
  m1.analysis.structure.choch="CHOCH_HAUSSIER";
  const m5=frame("M5",300000);
  m5.analysis.structure.choch="CHOCH_HAUSSIER";
  const result=buildOracleIntelligence({results:[m1,m5],quote:{quoteAgeSeconds:2},marketOpen:true,now:base+60000});
  assert.equal(result.reversalRadar.status,"CONFLUENCE_A_SURVEILLER");
  assert.equal(result.reversalRadar.direction,"HAUSSIER");
  assert.equal(result.reversalRadar.independentSources,2);
  const stale=buildOracleIntelligence({results:[m1,m5],quote:{quoteAgeSeconds:90},marketOpen:true,now:base+60000});
  assert.equal(stale.reversalRadar.status,"OBSERVATION_SEULEMENT");
});
test("exposes timeframe clocks without inventing missing candles",()=>{
  const result=buildOracleIntelligence({results:[],marketOpen:false,now:base});
  assert.equal(result.temporalTimeline.H1.available,false);
  assert.equal(result.temporalTimeline.H1.lastClosed,null);
  assert.equal(result.nextM5.status,"HORLOGE_NON_VALIDEE");
  assert.equal(result.liveTrading,false);
});

test("caps correlated reversal evidence from one timeframe",()=>{
  const m1=frame("M1",60000,"BAISSIER",{direction:"HAUSSIER",stage:"RETOURNEMENT_CONFIRME"});
  m1.analysis.structure.choch="CHOCH_HAUSSIER";
  m1.analysis.structure.bullishDivergence=true;
  m1.analysis.liquidity.sweep="SELL_SIDE_LOW";
  const result=buildOracleIntelligence({results:[m1],quote:{quoteAgeSeconds:2},marketOpen:true,now:base+60000});
  assert.equal(result.reversalRadar.independentSources,1);
  assert.equal(result.reversalRadar.evidenceScore,25);
  assert.equal(result.reversalRadar.status,"SIGNES_ISOLES");
  assert.equal(result.reversalRadar.direction,"NEUTRE");
});
