import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDualScenarios } from "../src/dual-scenario-engine.js";

const candles = (closes, wick = 0.2) => closes.map((close, i) => ({
  open: i ? closes[i - 1] : close,
  high: Math.max(close, i ? closes[i - 1] : close) + wick,
  low: Math.min(close, i ? closes[i - 1] : close) - wick,
  close
}));

test("returns insufficient data without enough M1 history", () => {
  const result = evaluateDualScenarios({ candles: candles([100, 101, 102]), stopDistance: 1, targetDistance: 1, horizon: 2 });
  assert.equal(result.status, "INSUFFICIENT_DATA");
  assert.equal(result.selected, "NONE");
});

test("replays both sides on the same historical windows", () => {
  const rising = candles(Array.from({ length: 80 }, (_, i) => 100 + i * 0.8), 0.05);
  const result = evaluateDualScenarios({
    candles: rising, stopDistance: 0.5, targetDistance: 0.5,
    horizon: 3, minimumSamples: 10, minimumWinRate: 55, minimumEdgePoints: 8
  });
  assert.equal(result.buy.samples > 10, true);
  assert.equal(result.sell.samples > 10, true);
  assert.equal(result.selected, "BUY");
  assert.equal(result.status, "EDGE_FOUND");
});

test("excludes candles where TP and SL are both touched", () => {
  const data = [
    {open:100,high:100.1,low:99.9,close:100},
    {open:100,high:102,low:98,close:100},
    {open:100,high:100.1,low:99.9,close:100},
    {open:100,high:100.1,low:99.9,close:100}
  ];
  const result = evaluateDualScenarios({
    candles: data, stopDistance: 1, targetDistance: 1, horizon: 1,
    minimumSamples: 1
  });
  assert.equal(result.buy.ambiguous, 1);
  assert.equal(result.sell.ambiguous, 1);
  assert.equal(result.selected, "NONE");
});

test("does not describe historical hit rate as calibrated probability", () => {
  const result = evaluateDualScenarios({
    candles: candles(Array.from({ length: 50 }, (_, i) => 100 + i), 0.01),
    stopDistance: 0.5, targetDistance: 0.5, horizon: 2,
    minimumSamples: 5
  });
  assert.match(result.probabilityDisclaimer, /pas une probabilité prédictive garantie/);
});
