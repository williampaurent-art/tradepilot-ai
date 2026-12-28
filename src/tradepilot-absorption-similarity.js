const finite = (value) => Number.isFinite(value);

const wait = (reason, features = null) => Object.freeze({
  action: "WAIT",
  status: "SHADOW_ONLY",
  matchedPatterns: Object.freeze([]),
  tpDistance: 5,
  slDistance: 5,
  reason,
  ...(features ? { features: Object.freeze(features) } : {})
});

/**
 * Experimental XAUUSD volatility-exhaustion motif.
 * BUY gates reflect the prior research-selected pattern; SELL is a mirrored,
 * unvalidated hypothesis and is deliberately labelled separately.
 * Historical pattern match only; not a calibrated probability or live trade instruction.
 */
export function classifyAbsorptionSimilarity(features = {}) {
  const required = ["atr14_over_atr50", "rsi14", "close_location", "utc_hour", "return_15_atr"];
  if (!required.every((key) => finite(features[key]))) {
    return wait("missing_or_non_finite_features");
  }
  if (!Number.isInteger(features.utc_hour) || features.utc_hour < 13 || features.utc_hour >= 21) {
    return wait("outside_validated_utc_session", features);
  }

  const volatilityExpanded = features.atr14_over_atr50 > 1.3;
  const buyPressureBlock = features.return_15_atr <= -3;
  const sellPressureBlock = features.return_15_atr >= 3;
  const buyMatch = volatilityExpanded && !buyPressureBlock &&
    features.rsi14 > 30 && features.rsi14 <= 45 &&
    features.close_location > 0.4 && features.close_location <= 0.6;
  // SELL is a mirrored research hypothesis, not a historically validated edge.
  const sellMatch = volatilityExpanded && !sellPressureBlock &&
    features.rsi14 >= 55 && features.rsi14 < 70 &&
    features.close_location >= 0.4 && features.close_location < 0.6;

  if (buyMatch) return Object.freeze({
    action: "BUY", status: "SHADOW_ONLY",
    matchedPatterns: Object.freeze(["VOLATILITY_EXHAUSTION_BUY"]),
    tpDistance: 5, slDistance: 5,
    reason: "historical_buy_pattern_match_not_a_probability",
    evidenceClass: "BUY_PATTERN_RESEARCH",
    features: Object.freeze({ ...features })
  });
  if (sellMatch) return Object.freeze({
    action: "SELL", status: "SHADOW_ONLY",
    matchedPatterns: Object.freeze(["VOLATILITY_EXHAUSTION_SELL_MIRROR"]),
    tpDistance: 5, slDistance: 5,
    reason: "experimental_mirrored_sell_hypothesis_not_validated",
    evidenceClass: "EXPERIMENTAL_UNVALIDATED",
    features: Object.freeze({ ...features })
  });
  if (buyPressureBlock) return wait("strong_15m_sell_pressure_block", features);
  if (sellPressureBlock) return wait("strong_15m_buy_pressure_block", features);
  if (!volatilityExpanded) return wait("volatility_expansion_not_confirmed", features);
  return wait("no_volatility_exhaustion_match", features);
}
function ewm(values, period, alpha = 1 / period) {
  const out = new Array(values.length).fill(null);
  let current = null;
  let seed = [];
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (!finite(value)) {
      current = null;
      seed = [];
      continue;
    }
    if (current === null) {
      seed.push(value);
      if (seed.length === period) {
        current = seed.reduce((sum, item) => sum + item, 0) / period;
        out[i] = current;
      }
      continue;
    }
    current = alpha * value + (1 - alpha) * current;
    out[i] = current;
  }
  return out;
}

/** Requires 200 contiguous M1 bars; emits only after a completed UTC M5 candle. */
export function buildAbsorptionSimilaritySignal(bars = []) {
  if (!Array.isArray(bars) || bars.length < 200) {
    return wait("at_least_200_contiguous_m1_bars_required");
  }
  const window = bars.slice(-200);
  for (let i = 0; i < window.length; i += 1) {
    const bar = window[i];
    if (!bar || ![bar.ts, bar.o, bar.h, bar.l, bar.c].every(finite) ||
        bar.h < bar.l || bar.h < Math.max(bar.o, bar.c) || bar.l > Math.min(bar.o, bar.c)) {
      return wait("invalid_ohlc_or_timestamp");
    }
    if (i > 0 && bar.ts - window[i - 1].ts !== 60) {
      return wait("quote_gap_in_feature_window");
    }
  }

  const last = window[window.length - 1];
  if (last.ts % 300 !== 240) return wait("signal_requires_completed_utc_m5_bucket");
  const utcHour = new Date((last.ts + 60) * 1000).getUTCHours();
  if (utcHour < 13 || utcHour >= 21) return wait("outside_validated_utc_session");

  const tr = window.map((bar, i) => {
    if (i === 0) return bar.h - bar.l;
    const previousClose = window[i - 1].c;
    return Math.max(bar.h - bar.l, Math.abs(bar.h - previousClose), Math.abs(bar.l - previousClose));
  });
  const atr14 = ewm(tr, 14)[199];
  const atr50 = ewm(tr, 50)[199];

  const deltas = window.map((bar, i) => i === 0 ? null : bar.c - window[i - 1].c);
  const gains = deltas.map((delta) => delta === null ? null : Math.max(0, delta));
  const losses = deltas.map((delta) => delta === null ? null : Math.max(0, -delta));
  const avgGain = ewm(gains, 14)[199];
  const avgLoss = ewm(losses, 14)[199];
  const rsi14 = avgLoss === 0
    ? (avgGain === 0 ? 50 : 100)
    : 100 - 100 / (1 + avgGain / avgLoss);

  const candleRange = last.h - last.l;
  if (![atr14, atr50, rsi14].every(finite) || atr14 <= 0 || atr50 <= 0 || candleRange <= 0) {
    return wait("indicator_warmup_or_zero_range");
  }

  const return15Atr = (last.c - window[184].c) / atr14;
  return classifyAbsorptionSimilarity({
    atr14_over_atr50: atr14 / atr50,
    rsi14,
    close_location: (last.c - last.l) / candleRange,
    utc_hour: utcHour,
    return_15_atr: return15Atr
  });
}
