import test from "node:test";
import assert from "node:assert/strict";
import { buildDailyMarketVision } from "../src/daily-market-vision.js";

const candleSeries = (count, start, step) => Array.from({length:count},(_,i)=>({
  time: 1_800_000_000_000+i*300_000,
  open:start+i*step, high:start+i*step+1, low:start+i*step-0.4,
  close:start+i*step+0.7
}));
const frame = (timeframe, direction) => ({
  timeframe, ok:true, analysis:{
    dataQuality:{ok:true}, trend:{direction},
    indicators:{rsi14: direction==="HAUSSIER"?62:38},
    volatility:{status:"NORMAL"},
    candles:candleSeries(timeframe==="H1"?40:timeframe==="H4"?20:60,2000,direction==="HAUSSIER"?0.2:-0.2)
  }
});

test("daily vision creates a revisable bullish intraday scenario with fresh data",()=>{
  const results=["M5","M15","H1","H4","D1"].map(tf=>frame(tf,"HAUSSIER"));
  const vision=buildDailyMarketVision({results,quote:{mid:2010,quoteAgeSeconds:2},marketOpen:true,calendar:{riskLevel:"FAIBLE",stale:false},now:1800000000000});
  assert.equal(vision.status,"SCENARIO_PROVISOIRE");
  assert.equal(vision.bias,"HAUSSIER");
  assert.equal(vision.horizon,"NEXT_24H_REVISABLE");
  assert.equal(vision.horizonMinutes,1440);
  assert.equal(vision.path.length,3);
  assert.match(vision.note,/pas des probabilités calibrées/i);
});

test("neutral available timeframes reduce the directional agreement index",()=>{
  const results=[
    frame("M5","NEUTRE"),
    frame("M15","NEUTRE"),
    frame("H1","HAUSSIER"),
    frame("H4","NEUTRE"),
    frame("D1","NEUTRE")
  ];
  const vision=buildDailyMarketVision({
    results,quote:{mid:2010,quoteAgeSeconds:2},marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},now:1800000000000
  });
  assert.equal(vision.status,"SCENARIO_PROVISOIRE");
  // H1 contributes weight 3 of 9 available timeframe weight units.
  assert.equal(vision.confidenceIndex,33);
});

test("daily vision fails closed when H1 context or fresh live quote is missing",()=>{
  const results=["M5","M15"].map(tf=>frame(tf,"BAISSIER"));
  const vision=buildDailyMarketVision({results,quote:null,marketOpen:null});
  assert.equal(vision.status,"OBSERVATION_SEULEMENT");
  assert.equal(vision.bias,"NEUTRE");
  assert.deepEqual(vision.path,[]);
  assert.ok(vision.blockers.includes("Historique H1 fiable indisponible"));
  assert.ok(vision.blockers.includes("Cotation live absente ou périmée"));
});

test("daily vision treats stale event context as unknown rather than inventing event risk",()=>{
  const results=["M5","M15","H1"].map(tf=>frame(tf,"NEUTRE"));
  const vision=buildDailyMarketVision({results,quote:{mid:2000,quoteAgeSeconds:3},marketOpen:true,calendar:{riskLevel:"FENETRE_ANNONCE",stale:true}});
  assert.equal(vision.blockers.includes("Fenêtre d'annonce économique active"),false);
});

test("daily vision distinguishes a confirmed structural reversal from the existing trend bias",()=>{
  const results=["M5","M15","H1","H4","D1"].map(tf=>frame(tf,"BAISSIER"));
  const liquidityMap={reversalHunter:{
    direction:"HAUSSIER",stage:"CHOCH_BOS_CONFIRME",score:82,
    structureConfirmations:["M5","M15"]
  }};
  const vision=buildDailyMarketVision({
    results,quote:{mid:2010,quoteAgeSeconds:2},marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},liquidityMap,now:1800000000000
  });
  assert.equal(vision.bias,"BAISSIER");
  assert.equal(vision.phase,"RETOURNEMENT_STRUCTUREL_CONFIRME");
  assert.equal(vision.regimeTransition.status,"CONFIRME");
  assert.equal(vision.regimeTransition.direction,"HAUSSIER");
  assert.equal(vision.regimeTransition.confirmed,true);
  assert.equal(vision.regimeTransition.conflictsWithCurrentBias,true);
  assert.deepEqual(vision.regimeTransition.confirmationTimeframes,["M5","M15"]);
});

test("daily vision labels a liquidity reclaim without BOS/CHOCH as early and unconfirmed",()=>{
  const results=["M5","M15","H1","H4","D1"].map(tf=>frame(tf,"HAUSSIER"));
  const liquidityMap={reversalHunter:{
    direction:"BAISSIER",stage:"REINTEGRATION_AVEC_DISPLACEMENT",score:67,
    structureConfirmations:[]
  }};
  const vision=buildDailyMarketVision({
    results,quote:{mid:2010,quoteAgeSeconds:2},marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},liquidityMap,now:1800000000000
  });
  assert.equal(vision.bias,"HAUSSIER");
  assert.equal(vision.phase,"RETOURNEMENT_PRECOCE_A_CONFIRMER");
  assert.equal(vision.regimeTransition.status,"PRECOCE_A_CONFIRMER");
  assert.equal(vision.regimeTransition.confirmed,false);
  assert.equal(vision.regimeTransition.conflictsWithCurrentBias,false);
});

test("daily vision does not infer a reversal from missing liquidity evidence",()=>{
  const results=["M5","M15","H1","H4","D1"].map(tf=>frame(tf,"HAUSSIER"));
  const vision=buildDailyMarketVision({
    results,quote:{mid:2010,quoteAgeSeconds:2},marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},liquidityMap:{},now:1800000000000
  });
  assert.equal(vision.regimeTransition.status,"AUCUN_RETOURNEMENT_CONVERGENT");
  assert.equal(vision.regimeTransition.direction,"NEUTRE");
  assert.equal(vision.regimeTransition.confirmed,false);
});
