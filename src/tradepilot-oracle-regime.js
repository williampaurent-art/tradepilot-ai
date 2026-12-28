/**
 * TradePilot ORACLE regime classifier (research/shadow only).
 * Uses only completed-bar features supplied by the caller.
 * It classifies market conditions; it does not predict direction or issue orders.
 */
const finite = (x) => Number.isFinite(x);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

export function classifyOracleRegime(f = {}) {
  const required = [
    "ema9_21_gap_atr", "ema21_50_gap_atr", "atr14_over_atr50",
    "return_15_atr", "return_30_atr", "realized_volatility_30",
    "m5_trend", "m15_trend", "candle_range_atr"
  ];
  if (!required.every((k) => finite(f[k]))) {
    return Object.freeze({
      regime: "UNKNOWN", confidence: 0, allowDirectionalSetup: false,
      reason: "missing_or_non_finite_completed_bar_features"
    });
  }

  const aligned = Math.sign(f.m5_trend) !== 0 &&
    Math.sign(f.m5_trend) === Math.sign(f.m15_trend);
  const trendMagnitude = Math.min(1,
    (Math.abs(f.ema9_21_gap_atr) + Math.abs(f.ema21_50_gap_atr)) / 1.4);
  const persistence = Math.min(1,
    (Math.abs(f.return_15_atr) + Math.abs(f.return_30_atr)) / 3.0);
  const trendScore = clamp01(0.45 * trendMagnitude + 0.30 * persistence + 0.25 * (aligned ? 1 : 0));
  const volRatio = f.atr14_over_atr50;
  const expansion = volRatio >= 1.35 && f.candle_range_atr >= 0.8;
  const compression = volRatio <= 0.78;
  const chaotic = volRatio >= 2.2 || f.realized_volatility_30 >= 0.0025;

  if (chaotic) {
    return Object.freeze({regime:"CHAOTIC",confidence:clamp01((volRatio-1.5)/1.5),allowDirectionalSetup:false,reason:"extreme_volatility"});
  }
  if (expansion) {
    return Object.freeze({regime:"EXPANSION",confidence:clamp01((volRatio-1.1)/0.9),allowDirectionalSetup:aligned,reason:aligned?"volatility_expansion_with_mtf_alignment":"expansion_without_mtf_alignment"});
  }
  if (trendScore >= 0.62 && aligned && !compression) {
    return Object.freeze({regime:"TREND",confidence:trendScore,allowDirectionalSetup:true,reason:"trend_persistence_and_mtf_alignment"});
  }
  if (compression || trendScore < 0.30) {
    return Object.freeze({regime:"RANGE_COMPRESSION",confidence:clamp01(Math.max(1-trendScore, compression ? (0.78-volRatio)/0.4 : 0)),allowDirectionalSetup:false,reason:"weak_trend_or_low_volatility"});
  }
  return Object.freeze({regime:"TRANSITION",confidence:clamp01(1-Math.abs(trendScore-0.5)*1.5),allowDirectionalSetup:false,reason:"mixed_or_conflicting_context"});
}

export function oracleRegimeAllowsDirection(regimeResult, direction, features = {}) {
  if (!regimeResult || regimeResult.allowDirectionalSetup !== true) return false;
  if (direction !== "BUY" && direction !== "SELL") return false;
  const sign = Math.sign(features.m5_trend);
  return direction === "BUY" ? sign > 0 : sign < 0;
}
