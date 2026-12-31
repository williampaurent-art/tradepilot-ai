import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePredatorMultiStrategy, runPredatorMultiStrategyWalkForward } from "../src/predator-multistrategy-lab.js";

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
