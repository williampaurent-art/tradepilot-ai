import test from "node:test";
import assert from "node:assert/strict";
import { buildStandaloneIndicatorCandidates, buildStructureIndicatorCandidates, buildStructureBreakCandidates, buildEqualLiquidityContext, buildAdxRegimeContext, buildCombinedIndicatorCandidates, buildSwingLevelBreaksCandidates, buildPriceChannelStopCandidates, aggregateClosedTimeframeBars, buildMultiTimeframeIndicatorCandidates } from "../src/indicator-candidate-strategies.mjs";
import { runSignalBacktest, compareSignalSets } from "../signal-backtest.mjs";

function bars(count = 240) {
  return Array.from({ length: count }, (_, i) => {
    const trend = i < 80 ? i * 0.02 : i < 160 ? 1.6 - (i - 80) * 0.018 : 0.16 + (i - 160) * 0.035;
    const wave = Math.sin(i / 3) * 0.12;
    const close = 200 + trend + wave;
    return {
      timestamp: i * 60_000,
      open: close - 0.025,
      high: close + 0.12,
      low: close - 0.12,
      close,
      volume: 1
    };
  });
}

test("builds separate standalone candidate signal sets on closed candles", () => {
  const input = bars();
  const candidates = buildStandaloneIndicatorCandidates(input);
  assert.deepEqual(candidates.map(x => x.name), [
    "EMA9/21 + RSI14 crossback",
    "ATR Channel Flip EMA20",
    "Bollinger/Keltner Squeeze Release"
  ]);
  for (const candidate of candidates) {
    let last = -1;
    for (const item of candidate.signals) {
      assert.ok(item.index > last && item.index < input.length - 1);
      assert.ok(["BUY", "SELL"].includes(item.direction));
      assert.ok(item.stopDistance > 0 && item.targetDistance > item.stopDistance);
      last = item.index;
    }
  }
});

test("candidate signals are causal: future candles cannot change earlier decisions", () => {
  const input = bars();
  const prefixLength = 180;
  const before = buildStandaloneIndicatorCandidates(input.slice(0, prefixLength + 1));
  const after = buildStandaloneIndicatorCandidates(input);
  for (const candidate of before) {
    const later = after.find(x => x.name === candidate.name);
    assert.deepEqual(
      later.signals.filter(x => x.index <= prefixLength - 1),
      candidate.signals
    );
  }
});

test("standalone candidates can be compared on the same OHLC bars and costs", () => {
  const input = bars();
  const sets = buildStandaloneIndicatorCandidates(input);
  const comparison = compareSignalSets(input, sets, {
    initialCapital: 10_000,
    riskPerTrade: 1,
    stopDistance: 1,
    targetDistance: 1.5,
    maxHoldBars: 12,
    spread: 0.02,
    slippage: 0.01,
    commissionPerUnit: 0.001
  });
  assert.equal(comparison.length, 3);
  assert.ok(comparison.every(row => Number.isFinite(row.expectancy)));
  assert.ok(comparison.every(row => row.parameters.spread === 0.02));
});


test("builds separate confirmed-swing sweep and FVG first-retest candidates", () => {
  const input = bars();
  const candidates = buildStructureIndicatorCandidates(input);
  assert.deepEqual(candidates.map(x => x.name), [
    "Confirmed Swing Liquidity Sweep",
    "FVG First Retest"
  ]);
  for (const candidate of candidates) {
    let last = -1;
    for (const item of candidate.signals) {
      assert.ok(item.index > last && item.index < input.length - 1);
      assert.ok(["BUY", "SELL"].includes(item.direction));
      assert.ok(item.stopDistance > 0 && item.targetDistance > item.stopDistance);
      last = item.index;
    }
  }
});

test("structure candidates do not use pivots before three right-side bars close", () => {
  const input = bars();
  const prefix = 100;
  const before = buildStructureIndicatorCandidates(input.slice(0, prefix + 1));
  const after = buildStructureIndicatorCandidates(input);
  for (const candidate of before) {
    const later = after.find(x => x.name === candidate.name);
    assert.deepEqual(later.signals.filter(x => x.index <= prefix - 1), candidate.signals);
  }
});


test("BOS/CHoCH signals use confirmed swing levels and remain causal", () => {
  const input = bars();
  const prefix = 150;
  const before = buildStructureBreakCandidates(input.slice(0, prefix + 1));
  const after = buildStructureBreakCandidates(input);
  assert.equal(before[0].name, "BOS / CHoCH confirmed swing break");
  assert.deepEqual(after[0].signals.filter(x => x.index <= prefix - 1), before[0].signals);
  for (const item of after[0].signals) {
    assert.ok(item.index < input.length - 1);
    assert.ok(item.indicator.includes("BOS") || item.indicator.includes("CHoCH"));
  }
});

test("equal-high/low pools and ADX regimes are context-only and causal", () => {
  const input = bars();
  const prefix = 160;
  const eqBefore = buildEqualLiquidityContext(input.slice(0, prefix + 1));
  const eqAfter = buildEqualLiquidityContext(input);
  assert.deepEqual(eqAfter.filter(x => x.index <= prefix), eqBefore);
  const adxBefore = buildAdxRegimeContext(input.slice(0, prefix + 1));
  const adxAfter = buildAdxRegimeContext(input);
  assert.deepEqual(adxAfter.filter(x => x.index <= prefix), adxBefore);
  assert.ok(adxAfter.every(x => ["TREND", "RANGE"].includes(x.regime)));
  assert.ok(eqAfter.every(x => Number.isFinite(x.tolerance)));
});


test("combined candidates are causal, chronological and comparable under identical costs", () => {
  const input = bars(360);
  const prefix = 280;
  const before = buildCombinedIndicatorCandidates(input.slice(0, prefix + 1));
  const after = buildCombinedIndicatorCandidates(input);
  assert.deepEqual(after.map(x => x.name), [
    "EMA9/21 RSI14 + ADX/DI filter",
    "ATR Channel Flip + ADX/DI filter",
    "Squeeze Release + ADX/DI filter",
    "Liquidity Sweep + FVG first retest",
    "Liquidity Sweep + BOS/CHoCH"
  ]);
  for (const candidate of before) {
    const later = after.find(x => x.name === candidate.name);
    assert.deepEqual(later.signals.filter(x => x.index <= prefix - 1), candidate.signals);
  }
  for (const candidate of after) {
    let last = -1;
    for (const item of candidate.signals) {
      assert.ok(item.index > last && item.index < input.length - 1);
      assert.ok(item.stopDistance > 0 && item.targetDistance > item.stopDistance);
      last = item.index;
    }
  }
  const costs = {
    initialCapital: 10_000, riskPerTrade: 1, maxHoldBars: 12,
    spread: 0.02, slippage: 0.01, commissionPerUnit: 0.001,
    sameBarPolicy: "stop_first"
  };
  const comparison = compareSignalSets(input, [...buildStandaloneIndicatorCandidates(input), ...after], costs);
  assert.equal(comparison.length, 8);
  assert.ok(comparison.every(row => row.parameters.spread === costs.spread));
  assert.ok(comparison.every(row => row.parameters.slippage === costs.slippage));
  assert.ok(comparison.every(row => row.parameters.commissionPerUnit === costs.commissionPerUnit));
});


test("EMA9/21 RSI crossback only signals in the EMA trend direction", () => {
  const input = bars(1200);
  const candidates = buildStandaloneIndicatorCandidates(input);
  const emaAt = (index, period) => {
    const values = input.slice(0, index + 1).map(c => c.close);
    let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
    const alpha = 2 / (period + 1);
    for (let i = period; i < values.length; i++) value = alpha * values[i] + (1 - alpha) * value;
    return value;
  };
  const crossback = candidates.find(x => x.name === "EMA9/21 + RSI14 crossback");
  for (const item of crossback.signals) {
    const fast = emaAt(item.index, 9);
    const slow = emaAt(item.index, 21);
    assert.ok(item.direction === "BUY" ? fast > slow : fast < slow);
  }
});

test("standalone indicator candidates process a long history without prefix rescans", () => {
  const input = bars(20000);
  const result = buildStandaloneIndicatorCandidates(input);
  assert.equal(result.length, 3);
  assert.ok(result.every(candidate => Array.isArray(candidate.signals)));
});


test("SwingLevelBreaks-style candidates use confirmed swings and tick-volume context causally", () => {
  const input = bars(900);
  const prefix = 650;
  const before = buildSwingLevelBreaksCandidates(input.slice(0, prefix + 1));
  const after = buildSwingLevelBreaksCandidates(input);
  assert.deepEqual(after.map(x => x.name), [
    "SwingLevelBreaks-style — all breaks",
    "SwingLevelBreaks-style — volume surge",
    "SwingLevelBreaks-style — wick rejection",
    "SwingLevelBreaks-style — weak break"
  ]);
  for (const candidate of before) {
    const later = after.find(x => x.name === candidate.name);
    assert.deepEqual(later.signals.filter(x => x.index <= prefix - 1), candidate.signals);
  }
  for (const candidate of after) {
    let last = -1;
    for (const item of candidate.signals) {
      assert.ok(item.index > last && item.index < input.length - 1);
      assert.ok(["BUY", "SELL"].includes(item.direction));
      assert.ok(item.stopDistance > 0 && item.targetDistance > item.stopDistance);
      assert.ok(["volume_surge", "wick_rejection", "weak_break"].includes(item.context.mark));
      last = item.index;
    }
  }
});

test("SwingLevelBreaks-style candidate refuses histories without a volume proxy", () => {
  const input = bars(100).map(({ volume, ...candle }) => candle);
  assert.throws(() => buildSwingLevelBreaksCandidates(input), /volume/i);
});


test("PriceChannel_Stop-style trend flips use prior confirmed bands and remain causal", () => {
  const input = bars(1200);
  const prefix = 850;
  const before = buildPriceChannelStopCandidates(input.slice(0, prefix + 1));
  const after = buildPriceChannelStopCandidates(input);
  assert.equal(before[0].name, "PriceChannel_Stop-style trend flip (9, 0.30)");
  assert.deepEqual(after[0].signals.filter(x => x.index <= prefix - 1), before[0].signals);
  let last = -1;
  for (const item of after[0].signals) {
    assert.ok(item.index > last && item.index < input.length - 1);
    assert.ok(["BUY", "SELL"].includes(item.direction));
    assert.ok(item.stopDistance > 0 && item.targetDistance > item.stopDistance);
    assert.equal(item.context.channelPeriod, 9);
    assert.equal(item.context.risk, 0.3);
    last = item.index;
  }
});


test("M5/M15 aggregation admits only complete contiguous UTC intervals", () => {
  const input = bars(1200);
  assert.equal(aggregateClosedTimeframeBars(input, 5).length, 240);
  assert.equal(aggregateClosedTimeframeBars(input, 15).length, 80);
  const withGap = input.filter((_, i) => i !== 2);
  assert.equal(aggregateClosedTimeframeBars(withGap, 5).length, 239);
  assert.equal(aggregateClosedTimeframeBars(withGap, 15).length, 79);
});

test("M1/M5/M15 candidate filters use only higher-timeframe bars already closed", () => {
  const input = bars(1200);
  const prefixLength = 900;
  const buildSources = candles => [
    ...buildStandaloneIndicatorCandidates(candles),
    ...buildCombinedIndicatorCandidates(candles, { maxSwingAge: 30, confluenceBars: 5 }),
    ...buildSwingLevelBreaksCandidates(candles),
    ...buildPriceChannelStopCandidates(candles)
  ];
  const before = buildMultiTimeframeIndicatorCandidates({
    m1: input.slice(0, prefixLength),
    m5: aggregateClosedTimeframeBars(input.slice(0, prefixLength), 5),
    m15: aggregateClosedTimeframeBars(input.slice(0, prefixLength), 15),
    signalSets: buildSources(input.slice(0, prefixLength))
  });
  const after = buildMultiTimeframeIndicatorCandidates({
    m1: input,
    m5: aggregateClosedTimeframeBars(input, 5),
    m15: aggregateClosedTimeframeBars(input, 15),
    signalSets: buildSources(input)
  });
  assert.equal(after.length, 4);
  for (const candidate of before) {
    const later = after.find(x => x.name === candidate.name);
    assert.deepEqual(later.signals.filter(x => x.index <= prefixLength - 1), candidate.signals);
  }
  for (const candidate of after) {
    let last = -1;
    for (const item of candidate.signals) {
      assert.ok(item.index > last && item.index < input.length - 1);
      assert.ok(item.context.m5Index >= 20);
      assert.ok(item.context.m15Index >= 0);
      assert.ok(item.context.m15Adx >= 20);
      assert.ok(item.context.m5AgeMs <= 5 * 60_000);
      assert.ok(item.context.m15AgeMs <= 15 * 60_000);
      last = item.index;
    }
  }
});
