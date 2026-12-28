import test from "node:test";
import assert from "node:assert/strict";
import { runSignalBacktest, compareSignalSets, compareSignalSetsWalkForward } from "../signal-backtest.mjs";

function candles() {
  return [
    { open: 100, high: 101, low: 99, close: 100.5 },
    { open: 100.5, high: 104, low: 100, close: 103 },
    { open: 103, high: 103.5, low: 101, close: 102 },
    { open: 102, high: 102.5, low: 98, close: 99 },
    { open: 99, high: 100, low: 98, close: 99.5 }
  ];
}

test("executes a completed-bar BUY signal at the next candle open", () => {
  const result = runSignalBacktest(candles(), [{ index: 0, direction: "BUY", indicator: "test" }], {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2,
    spread: 0, slippage: 0, commissionPerUnit: 0
  });
  assert.equal(result.trades, 1);
  assert.equal(result.history[0].entry, 100.5);
  assert.equal(result.history[0].exitReason, "take_profit");
  assert.equal(result.wins, 1);
});

test("uses conservative stop-first handling when both levels touch", () => {
  const data = candles();
  data[1] = { open: 100.5, high: 104, low: 97, close: 102 };
  const result = runSignalBacktest(data, [{ index: 0, direction: "BUY" }], {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2,
    spread: 0, slippage: 0, commissionPerUnit: 0
  });
  assert.equal(result.history[0].exitReason, "stop_and_target_same_bar");
  assert.equal(result.losses, 1);
});

test("rejects unfinished candles and malformed signals", () => {
  const data = candles();
  data[2].isOpen = true;
  assert.throws(() => runSignalBacktest(data, []), /ouverte/);
  assert.throws(() => runSignalBacktest(candles(), [{ index: 1, direction: "UP" }]), /Direction/);
});

test("compares separate indicator signal sets", () => {
  const data = candles();
  const result = compareSignalSets(data, [
    { name: "A", signals: [{ index: 0, direction: "BUY" }] },
    { name: "B", signals: [{ index: 1, direction: "SELL" }] }
  ], { initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2, spread: 0, slippage: 0 });
  assert.equal(result.length, 2);
  assert.ok(result.every(item => typeof item.expectancy === "number"));
});


test("walk-forward indicator comparison purges exit horizon between folds", () => {
  const data = Array.from({ length: 400 }, (_, i) => ({
    open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i,
    timestamp: i * 60_000
  }));
  const signalsA = Array.from({ length: 15 }, (_, i) => ({
    index: 50 + i * 20, direction: "BUY", indicator: "A"
  }));
  const signalsB = Array.from({ length: 15 }, (_, i) => ({
    index: 50 + i * 20, direction: "SELL", indicator: "B"
  }));
  const costs = {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 1,
    targetDistance: 1, maxHoldBars: 3,
    spread: 0.1, slippage: 0.02, commissionPerUnit: 0.01,
    testBars: 100, warmupBars: 50
  };
  const result = compareSignalSetsWalkForward(data, [
    { name: "A", signals: signalsA }, { name: "B", signals: signalsB }
  ], costs);
  assert.equal(result.folds.length, 3);
  assert.deepEqual(result.folds.map(x => x.signalStartIndex), [50, 153, 256]);
  assert.deepEqual(result.folds.map(x => x.signalEndIndexExclusive), [150, 253, 356]);
  assert.deepEqual(result.folds.map(x => x.evaluationEndIndexExclusive), [153, 256, 359]);
  assert.ok(result.folds.every(fold => fold.comparison.length === 2));
  assert.ok(result.folds.every(fold => fold.comparison.every(row =>
    row.parameters.spread === 0.1 && row.parameters.slippage === 0.02 &&
    row.parameters.commissionPerUnit === 0.01
  )));
  assert.equal(result.researchOnly, true);
  assert.equal(result.productionEligible, false);
  assert.equal(result.protocol.incompleteFinalFoldDiscarded, true);
});

test("walk-forward refuses implicit zero-cost defaults", () => {
  const data = Array.from({ length: 200 }, (_, i) => ({
    open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i
  }));
  assert.throws(() => compareSignalSetsWalkForward(data, [
    { name: "A", signals: [] }
  ], { testBars: 100, warmupBars: 22 }), /coût broker explicite requis/);
});

test("uses observed entry and exit candle spreads instead of the fixed fallback", () => {
  const data = candles().map((bar, i) => ({ ...bar, spreadPrice: i === 1 ? 0.2 : 0.4 }));
  data[1].high = 103;
  const result = runSignalBacktest(data, [{ index: 0, direction: "BUY", targetDistance: 2.5 }], {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2,
    spread: 0.01, slippage: 0, commissionPerUnit: 0
  });
  assert.equal(result.history[0].entrySpreadPrice, 0.2);
  assert.equal(result.history[0].exitSpreadPrice, 0.4);
  assert.equal(result.history[0].entry, 100.6);
  assert.equal(result.history[0].exit, 102.9);
});

test("rejects negative or non-finite per-candle observed spreads", () => {
  const data = candles();
  data[1].spreadPrice = -0.01;
  assert.throws(() => runSignalBacktest(data, [], {
    spread: 0, slippage: 0, commissionPerUnit: 0
  }), /Spread historique invalide/);
});


test("sizes positions against stop distance plus round-trip execution costs", () => {
  const data = candles();
  const result = runSignalBacktest(data, [{ index: 0, direction: "BUY", stopDistance: 2, targetDistance: 2 }], {
    initialCapital: 1000, riskPerTrade: 1,
    spread: 0.2, slippage: 0.1, commissionPerUnit: 0.1
  });
  const trade = result.history[0];
  assert.equal(trade.estimatedRoundTripCostPerUnit, 0.5);
  assert.equal(trade.riskPerUnit, 2.5);
  assert.equal(trade.units, 4);
  assert.equal(Number((trade.units * trade.riskPerUnit).toFixed(8)), 10);
});

test("does not open new positions after capital is exhausted", () => {
  const data = [
    { open: 100, high: 101, low: 99, close: 100 },
    { open: 100, high: 101, low: 99, close: 100 },
    { open: 0, high: 0, low: 0, close: 0 },
    { open: 90, high: 91, low: 89, close: 90 },
    { open: 90, high: 91, low: 89, close: 90 }
  ];
  const result = runSignalBacktest(data, [
    { index: 0, direction: "BUY", stopDistance: 2, targetDistance: 2 },
    { index: 2, direction: "BUY", stopDistance: 2, targetDistance: 2 }
  ], {
    initialCapital: 100, riskPerTrade: 2, spread: 0, slippage: 0, commissionPerUnit: 0
  });
  assert.equal(result.trades, 1);
});
