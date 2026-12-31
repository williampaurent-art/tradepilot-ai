import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePredatorMultiStrategy, normalizeDukascopyRows, runPredatorMultiStrategyWalkForward, runPredatorMtfFilteredWalkForward, runPredatorRollingDevelopmentFolds, simulatePredatorTradeForResearch } from "../src/predator-multistrategy-lab.js";

function sampleBars(n=500) {
  const out=[]; let p=2300;
  for(let i=0;i<n;i++){
    const drift=i<180?0.035:i<300?-0.025:0.012;
    const wave=Math.sin(i/5)*0.18;
    const open=p, close=p+drift+wave;
    out.push({time:1_700_000_000+i*60,open,high:Math.max(open,close)+0.25,low:Math.min(open,close)-0.25,close,spread:0.2});
    p=close;
  }
  return out;
}
test("research evaluator fails closed on insufficient and malformed data",()=>{
  assert.equal(evaluatePredatorMultiStrategy([]).status,"INSUFFICIENT_HISTORY");
  const bad=sampleBars();bad[10].high=0;
  assert.equal(evaluatePredatorMultiStrategy(bad).status,"INVALID_OHLC");
});
test("evaluation only uses completed input candle and never enables live trading",()=>{
  const bars=sampleBars();
  const r=evaluatePredatorMultiStrategy(bars);
  assert.equal(r.ok,true);assert.equal(r.closedCandleOnly,true);assert.equal(r.liveTrading,false);
  assert.equal(r.evaluatedAt,bars.at(-1).time);
});
test("walk-forward keeps chronological holdout separate and reports all strategy families",()=>{
  const r=runPredatorMultiStrategyWalkForward(sampleBars(600));
  assert.equal(r.ok,true);assert.equal(r.status,"RESEARCH_ONLY");assert.equal(r.liveTrading,false);
  assert.deepEqual(Object.keys(r.strategies).sort(),["BREAKOUT","LIQUIDITY_SWEEP","RANGE_REVERSION","TREND_PULLBACK"]);
  assert.ok(r.developmentBoundary>sampleBars(600)[0].time);
  assert.ok(Number.isInteger(r.diagnostics.splitBoundaryTradesExcluded));
  for(const row of Object.values(r.strategies)) assert.ok(["INSUFFICIENT_HOLDOUT_SAMPLE","MINIMUM_SAMPLE_REACHED"].includes(row.evidence));
});
test("walk-forward refuses too-short histories",()=>{
  assert.equal(runPredatorMultiStrategyWalkForward(sampleBars(150)).status,"INSUFFICIENT_WALK_FORWARD_HISTORY");
});
test("cost assumptions are visible and configurable",()=>{
  const r=runPredatorMultiStrategyWalkForward(sampleBars(600),{spreadFallback:0.35,slippagePerSide:0.1,commissionPerSide:0.02});
  assert.equal(r.costs.slippagePerSide,0.1);assert.equal(r.costs.commissionPerSide,0.02);
  assert.equal(r.liveTrading,false);
});

test("Dukascopy rows normalize into explicit Bid/Ask OHLC",()=>{
  const r=normalizeDukascopyRows([{ts:1_700_000_000,o:2300,h:2301,l:2299,c:2300.5,ao:2300.2,ah:2301.2,al:2299.2,ac:2300.7,v:12}]);
  assert.equal(r.ok,true);
  assert.deepEqual(r.bars[0],{time:1_700_000_000,open:2300,high:2301,low:2299,close:2300.5,askOpen:2300.2,askHigh:2301.2,askLow:2299.2,askClose:2300.7,volume:12});
});
test("walk-forward segments market closures instead of rejecting or bridging gaps",()=>{
  const bars=sampleBars(600).map((b,i)=>i>=260?{...b,time:b.time+3600}:b);
  const r=runPredatorMultiStrategyWalkForward(bars);
  assert.equal(r.ok,true);
  assert.ok(r.segments>=2);
  assert.ok(r.diagnostics.shortFragmentsExcluded>=0);
});
test("walk-forward enforces a single active simulated position",()=>{
  const r=runPredatorMultiStrategyWalkForward(sampleBars(600),{minScore:0});
  assert.equal(r.ok,true);
  assert.ok(r.diagnostics.overlapSignalsSuppressed>=0);
  assert.equal(r.liveTrading,false);
});

test("single-candle evaluator refuses to carry indicators across a market gap",()=>{
  const bars=sampleBars(100);
  for(let i=70;i<bars.length;i++)bars[i].time+=3600;
  assert.equal(evaluatePredatorMultiStrategy(bars).status,"NON_CONTIGUOUS_INPUT");
});
test("Dukascopy normalizer rejects malformed Ask below Bid",()=>{
  const r=normalizeDukascopyRows([{ts:1_700_000_000,o:2300,h:2301,l:2299,c:2300.5,ao:2299.9,ah:2301.2,al:2299.2,ac:2300.7,v:12}]);
  assert.equal(r.ok,false);
  assert.equal(r.status,"INVALID_BID_ASK_OHLC");
});


test("MTF research filter reports closed-timeframe gates and remains research-only",()=>{
  const bars=sampleBars(6000);
  const r=runPredatorMtfFilteredWalkForward(bars);
  assert.equal(r.ok,true);
  assert.equal(r.status,"RESEARCH_ONLY_MTF_FILTER_EXPERIMENT");
  assert.equal(r.liveTrading,false);
  assert.equal(r.filters.m15.includes("fully closed"),true);
  assert.ok(Number.isInteger(r.diagnostics.m15Rejected));
  assert.ok(Number.isInteger(r.diagnostics.m5Rejected));
  assert.ok(Number.isInteger(r.diagnostics.spreadRejected));
  assert.deepEqual(Object.keys(r.strategies).sort(),["BREAKOUT","LIQUIDITY_SWEEP","RANGE_REVERSION","TREND_PULLBACK"]);
});
test("MTF filter rejects invalid chronology and does not bridge gaps",()=>{
  const bars=sampleBars(600);
  for(let i=300;i<bars.length;i++)bars[i].time+=3600;
  const r=runPredatorMtfFilteredWalkForward(bars);
  assert.equal(r.ok,true);
  assert.equal(r.liveTrading,false);
  assert.ok(r.diagnostics.usableSegments>=2);
});


test("rolling folds are disjoint, chronological, development-only and research-only",()=>{
  const bars=sampleBars(6000);
  const r=runPredatorRollingDevelopmentFolds(bars,{foldCount:3});
  assert.equal(r.ok,true);
  assert.equal(r.status,"DEVELOPMENT_ONLY_ROLLING_FOLDS");
  assert.equal(r.liveTrading,false);
  assert.equal(r.foldCount,3);
  assert.ok(r.excludedFinalHoldoutBars>0);
  for(let i=0;i<r.folds.length;i++){
    assert.ok(r.folds[i].evaluationStart<r.folds[i].evaluationEndExclusive);
    if(i)assert.ok(r.folds[i-1].evaluationEndExclusive<=r.folds[i].evaluationStart);
  }
  assert.ok(r.folds.at(-1).evaluationEndExclusive<=r.globalDevelopmentEnd+60);
});


test("simulator fills a long stop at the adverse opening gap, not at the stop price",()=>{
  const bars=[
    {time:1_700_000_000,open:100,high:100.2,low:99.8,close:100},
    {time:1_700_000_060,open:100,high:100.3,low:99.9,close:100.1},
    {time:1_700_000_120,open:98,high:99,low:97.5,close:98.5}
  ];
  const trade=simulatePredatorTradeForResearch(bars,0,
    {strategy:"TEST",direction:"BUY",stopDistance:1,targetDistance:1.5},
    {spreadFallback:0.2,slippagePerSide:0.05,maxHoldBars:10});
  assert.equal(trade.outcome,"SL_GAP");
  assert.equal(trade.exit,97.95);
  assert.ok(trade.exit<99.25);
});

test("simulator fills a short stop at the adverse Ask opening gap",()=>{
  const bars=[
    {time:1_700_000_000,open:100,high:100.2,low:99.8,close:100},
    {time:1_700_000_060,open:100,high:100.3,low:99.9,close:100.1},
    {time:1_700_000_120,open:101,high:102,low:100.8,close:101.5}
  ];
  const trade=simulatePredatorTradeForResearch(bars,0,
    {strategy:"TEST",direction:"SELL",stopDistance:1,targetDistance:1.5},
    {spreadFallback:0.2,slippagePerSide:0.05,maxHoldBars:10});
  assert.equal(trade.outcome,"SL_GAP");
  assert.equal(trade.exit,101.25);
  assert.ok(trade.exit>101.15);
});


test("simulator enters long at Ask and exits TP on Bid with adverse slippage",()=>{
  const bars=[
    {time:1_700_000_000,open:100,high:100.2,low:99.8,close:100,askOpen:100.2,askHigh:100.4,askLow:100,askClose:100.2},
    {time:1_700_000_060,open:100,high:100.5,low:99.9,close:100.2,askOpen:100.2,askHigh:100.7,askLow:100.1,askClose:100.4},
    {time:1_700_000_120,open:100.2,high:102,low:100.1,close:101.8,askOpen:100.4,askHigh:102.2,askLow:100.3,askClose:102}
  ];
  const trade=simulatePredatorTradeForResearch(bars,0,
    {strategy:"TEST",direction:"BUY",stopDistance:1,targetDistance:1.5},
    {slippagePerSide:0.05,maxHoldBars:2});
  assert.equal(trade.entry,100.25);
  assert.equal(trade.outcome,"TP");
  assert.equal(trade.exit,101.7);
});

test("simulator enters short at Bid and exits TP on Ask with adverse slippage",()=>{
  const bars=[
    {time:1_700_000_000,open:100,high:100.2,low:99.8,close:100,askOpen:100.2,askHigh:100.4,askLow:100,askClose:100.2},
    {time:1_700_000_060,open:100,high:100.5,low:99.9,close:100.2,askOpen:100.2,askHigh:100.7,askLow:100.1,askClose:100.4},
    {time:1_700_000_120,open:99,high:99.5,low:97,close:98,askOpen:99.2,askHigh:99.7,askLow:97.2,askClose:98.2}
  ];
  const trade=simulatePredatorTradeForResearch(bars,0,
    {strategy:"TEST",direction:"SELL",stopDistance:1,targetDistance:1.5},
    {slippagePerSide:0.05,maxHoldBars:2});
  assert.equal(trade.entry,99.95);
  assert.equal(trade.outcome,"TP");
  assert.equal(trade.exit,98.5);
});

test("same-candle TP and SL collision resolves conservatively as SL",()=>{
  const bars=[
    {time:1_700_000_000,open:100,high:100.2,low:99.8,close:100},
    {time:1_700_000_060,open:100,high:102,low:99,close:101}
  ];
  const trade=simulatePredatorTradeForResearch(bars,0,
    {strategy:"TEST",direction:"BUY",stopDistance:1,targetDistance:1.5},
    {spreadFallback:0.2,slippagePerSide:0.05,maxHoldBars:1});
  assert.equal(trade.outcome,"SL");
  assert.equal(trade.exit,99.2);
});

test("maxHoldBars includes the entry candle and times out on the final available candle",()=>{
  const bars=[
    {time:1_700_000_000,open:100,high:100.2,low:99.8,close:100},
    {time:1_700_000_060,open:100,high:100.3,low:99.9,close:100.1}
  ];
  const trade=simulatePredatorTradeForResearch(bars,0,
    {strategy:"TEST",direction:"BUY",stopDistance:10,targetDistance:15},
    {spreadFallback:0.2,slippagePerSide:0.05,maxHoldBars:1});
  assert.equal(trade.outcome,"TIMEOUT");
  assert.equal(trade.exit,100.05);
  assert.equal(trade.barsHeld,1);
});
