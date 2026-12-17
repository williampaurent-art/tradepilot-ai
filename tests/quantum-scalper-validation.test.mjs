import test from "node:test";
import assert from "node:assert/strict";
import { evaluateQuantumTradeOutcome, summarizeQuantumOutcomes } from "../src/quantum-scalper-validation.js";

const buy = { direction: "BUY", tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 } };
const sell = { direction: "SELL", tradePlan: { entry: 100, stopLoss: 110, takeProfit: 90 } };

test("records target hit as a win after the signal", () => {
  const result = evaluateQuantumTradeOutcome({ signal: buy, candles: [{ high: 111, low: 99, close: 109 }] });
  assert.equal(result.status, "WIN");
  assert.equal(result.exitReason, "TAKE_PROFIT");
  assert.equal(result.netR, 1);
});

test("records stop first when OHLC candle touches both stop and target", () => {
  const result = evaluateQuantumTradeOutcome({ signal: buy, candles: [{ high: 111, low: 89, close: 100 }] });
  assert.equal(result.status, "LOSS");
  assert.equal(result.exitReason, "STOP_LOSS");
  assert.equal(result.netR, -1);
});

test("handles short positions symmetrically", () => {
  const result = evaluateQuantumTradeOutcome({ signal: sell, candles: [{ high: 101, low: 89, close: 91 }] });
  assert.equal(result.status, "WIN");
  assert.equal(result.exitReason, "TAKE_PROFIT");
});

test("deducts round-trip costs from realized R", () => {
  const result = evaluateQuantumTradeOutcome({ signal: buy, candles: [{ high: 111, low: 99, close: 109 }], roundTripCost: 2 });
  assert.equal(result.netR, 0.8);
});

test("fills a long stop at the worse opening price after a downward gap", () => {
  const result = evaluateQuantumTradeOutcome({
    signal: buy, candles: [{ open: 85, high: 96, low: 84, close: 92 }]
  });
  assert.equal(result.status, "LOSS");
  assert.equal(result.exitReason, "STOP_LOSS");
  assert.equal(result.exitPrice, 85);
  assert.equal(result.netR, -1.5);
});

test("fills a short stop at the worse opening price after an upward gap", () => {
  const result = evaluateQuantumTradeOutcome({
    signal: sell, candles: [{ open: 115, high: 116, low: 104, close: 108 }]
  });
  assert.equal(result.status, "LOSS");
  assert.equal(result.exitPrice, 115);
  assert.equal(result.netR, -1.5);
});

test("does not worsen a stop fill when the candle opens on the safe side", () => {
  const result = evaluateQuantumTradeOutcome({
    signal: buy, candles: [{ open: 95, high: 96, low: 89, close: 92 }]
  });
  assert.equal(result.exitPrice, 90);
  assert.equal(result.netR, -1);
});

test("marks an unresolved horizon pending and a complete horizon expired", () => {
  assert.equal(evaluateQuantumTradeOutcome({ signal: buy, candles: [{ high: 105, low: 95, close: 101 }], maxBars: 2 }).status, "PENDING");
  const result = evaluateQuantumTradeOutcome({ signal: buy, candles: [{ high: 105, low: 95, close: 101 }, { high: 106, low: 96, close: 102 }], maxBars: 2 });
  assert.equal(result.status, "WIN");
  assert.equal(result.exitReason, "EXPIRED");
});

test("rejects malformed plans and summarizes net outcomes", () => {
  assert.equal(evaluateQuantumTradeOutcome({ signal: { direction: "BUY" }, candles: [] }).status, "INVALID");
  const summary = summarizeQuantumOutcomes([
    { status: "WIN", netR: 1 }, { status: "LOSS", netR: -1 }, { status: "PENDING" }
  ]);
  assert.equal(summary.sampleSize, 2);
  assert.equal(summary.empiricalWinRate, 50);
  assert.equal(summary.netR, 0);
  assert.equal(summary.pending, 1);
});

test("rejects a non-array future candle input without throwing", () => {
  const result = evaluateQuantumTradeOutcome({ signal: buy, candles: {} });
  assert.equal(result.status, "INVALID");
});

test("rejects malformed OHLC candles before scoring an outcome", () => {
  const missingClose = evaluateQuantumTradeOutcome({
    signal: buy, candles: [{ high: 105, low: 95 }]
  });
  assert.equal(missingClose.status, "INVALID");

  const impossibleOpen = evaluateQuantumTradeOutcome({
    signal: buy, candles: [{ open: 120, high: 111, low: 99, close: 105 }]
  });
  assert.equal(impossibleOpen.status, "INVALID");
});
