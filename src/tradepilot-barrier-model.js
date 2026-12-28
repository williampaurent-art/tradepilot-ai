/**
 * TradePilot Barrier Model feature extraction.
 *
 * Pure, causal feature builder for completed XAUUSD candles. This module does
 * not invent model weights and does not claim predictive accuracy. A separately
 * trained/calibrated artifact must supply coefficients before BUY/SELL scores
 * can be interpreted. No order execution is performed here.
 */

const finite = (value) => Number.isFinite(value);

function ema(values, period) {
  if (!Array.isArray(values) || values.length < period) return null;
  let value = values.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    value = values[i] * alpha + value * (1 - alpha);
  }
  return value;
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function stddev(values) {
  if (values.length < 2) return null;
  const avg = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - avg) ** 2)));
}

function trueRange(current, previous) {
  return Math.max(
    current.h - current.l,
    Math.abs(current.h - previous.c),
    Math.abs(current.l - previous.c),
  );
}

function assertBars(bars, minimum = 60) {
  if (!Array.isArray(bars) || bars.length < minimum) {
    throw new TypeError(`Expected at least ${minimum} completed M1 bars`);
  }
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    if (!bar || !['ts', 'o', 'h', 'l', 'c'].every((key) => finite(bar[key]))) {
      throw new TypeError(`Invalid OHLC bar at index ${i}`);
    }
    if (!(bar.h >= Math.max(bar.o, bar.c) && bar.l <= Math.min(bar.o, bar.c) && bar.h >= bar.l)) {
      throw new TypeError(`Inconsistent OHLC bar at index ${i}`);
    }
    if (i > 0 && bar.ts - bars[i - 1].ts !== 60) {
      throw new TypeError('M1 input must be strictly contiguous; split at quote gaps');
    }
  }
}

/**
 * Features at the close of the final supplied M1 candle.
 * Caller must supply only completed candles and only fully closed M5/M15 bars.
 * MTF inputs use { close, emaFast, emaSlow, ts } and must be aligned/closed.
 */
export function buildBarrierFeatures({ m1, m5 = [], m15 = [], spread = null }) {
  assertBars(m1);
  const closes = m1.map((bar) => bar.c);
  const ranges = m1.slice(1).map((bar, i) => trueRange(bar, m1[i]));
  const atr14 = mean(ranges.slice(-14));
  const atr50 = mean(ranges.slice(-50));
  const ema9 = ema(closes.slice(-50), 9);
  const ema21 = ema(closes.slice(-50), 21);
  const ema50 = ema(closes.slice(-50), 50);
  const last = m1.at(-1);
  const prior = m1.at(-2);
  const candleRange = Math.max(last.h - last.l, 1e-9);
  const body = last.c - last.o;
  const returns = [];
  for (let i = Math.max(1, m1.length - 30); i < m1.length; i += 1) {
    returns.push((closes[i] - closes[i - 1]) / Math.max(Math.abs(closes[i - 1]), 1e-9));
  }
  const volatility = stddev(returns);
  const high20 = Math.max(...m1.slice(-21, -1).map((bar) => bar.h));
  const low20 = Math.min(...m1.slice(-21, -1).map((bar) => bar.l));
  const m5Last = m5.at(-1);
  const m15Last = m15.at(-1);
  const validMtf = (bar, duration) => bar && finite(bar.ts) &&
    finite(bar.close) && finite(bar.emaFast) && finite(bar.emaSlow) &&
    bar.ts + duration <= last.ts + 60;

  const values = {
    m1_ema9_gap_atr: (last.c - ema9) / Math.max(atr14, 1e-9),
    m1_ema21_gap_atr: (last.c - ema21) / Math.max(atr14, 1e-9),
    m1_ema50_gap_atr: (last.c - ema50) / Math.max(atr14, 1e-9),
    ema9_21_gap_atr: (ema9 - ema21) / Math.max(atr14, 1e-9),
    ema21_50_gap_atr: (ema21 - ema50) / Math.max(atr14, 1e-9),
    atr14_over_atr50: atr14 / Math.max(atr50, 1e-9),
    candle_body_atr: body / Math.max(atr14, 1e-9),
    candle_range_atr: candleRange / Math.max(atr14, 1e-9),
    close_location: (last.c - last.l) / candleRange,
    upper_wick_ratio: (last.h - Math.max(last.o, last.c)) / candleRange,
    lower_wick_ratio: (Math.min(last.o, last.c) - last.l) / candleRange,
    return_5_atr: (last.c - m1.at(-6).c) / Math.max(atr14, 1e-9),
    return_15_atr: (last.c - m1.at(-16).c) / Math.max(atr14, 1e-9),
    return_30_atr: (last.c - m1.at(-31).c) / Math.max(atr14, 1e-9),
    realized_volatility_30: volatility,
    distance_to_high20_atr: (high20 - last.c) / Math.max(atr14, 1e-9),
    distance_to_low20_atr: (last.c - low20) / Math.max(atr14, 1e-9),
    previous_bar_return_atr: (prior.c - prior.o) / Math.max(atr14, 1e-9),
    spread_over_atr: finite(spread) ? spread / Math.max(atr14, 1e-9) : null,
    m5_trend: validMtf(m5Last, 300) ? Math.sign(m5Last.emaFast - m5Last.emaSlow) : null,
    m15_trend: validMtf(m15Last, 900) ? Math.sign(m15Last.emaFast - m15Last.emaSlow) : null,
  };

  if (Object.values(values).some((value) => value !== null && !finite(value))) {
    throw new TypeError('Non-finite feature generated');
  }
  return Object.freeze(values);
}

/**
 * Scores one side with an externally trained logistic model.
 * model = { version, features: string[], buy: { intercept, coefficients },
 *           sell: { intercept, coefficients }, calibration: { buy, sell } }
 * Calibration uses temperature only; production use requires a separately
 * validated calibration artifact and explicit minimum-edge policy.
 */
export function scoreBarrierModel(features, model) {
  if (!features || !model || !Array.isArray(model.features) ||
      !model.buy || !model.sell || !model.calibration) {
    throw new TypeError('A trained model artifact is required');
  }
  const logit = (side) => {
    const coefficients = side.coefficients;
    if (!coefficients || !finite(side.intercept)) throw new TypeError('Invalid model coefficients');
    return model.features.reduce((sum, name) => {
      const weight = coefficients[name];
      const value = features[name];
      if (!finite(weight) || !finite(value)) throw new TypeError(`Missing model feature: ${name}`);
      return sum + weight * value;
    }, side.intercept);
  };
  const probability = (value, temperature) => {
    if (!finite(temperature) || temperature <= 0) throw new TypeError('Invalid calibration temperature');
    const z = Math.max(-35, Math.min(35, value / temperature));
    return 1 / (1 + Math.exp(-z));
  };
  return Object.freeze({
    version: model.version ?? 'unversioned',
    buy: probability(logit(model.buy), model.calibration.buy),
    sell: probability(logit(model.sell), model.calibration.sell),
    action: 'WAIT',
  });
}
