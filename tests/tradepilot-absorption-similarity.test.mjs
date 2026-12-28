import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAbsorptionSimilaritySignal,
  classifyAbsorptionSimilarity
} from "../src/tradepilot-absorption-similarity.js";

test("volatility exhaustion motif emits a shadow BUY, not a probability", () => {
  const result = classifyAbsorptionSimilarity({
    atr14_over_atr50: 1.45,
    rsi14: 38,
    close_location: 0.52,
    ema21_50_gap_atr: 0.1,
    candle_range_atr: 1.2
  });
  assert.equal(result.action, "BUY");
  assert.equal(result.status, "SHADOW_ONLY");
  assert.deepEqual(result.matchedPatterns, ["VOLATILITY_EXHAUSTION"]);
  assert.equal(result.tpDistance, 5);
  assert.equal(result.slDistance, 5);
  assert.equal("probability" in result, false);
});

test("bearish absorption motif emits a shadow BUY", () => {
  const result = classifyAbsorptionSimilarity({
    atr14_over_atr50: 1,
    rsi14: 50,
    close_location: 0.55,
    ema21_50_gap_atr: -0.6,
    candle_range_atr: 1.2
  });
  assert.equal(result.action, "BUY");
  assert.deepEqual(result.matchedPatterns, ["BEARISH_ABSORPTION_REVERSAL"]);
});

test("unmatched or incomplete features stay WAIT", () => {
  assert.equal(classifyAbsorptionSimilarity({}).action, "WAIT");
  assert.equal(classifyAbsorptionSimilarity({
    atr14_over_atr50: 1, rsi14: 50, close_location: 0.9,
    ema21_50_gap_atr: 0, candle_range_atr: 0.5
  }).action, "WAIT");
});

test("bar builder refuses short, gapped, or non-M5-close data", () => {
  assert.equal(buildAbsorptionSimilaritySignal([]).action, "WAIT");
  const bars = Array.from({ length: 60 }, (_, i) => ({
    ts: 1_700_000_000 + i * 60,
    o: 2000 + i * 0.01,
    h: 2000 + i * 0.01 + 0.2,
    l: 2000 + i * 0.01 - 0.2,
    c: 2000 + i * 0.01 + 0.05
  }));
  assert.equal(buildAbsorptionSimilaritySignal(bars).reason, "signal_requires_completed_utc_m5_bucket");
  bars[20].ts += 60;
  assert.equal(buildAbsorptionSimilaritySignal(bars).reason, "quote_gap_in_feature_window");
});
