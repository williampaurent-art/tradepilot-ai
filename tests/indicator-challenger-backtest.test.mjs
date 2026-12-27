import test from "node:test";
import assert from "node:assert/strict";
import {
  buildChallengerSignals, runChallengerResearch, compareChampionToChallenger, calculateBacktestAtr14
} from "../src/indicator-challenger-backtest.mjs";
import { buildIndicatorChallenger } from "../src/indicator-challenger-engine.js";

function makeBars(count, interval, sweepLast = false) {
  return Array.from({ length: count }, (_, i) => {
    const sweep = sweepLast && i === count - 1;
    return {
      timestamp: i * interval,
      open: 100,
      high: 101,
      low: sweep ? 95 : 99,
      close: 100,
      volume: 1
    };
  });
}

function dataset() {
  const m1 = makeBars(121, 60_000, false);
  // Confirmed swing low at 115 (three right-hand bars at 116–118),
  // swept by the completed M1 candle at 119.
  m1[115].low = 98;
  m1[119].low = 95;
  const m5 = makeBars(24, 300_000, true);
  // Same confirmed-pivot structure on M5, before its final sweep candle.
  m5[19].low = 98;
  return { m1, m5, m15: [] };
}

test("replays M1/M5 only after higher-timeframe candles have fully closed", () => {
  const input = dataset();
  const direct = buildIndicatorChallenger({
    instrument: "XAUUSD",
    results: [
      { timeframe: "M1", ok: true, analysis: { dataQuality: { ok: true }, candles: input.m1.slice(0, 120), indicators: {} } },
      { timeframe: "M5", ok: true, analysis: { dataQuality: { ok: true }, candles: input.m5, indicators: {} } }
    ]
  });
  assert.equal(direct.status, "CANDIDATE", JSON.stringify(direct));
  const result = buildChallengerSignals(input);
  assert.equal(result.signals.length, 1, JSON.stringify(result.diagnostics));
  assert.equal(result.signals[0].index, 119);
  assert.equal(result.signals[0].direction, "BUY");
  assert.ok(result.signals[0].stopDistance > 0);
  assert.ok(result.signals[0].targetDistance > result.signals[0].stopDistance);
});

test("does not use a still-forming M5 candle to create a signal", () => {
  const input = dataset();
  input.m5[input.m5.length - 1].timestamp = 120 * 60_000;
  const result = buildChallengerSignals(input);
  assert.equal(result.signals.length, 0);
});

test("runs a research backtest with ATR-derived per-signal distances", () => {
  const result = runChallengerResearch(dataset(), {
    initialCapital: 1000, riskPerTrade: 1,
    stopDistance: 1, targetDistance: 1,
    spread: 0.1, slippage: 0.02, commissionPerUnit: 0.01,
    maxHoldBars: 3
  });
  assert.equal(result.signals, 1);
  assert.equal(result.trades, 1);
  assert.ok(Math.abs(result.history[0].stopDistance - result.history[0].targetDistance / 1.5) < 1e-10);
  assert.equal(result.researchOnly, true);
  assert.equal(result.productionEligible, false);
  assert.match(result.assumptions.pnlUnits, /not broker account currency/);
});

test("compares champion and challenger on the same candles and cost assumptions", () => {
  const input = dataset();
  const result = compareChampionToChallenger(input, [], {
    initialCapital: 1000, riskPerTrade: 1,
    stopDistance: 1, targetDistance: 1,
    spread: 0.1, slippage: 0.02, commissionPerUnit: 0.01
  });
  assert.deepEqual(result.map(x => x.indicator).sort(), ["Challenger", "Champion"]);
});

test("walk-forward comparison uses disjoint chronological test windows", async () => {
  const { runWalkForwardComparison } = await import("../src/indicator-challenger-backtest.mjs");
  const input = {
    m1: makeBars(500, 60_000, false),
    m5: makeBars(100, 300_000, false),
    m15: []
  };
  const result = runWalkForwardComparison({
    ...input, championSignals: [], testBars: 100, warmupBars: 22,
    backtestOptions: {
      initialCapital: 1000, riskPerTrade: 1,
      stopDistance: 1, targetDistance: 1,
      spread: 0.1, slippage: 0.02, commissionPerUnit: 0.01
    }
  });
  assert.equal(result.folds.length, 3);
  assert.equal(result.folds[0].signalStartIndex, 22);
  assert.equal(result.folds[0].signalEndIndexExclusive, 122);
  assert.equal(result.folds[0].evaluationEndIndexExclusive, 134);
  assert.equal(result.folds[1].signalStartIndex, 134);
  assert.equal(result.folds[1].signalEndIndexExclusive, 234);
  assert.equal(result.folds[0].comparison.length, 2);
  assert.equal(result.protocol.method, "Chronological walk-forward with post-window exit buffer and purge");
  assert.equal(result.researchOnly, true);
  assert.equal(result.productionEligible, false);
});


test("refuses challenger research when broker costs are omitted", () => {
  assert.throws(() => runChallengerResearch(dataset(), {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 1, targetDistance: 1
  }), /coûts broker explicites requis/);
});

test("requires all three explicit broker cost fields even when a cost is zero", () => {
  assert.throws(() => compareChampionToChallenger(dataset(), [], {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 1, targetDistance: 1,
    spread: 0, slippage: 0
  }), /commissionPerUnit/);
});


test("calculates ATR(14) with Wilder smoothing rather than a rolling SMA", () => {
  const candles = makeBars(17, 60_000, false);
  candles[15].high = 108;
  candles[15].low = 92;
  candles[16].high = 108;
  candles[16].low = 92;
  const atr = calculateBacktestAtr14(candles);
  assert.ok(Math.abs(atr - (55 / 14)) < 1e-10, String(atr));
});
