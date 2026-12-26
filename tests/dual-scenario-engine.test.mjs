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
  assert.ok(result.calibrationLastWindowEndIndex < result.validationFirstWindowStartIndex,
    "calibration replay candles must finish before validation starts");
});

test("excludes candles where TP and SL are both touched", () => {
  const data = Array.from({ length: 60 }, (_, i) => ({
    open: 100, high: i ? 102 : 100.1, low: i ? 98 : 99.9, close: 100
  }));
  const result = evaluateDualScenarios({
    candles: data, stopDistance: 1, targetDistance: 1, horizon: 1,
    minimumSamples: 1
  });
  assert.ok(result.buy.ambiguous > 0);
  assert.ok(result.sell.ambiguous > 0);
  assert.equal(result.selected, "NONE");
});

test("does not describe historical hit rate as calibrated probability", () => {
  const result = evaluateDualScenarios({
    candles: candles(Array.from({ length: 50 }, (_, i) => 100 + i), 0.01),
    stopDistance: 0.5, targetDistance: 0.5, horizon: 2,
    minimumSamples: 5
  });
  assert.match(result.probabilityDisclaimer, /non des probabilités prédictives calibrées/);
});

test("blocks a historically selected side after a strong opposite live M1 impulse", () => {
  const history = Array.from({ length: 160 }, (_, i) => 100 + i * 0.8);
  const recentReversal = Array.from({ length: 20 }, (_, i) => history.at(-1) - (i + 1) * 0.9);
  const data = candles([...history, ...recentReversal], 0.03);
  const result = evaluateDualScenarios({
    candles: data, stopDistance: 0.5, targetDistance: 0.5,
    horizon: 20, minimumSamples: 20, minimumWinRate: 55, minimumEdgePoints: 8
  });
  assert.equal(result.currentContext.direction, "SELL");
  assert.ok(result.currentContext.impulseAtr >= 1.25);
  assert.equal(result.selected, "NONE");
  assert.ok(result.reasons.some(reason => reason.includes("opposée")));
});

test("blocks new entries during an exceptional latest M1 volatility shock", () => {
  const data = candles(Array.from({ length: 160 }, (_, i) => 100 + i * 0.8), 0.03);
  const last = data[data.length - 1];
  last.high += 8;
  last.low -= 8;
  const result = evaluateDualScenarios({
    candles: data, stopDistance: 0.5, targetDistance: 0.5,
    horizon: 20, minimumSamples: 20, minimumWinRate: 55, minimumEdgePoints: 8
  });
  assert.ok(result.currentContext.shockRatio >= 2.5);
  assert.equal(result.selected, "NONE");
  assert.ok(result.reasons.some(reason => reason.includes("Choc de volatilité")));
});
