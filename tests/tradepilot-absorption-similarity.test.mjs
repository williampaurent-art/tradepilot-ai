import test from "node:test";
import assert from "node:assert/strict";
import { classifyAbsorptionSimilarity } from "../src/tradepilot-absorption-similarity.js";

const base = {
  atr14_over_atr50: 1.4,
  rsi14: 62,
  close_location: 0.5,
  utc_hour: 15,
  return_15_atr: 1
};

test("mirrored SELL hypothesis is explicitly labelled unvalidated", () => {
  const result = classifyAbsorptionSimilarity(base);
  assert.equal(result.action, "SELL");
  assert.equal(result.status, "SHADOW_ONLY");
  assert.equal(result.evidenceClass, "EXPERIMENTAL_UNVALIDATED");
  assert.equal(result.tpDistance, 5);
  assert.equal(result.slDistance, 5);
});

test("SELL hypothesis is vetoed after an extreme positive 15-minute move", () => {
  const result = classifyAbsorptionSimilarity({ ...base, return_15_atr: 3 });
  assert.equal(result.action, "WAIT");
  assert.equal(result.reason, "strong_15m_buy_pressure_block");
});

test("BUY candidate retains its original research classification", () => {
  const result = classifyAbsorptionSimilarity({
    ...base, rsi14: 40, close_location: 0.5, return_15_atr: -0.5
  });
  assert.equal(result.action, "BUY");
  assert.equal(result.evidenceClass, "BUY_PATTERN_RESEARCH");
});
