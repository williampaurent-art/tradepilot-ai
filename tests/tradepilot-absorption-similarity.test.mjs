import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAbsorptionSimilaritySignal,
  classifyAbsorptionSimilarity
} from "../src/tradepilot-absorption-similarity.js";

test("volatility exhaustion motif emits a shadow BUY only in the validated UTC window", () => {
  const result = classifyAbsorptionSimilarity({
    atr14_over_atr50: 1.45,
    rsi14: 38,
    close_location: 0.52,
    utc_hour: 14,
    return_15_atr: -1.2
  });
  assert.equal(result.action, "BUY");
  assert.equal(result.status, "SHADOW_ONLY");
  assert.deepEqual(result.matchedPatterns, ["VOLATILITY_EXHAUSTION"]);
  assert.equal(result.tpDistance, 5);
  assert.equal(result.slDistance, 5);
  assert.equal("probability" in result, false);
  assert.equal(classifyAbsorptionSimilarity({
    atr14_over_atr50: 1.45, rsi14: 38, close_location: 0.52,
    utc_hour: 13, return_15_atr: -1.2
  }).action, "BUY");
  assert.equal(classifyAbsorptionSimilarity({
    atr14_over_atr50: 1.45, rsi14: 38, close_location: 0.52,
    utc_hour: 21, return_15_atr: -1.2
  }).action, "WAIT");
});

test("strong 15-minute sell pressure blocks a countertrend BUY", () => {
  const result = classifyAbsorptionSimilarity({
    atr14_over_atr50: 1.45, rsi14: 38, close_location: 0.52,
    utc_hour: 14, return_15_atr: -3.4
  });
  assert.equal(result.action, "WAIT");
  assert.equal(result.reason, "strong_15m_sell_pressure_block");
});

test("other patterns and incomplete features remain WAIT", () => {
  assert.equal(classifyAbsorptionSimilarity({}).action, "WAIT");
  assert.equal(classifyAbsorptionSimilarity({
    atr14_over_atr50: 1, rsi14: 50, close_location: 0.9,
    utc_hour: 14, return_15_atr: -1
  }).action, "WAIT");
});

test("builder requires 200 contiguous bars and a completed M5 boundary", () => {
  const start = Date.UTC(2023, 10, 14, 10, 45, 0) / 1000;
  const bars = Array.from({ length: 200 }, (_, i) => ({
    ts: start + i * 60,
    o: 2000 + i * 0.01,
    h: 2000 + i * 0.01 + 0.2,
    l: 2000 + i * 0.01 - 0.2,
    c: 2000 + i * 0.01 + 0.05
  }));
  assert.equal(buildAbsorptionSimilaritySignal(bars.slice(0, 199)).reason,
    "at_least_200_contiguous_m1_bars_required");
  assert.equal(buildAbsorptionSimilaritySignal(bars).reason, "no_volatility_exhaustion_match");
  bars[20].ts += 60;
  assert.equal(buildAbsorptionSimilaritySignal(bars).reason, "quote_gap_in_feature_window");
});

test("builder refuses an unfinished M5 candle", () => {
  const start = Date.UTC(2023, 10, 14, 10, 45, 40) / 1000;
  const bars = Array.from({ length: 200 }, (_, i) => ({
    ts: start + i * 60,
    o: 2000 + i * 0.01,
    h: 2000 + i * 0.01 + 0.2,
    l: 2000 + i * 0.01 - 0.2,
    c: 2000 + i * 0.01 + 0.05
  }));
  assert.equal(buildAbsorptionSimilaritySignal(bars).reason,
    "signal_requires_completed_utc_m5_bucket");
});
