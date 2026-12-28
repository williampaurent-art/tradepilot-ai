import test from "node:test";
import assert from "node:assert/strict";
import { classifyOracleRegime, oracleRegimeAllowsDirection } from "../src/tradepilot-oracle-regime.js";

const base = {
  ema9_21_gap_atr: 0.55, ema21_50_gap_atr: 0.42,
  atr14_over_atr50: 1.05, return_15_atr: 0.8, return_30_atr: 1.2,
  realized_volatility_30: 0.001, m5_trend: 0.7, m15_trend: 0.5,
  candle_range_atr: 0.7
};

test("missing or non-finite features fail closed", () => {
  assert.equal(classifyOracleRegime({}).regime, "UNKNOWN");
  assert.equal(classifyOracleRegime({...base, m5_trend: NaN}).allowDirectionalSetup, false);
});

test("aligned persistent trend is classified TREND and direction checked", () => {
  const r = classifyOracleRegime(base);
  assert.equal(r.regime, "TREND");
  assert.equal(oracleRegimeAllowsDirection(r, "BUY", base), true);
  assert.equal(oracleRegimeAllowsDirection(r, "SELL", base), false);
});

test("extreme volatility blocks directional setups", () => {
  const r = classifyOracleRegime({...base, atr14_over_atr50: 2.4});
  assert.equal(r.regime, "CHAOTIC");
  assert.equal(r.allowDirectionalSetup, false);
});

test("volatility expansion needs M5/M15 alignment", () => {
  const aligned = classifyOracleRegime({...base, atr14_over_atr50: 1.6, candle_range_atr: 1.1});
  const mixed = classifyOracleRegime({...base, atr14_over_atr50: 1.6, candle_range_atr: 1.1, m15_trend: -0.5});
  assert.equal(aligned.regime, "EXPANSION");
  assert.equal(aligned.allowDirectionalSetup, true);
  assert.equal(mixed.allowDirectionalSetup, false);
});

test("compression and transition are fail-closed", () => {
  assert.equal(classifyOracleRegime({...base, atr14_over_atr50: 0.65}).allowDirectionalSetup, false);
  assert.equal(classifyOracleRegime({...base, ema9_21_gap_atr: 0.02, ema21_50_gap_atr: 0.01, return_15_atr: 0.01, return_30_atr: 0.02, m5_trend: -0.2}).allowDirectionalSetup, false);
});
