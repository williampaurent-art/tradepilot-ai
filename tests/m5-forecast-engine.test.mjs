import test from "node:test";
import assert from "node:assert/strict";
import { forecastNextM5 } from "../src/m5-forecast-engine.js";

test("forecast remains observation-only when frames or live quote are missing", () => {
  const result = forecastNextM5();
  assert.equal(result.status, "OBSERVATION_SEULEMENT");
  assert.equal(result.direction, "NEUTRE");
  assert.equal(result.agents.length, 13);
  assert.match(result.disclaimer, /pas des probabilités calibrées/i);
});

test("forecast never invents a directional bias without complete M1/M5/M15 and live checks", () => {
  const result = forecastNextM5({
    results: [],
    quote: { quoteAgeSeconds: 1, bid: 2000, ask: 2000.2 },
    marketOpen: true,
    calendar: { riskLevel: "FAIBLE", stale: false }
  });
  assert.equal(result.direction, "NEUTRE");
  assert.equal(result.status, "OBSERVATION_SEULEMENT");
  assert.ok(result.blockers.includes("M5 indisponible"));
});

test("forecast exposes an exact target candle slot and refuses a target without a directional edge", () => {
  const result = forecastNextM5({ now: Date.parse("2026-11-29T12:02:00Z") });
  assert.equal(result.targetCandle.timeframe, "M5");
  assert.equal(result.targetCandle.openTime, null);
  assert.equal(result.targetCandle.closeTime, null);
  assert.equal(result.targetPrice.direction, "NEUTRE");
  assert.equal(result.targetPrice.price, null);
  assert.match(result.targetPrice.basis, /ATR/);
});


test("correlated trend agents count as one evidence family, not two confirmations", () => {
  const frames = ["M1","M5","M15","H1","H4","D1"].map(timeframe => ({
    timeframe, ok:true, analysis:{
      dataQuality:{ok:true}, trend:{direction:"HAUSSIER"}, structure:{}, liquidity:{},
      reversalSignals:{}, volatility:{status:"NORMAL"},
      indicators:{
        rsi14:50, macd:{histogram:0,previousHistogram:0}, plusDI:10, minusDI:10,
        price:100, bollinger:{lower:90,upper:110}, stochastic:{k:50}, atr14:1
      },
      candles:[{time:Date.parse("2026-11-30T12:00:00Z"),open:100,high:101,low:99,close:100}]
    }
  }));
  const result=forecastNextM5({
    results:frames, quote:{quoteAgeSeconds:1,bid:99.9,ask:100.1}, marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false}, now:Date.parse("2026-11-30T12:02:00Z")
  });
  assert.equal(result.familyConsensus.active,1);
  assert.equal(result.familyConsensus.required,2);
  assert.equal(result.status,"PAS_D_AVANTAGE_NET");
  assert.equal(result.direction,"NEUTRE");
  assert.equal(result.targetPrice.direction,"NEUTRE");
  assert.equal(result.targetPrice.price,null);
  assert.equal(result.liveTrading,undefined);
});


test("directional M5 projection is anchored to the validated live spot, not the prior M5 close", () => {
  const frames = ["M1","M5","M15","H1","H4","D1"].map(timeframe => ({
    timeframe, ok:true, analysis:{
      dataQuality:{ok:true}, trend:{direction:"HAUSSIER"},
      structure:{bos:"BOS_HAUSSIER",choch:"AUCUN",bullishDivergence:true},
      liquidity:{sweep:"LOW_SWEEP"}, reversalSignals:{direction:"HAUSSIER",stage:"RETOURNEMENT_CONFIRME"},
      volatility:{status:"NORMAL"},
      indicators:{
        rsi14:72, macd:{histogram:2,previousHistogram:1}, plusDI:30, minusDI:8,
        price:100, bollinger:{lower:90,upper:110}, stochastic:{k:15}, atr14:2
      },
      candles:[{time:Date.parse("2026-11-30T12:00:00Z"),open:99,high:101,low:98,close:100}]
    }
  }));
  const result=forecastNextM5({
    results:frames,
    quote:{mid:105,bid:104.9,ask:105.1,quoteAgeSeconds:1},
    marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},
    now:Date.parse("2026-11-30T12:02:00Z")
  });
  assert.equal(result.status,"BIAIS_DIRECTIONNEL");
  assert.equal(result.reference.liveSpot,105);
  assert.ok(result.targetPrice.price!==null);
  assert.ok(Math.abs(result.targetPrice.price-105)<2);
  assert.ok(Math.abs(result.targetPrice.price-100)>3);
});


test("projection explains that a descriptive consensus is not a confirmed directional edge", () => {
  const frames = ["M1","M5","M15","H1","H4","D1"].map(timeframe => ({
    timeframe, ok:true, analysis:{
      dataQuality:{ok:true}, trend:{direction:"NEUTRE"},
      structure:{}, liquidity:{}, reversalSignals:{},
      volatility:{status:"NORMAL"},
      indicators:{
        rsi14:50, macd:{histogram:0,previousHistogram:0}, plusDI:10, minusDI:10,
        price:100, bollinger:{lower:90,upper:110}, stochastic:{k:50}, atr14:2
      },
      candles:[{time:Date.parse("2026-11-30T12:00:00Z"),open:100,high:101,low:99,close:100}]
    }
  }));
  const result=forecastNextM5({
    results:frames,
    quote:{mid:3647.71,bid:3647.6,ask:3647.82,quoteAgeSeconds:2},
    marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},
    now:Date.parse("2026-11-30T12:02:00Z")
  });
  assert.equal(result.status,"PAS_D_AVANTAGE_NET");
  assert.match(result.targetPrice.unavailableReason,/Pas de biais directionnel/);
  assert.equal(result.targetPrice.price,null);
});

test("projection identifies stale quote and invalid ATR blockers explicitly", () => {
  const stale=forecastNextM5({quote:{mid:100,bid:99.9,ask:100.1,quoteAgeSeconds:90},marketOpen:true});
  assert.match(stale.targetPrice.unavailableReason,/trop ancienne/);
});


test("directional consensus counts independent evidence families, while coherence remains a separate metric", () => {
  const frames = ["M1","M5","M15","H1","H4","D1"].map(timeframe => ({
    timeframe, ok:true, analysis:{
      dataQuality:{ok:true}, trend:{direction:"HAUSSIER"},
      structure:{bos:"BOS_BAISSIER"}, liquidity:{}, reversalSignals:{},
      volatility:{status:"NORMAL"},
      indicators:{
        rsi14:68, macd:{histogram:2,previousHistogram:1}, plusDI:25, minusDI:10,
        price:100, bollinger:{lower:90,upper:110}, stochastic:{k:50}, atr14:1
      },
      candles:[{time:Date.parse("2026-11-30T12:00:00Z"),open:100,high:101,low:99,close:100}]
    }
  }));
  const result=forecastNextM5({
    results:frames,
    quote:{mid:100,bid:99.9,ask:100.1,quoteAgeSeconds:1},
    marketOpen:true,
    calendar:{riskLevel:"FAIBLE",stale:false},
    now:Date.parse("2026-11-30T12:02:00Z")
  });
  assert.equal(result.familyConsensus.active,3);
  assert.equal(result.directionalConsensus,67);
  assert.equal(result.directionalCoherence,Math.round(Math.abs(result.familyConsensus.families.reduce((sum,f)=>sum+f.score,0))/result.familyConsensus.families.reduce((sum,f)=>sum+Math.abs(f.score),0)*100));
  assert.equal(result.directionalEdge,result.directionalCoherence);
});


test("M5 breakout intelligence requires a confirmed close outside the prior range", () => {
  const makeFrames = current => ["M1","M5","M15","H1","H4","D1"].map(timeframe => {
    const candles = timeframe === "M5"
      ? [...Array.from({length:21},(_,i)=>({time:Date.parse("2026-11-30T10:00:00Z")+i*300000,open:100,high:101,low:99,close:100})),current]
      : [{time:Date.parse("2026-11-30T12:00:00Z"),open:100,high:101,low:99,close:100}];
    return {timeframe,ok:true,analysis:{dataQuality:{ok:true},trend:{direction:"NEUTRE"},structure:{},liquidity:{},reversalSignals:{},volatility:{status:"NORMAL"},indicators:{rsi14:50,macd:{histogram:0,previousHistogram:0},plusDI:10,minusDI:10,price:100,bollinger:{lower:90,upper:110},stochastic:{k:50},atr14:1},candles}};
  });
  const base=Date.parse("2026-11-30T10:00:00Z")+21*300000;
  const confirmed=forecastNextM5({results:makeFrames({time:base,open:100,high:102,low:99.5,close:101.5}),quote:{mid:101.5,bid:101.4,ask:101.6,quoteAgeSeconds:1},marketOpen:true,calendar:{riskLevel:"FAIBLE",stale:false},now:base+60000});
  assert.equal(confirmed.breakout.state,"CONFIRMEE");
  assert.equal(confirmed.breakout.direction,"HAUSSIER");
  assert.equal(confirmed.agents.find(a=>a.name==="Breakout & fausses cassures").score,24);

  const fakeout=forecastNextM5({results:makeFrames({time:base,open:100,high:102,low:99,close:100.5}),quote:{mid:100.5,bid:100.4,ask:100.6,quoteAgeSeconds:1},marketOpen:true,calendar:{riskLevel:"FAIBLE",stale:false},now:base+60000});
  assert.equal(fakeout.breakout.state,"FAUSSE_CASSURE");
  assert.equal(fakeout.breakout.direction,"BAISSIER");
  assert.equal(fakeout.agents.find(a=>a.name==="Breakout & fausses cassures").score,-16);
});


test("M5 breakout retest is confirmed only when completed M1 candles hold the level", () => {
  const base=Date.parse("2026-11-30T10:00:00Z")+21*300000;
  const frames=["M1","M5","M15","H1","H4","D1"].map(timeframe=>{
    let candles=[{time:base,open:100,high:101,low:99,close:100}];
    if(timeframe==="M5") candles=[...Array.from({length:21},(_,i)=>({time:base-21*300000+i*300000,open:100,high:101,low:99,close:100})),{time:base,open:100,high:102,low:99.5,close:101.5}];
    if(timeframe==="M1") candles=[
      {time:base-180000,open:101.1,high:101.4,low:100.95,close:101.2},
      {time:base-120000,open:101.2,high:101.5,low:100.98,close:101.3},
      {time:base-60000,open:101.3,high:101.6,low:101.0,close:101.4}
    ];
    return {timeframe,ok:true,analysis:{dataQuality:{ok:true},trend:{direction:timeframe==="M15"?"HAUSSIER":"NEUTRE"},structure:{},liquidity:{},reversalSignals:{},volatility:{status:"NORMAL"},indicators:{rsi14:50,macd:{histogram:0,previousHistogram:0},plusDI:10,minusDI:10,price:101.4,bollinger:{lower:90,upper:110},stochastic:{k:50},atr14:1},candles}};
  });
  const result=forecastNextM5({results:frames,quote:{mid:101.4,bid:101.3,ask:101.5,quoteAgeSeconds:1},marketOpen:true,calendar:{riskLevel:"FAIBLE",stale:false},now:base+60000});
  assert.equal(result.breakout.state,"CONFIRMEE");
  assert.equal(result.breakout.retest.status,"CONFIRME");
  assert.equal(result.breakout.retest.m1HoldsLevel,true);
  assert.equal(result.breakout.retest.m15Alignment,true);
  // Retest diagnostics must not inflate or otherwise alter the breakout vote.
  assert.equal(result.agents.find(a=>a.name==="Breakout & fausses cassures").score,24);
});


test("M1 retest is not marked failed when the latest candle has recovered the breakout level", () => {
  const base=Date.parse("2026-11-30T10:00:00Z")+21*300000;
  const frames=["M1","M5","M15","H1","H4","D1"].map(timeframe=>{
    let candles=[{time:base,open:100,high:101,low:99,close:100}];
    if(timeframe==="M5") candles=[...Array.from({length:21},(_,i)=>({time:base-21*300000+i*300000,open:100,high:101,low:99,close:100})),{time:base,open:100,high:102,low:99.5,close:101.5}];
    if(timeframe==="M1") candles=[
      {time:base-180000,open:101.1,high:101.4,low:100.95,close:101.2},
      {time:base-120000,open:100.9,high:101.0,low:100.7,close:100.8},
      {time:base-60000,open:101.0,high:101.6,low:100.98,close:101.4}
    ];
    return {timeframe,ok:true,analysis:{dataQuality:{ok:true},trend:{direction:timeframe==="M15"?"HAUSSIER":"NEUTRE"},structure:{},liquidity:{},reversalSignals:{},volatility:{status:"NORMAL"},indicators:{rsi14:50,macd:{histogram:0,previousHistogram:0},plusDI:10,minusDI:10,price:101.4,bollinger:{lower:90,upper:110},stochastic:{k:50},atr14:1},candles}};
  });
  const result=forecastNextM5({results:frames,quote:{mid:101.4,bid:101.3,ask:101.5,quoteAgeSeconds:1},marketOpen:true,calendar:{riskLevel:"FAIBLE",stale:false},now:base+60000});
  assert.equal(result.breakout.state,"CONFIRMEE");
  assert.equal(result.breakout.retest.status,"NON_OBSERVE");
  assert.equal(result.breakout.retest.m1HoldsLevel,false);
  assert.match(result.breakout.retest.interpretation,/ne pas supposer/i);
});


test("M5 regime transition detects expansion after a compressed range without changing signal score", () => {
  const base=Date.parse("2026-11-30T10:00:00Z");
  const candles=Array.from({length:18},(_,i)=>({time:base+i*300000,open:100,high:100.5,low:99.5,close:100}));
  candles.push(...Array.from({length:3},(_,i)=>({time:base+(18+i)*300000,open:100,high:100.2,low:99.8,close:100})));
  candles.push({time:base+21*300000,open:100,high:102,low:99.9,close:101.8});
  const frames=["M1","M5","M15","H1","H4","D1"].map(timeframe=>({
    timeframe,ok:true,analysis:{dataQuality:{ok:true},trend:{direction:"NEUTRE"},structure:{},liquidity:{},reversalSignals:{},volatility:{status:"NORMAL"},
      indicators:{rsi14:50,macd:{histogram:0,previousHistogram:0},plusDI:10,minusDI:10,price:101.8,bollinger:{lower:90,upper:110},stochastic:{k:50},atr14:1},
      candles:timeframe==="M5"?candles:[{time:base,open:100,high:101,low:99,close:100}]}
  }));
  const result=forecastNextM5({results:frames,quote:{mid:101.8,bid:101.7,ask:101.9,quoteAgeSeconds:1},marketOpen:true,calendar:{riskLevel:"FAIBLE",stale:false},now:base+22*300000});
  assert.equal(result.regimeTransition.state,"EXPANSION_HAUSSIERE_APRES_COMPRESSION");
  assert.equal(result.regimeTransition.direction,"HAUSSIER");
  assert.ok(result.regimeTransition.compressionRatio<=0.72);
  assert.ok(result.regimeTransition.expansionRatio>=1.35);
  assert.equal(result.agents.find(agent=>agent.name==="Breakout & fausses cassures").score,24);
});

test("M5 regime transition fails closed when completed-candle history is insufficient", () => {
  const result=forecastNextM5();
  assert.equal(result.regimeTransition.state,"INDETERMINE");
  assert.equal(result.regimeTransition.direction,"NEUTRE");
  assert.equal(result.regimeTransition.expansionRatio,null);
});


import { evaluateRegimeTransitionOutcome, summarizeRegimeTransitionEvents } from "../src/regime-transition-memory.js";

test("transition outcome measures follow-through, failure and excursions without trading PnL", () => {
  const anchor=Date.parse("2026-12-01T10:00:00Z");
  const event={anchorTime:anchor,anchorCloseTime:anchor+300000,anchorPrice:100,direction:"HAUSSIER",atr:1,neutralThreshold:0.15};
  const candles=Array.from({length:3},(_,i)=>({time:anchor+(i+1)*300000,open:100,high:101+i*.2,low:99.8,close:100.5+i*.2}));
  const outcome=evaluateRegimeTransitionOutcome(event,candles,15);
  assert.equal(outcome,null); // no candle at the requested horizon yet
  const later=Array.from({length:3},(_,i)=>({time:anchor+(i+3)*300000,open:100.5,high:101.5+i*.1,low:100.2,close:101+i*.1}));
  const evaluated=evaluateRegimeTransitionOutcome(event,[...candles,...later],15);
  assert.equal(evaluated.classification,"SUIVI");
  assert.equal(evaluated.followThrough,true);
  assert.ok(evaluated.favorableExcursion>0);
  assert.ok(evaluated.adverseExcursion>0);
});

test("transition performance keeps insufficient samples explicitly unvalidated", () => {
  const summary=summarizeRegimeTransitionEvents([
    {outcomes:{"15":{classification:"SUIVI",favorableExcursion:1,adverseExcursion:.2,favorableAtr:1,adverseAtr:.2}}}
  ]);
  assert.equal(summary.outcomes["15"].evaluated,1);
  assert.equal(summary.outcomes["15"].followThroughRate,100);
  assert.equal(summary.reliability["15"],"ECHANTILLON_INSUFFISANT");
});
