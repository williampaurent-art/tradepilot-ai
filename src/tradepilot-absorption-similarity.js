const finite = (value) => Number.isFinite(value);
const wait = (reason, features = null) => Object.freeze({
  action: "WAIT",
  status: "SHADOW_ONLY",
  confluenceCount: 0,
  matchedPatterns: Object.freeze([]),
  tpDistance: 5,
  slDistance: 5,
  reason,
  ...(features ? { features: Object.freeze(features) } : {})
});

/** Research-only XAUUSD motifs. Matches are not calibrated probabilities. */
export function classifyAbsorptionSimilarity(features = {}) {
  const required = [
    "atr14_over_atr50", "rsi14", "close_location",
    "ema21_50_gap_atr", "candle_range_atr"
  ];
  if (!required.every((key) => finite(features[key]))) {
    return wait("missing_or_non_finite_features");
  }

  const closeInMiddle = features.close_location > 0.4 && features.close_location <= 0.6;
  const volatilityExhaustion = features.atr14_over_atr50 > 1.3 &&
    features.rsi14 > 30 && features.rsi14 <= 45 && closeInMiddle;
  const bearishAbsorption = features.ema21_50_gap_atr > -1 &&
    features.ema21_50_gap_atr <= -0.3 && closeInMiddle &&
    features.candle_range_atr > 1 && features.candle_range_atr <= 1.5;

  const matchedPatterns = [];
  if (volatilityExhaustion) matchedPatterns.push("VOLATILITY_EXHAUSTION");
  if (bearishAbsorption) matchedPatterns.push("BEARISH_ABSORPTION_REVERSAL");
  if (matchedPatterns.length === 0) return wait("no_recurrent_absorption_pattern", features);

  return Object.freeze({
    action: "BUY",
    status: "SHADOW_ONLY",
    confluenceCount: matchedPatterns.length,
    matchedPatterns: Object.freeze(matchedPatterns),
    tpDistance: 5,
    slDistance: 5,
    reason: "historical_absorption_similarity_match_not_a_probability",
    features: Object.freeze({ ...features })
  });
}

function ewm(values, period, alpha = 1 / period) {
  const out = new Array(values.length).fill(null);
  let current = null;
  let valid = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (!finite(value)) continue;
    current = current === null ? value : alpha * value + (1 - alpha) * current;
    valid += 1;
    if (valid >= period) out[i] = current;
  }
  return out;
}

const ema = (values, period) => ewm(values, period, 2 / (period + 1));

/** Requires 60 contiguous M1 bars and a completed UTC M5 boundary close. */
export function buildAbsorptionSimilaritySignal(bars = []) {
  if (!Array.isArray(bars) || bars.length < 60) {
    return wait("at_least_60_m1_bars_required");
  }
  const window = bars.slice(-60);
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

  const tr = window.map((bar, i) => {
    if (i === 0) return bar.h - bar.l;
    const previousClose = window[i - 1].c;
    return Math.max(bar.h - bar.l, Math.abs(bar.h - previousClose), Math.abs(bar.l - previousClose));
  });
  const atr14 = ewm(tr, 14)[59];
  const atr50 = ewm(tr, 50)[59];
  const closes = window.map((bar) => bar.c);
  const ema21 = ema(closes, 21)[59];
  const ema50 = ema(closes, 50)[59];

  const deltas = closes.map((close, i) => i === 0 ? null : close - closes[i - 1]);
  const gains = deltas.map((delta) => delta === null ? null : Math.max(0, delta));
  const losses = deltas.map((delta) => delta === null ? null : Math.max(0, -delta));
  const avgGain = ewm(gains, 14)[59];
  const avgLoss = ewm(losses, 14)[59];
  const rsi14 = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  const candleRange = last.h - last.l;
  if (![atr14, atr50, ema21, ema50, rsi14].every(finite) || atr14 <= 0 || atr50 <= 0 || candleRange <= 0) {
    return wait("indicator_warmup_or_zero_range");
  }

  return classifyAbsorptionSimilarity({
    atr14_over_atr50: atr14 / atr50,
    rsi14,
    close_location: (last.c - last.l) / candleRange,
    ema21_50_gap_atr: (ema21 - ema50) / atr14,
    candle_range_atr: candleRange / atr14
  });
}
