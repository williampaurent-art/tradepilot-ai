const finite = Number.isFinite;
const currentTime = bar => bar.ts + 60;

const wait = (reason, features = {}) => Object.freeze({
  action: "WAIT",
  status: "SHADOW_ONLY",
  strategyVersion: "predator-multi-setup-challenger-v1",
  matchedPatterns: Object.freeze([]),
  tpDistance: 5,
  slDistance: 5,
  reason,
  features: Object.freeze(features)
});

function ema(values, period) {
  if (values.length < period) return null;
  let value = values.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) value = alpha * values[i] + (1 - alpha) * value;
  return value;
}

function rsi(values, period = 14) {
  if (values.length <= period) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const delta = values[i] - values[i - 1];
    gain += Math.max(0, delta);
    loss += Math.max(0, -delta);
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < values.length; i += 1) {
    const delta = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(0, delta)) / period;
    loss = (loss * (period - 1) + Math.max(0, -delta)) / period;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

function atr(bars, period) {
  if (bars.length <= period) return null;
  const ranges = bars.slice(1).map((bar, i) => Math.max(
    bar.h - bar.l,
    Math.abs(bar.h - bars[i].c),
    Math.abs(bar.l - bars[i].c)
  ));
  const recent = ranges.slice(-period);
  return recent.reduce((sum, value) => sum + value, 0) / recent.length;
}

function completedCandles(bars, minutes) {
  const seconds = minutes * 60;
  const grouped = new Map();
  for (const bar of bars) {
    const bucket = Math.floor(bar.ts / seconds) * seconds;
    const item = grouped.get(bucket) ?? { ts: bucket, o: bar.o, h: bar.h, l: bar.l, c: bar.c, lastTs: bar.ts };
    item.h = Math.max(item.h, bar.h);
    item.l = Math.min(item.l, bar.l);
    item.c = bar.c;
    item.lastTs = bar.ts;
    grouped.set(bucket, item);
  }
  return [...grouped.values()]
    .filter(item => item.lastTs === item.ts + seconds - 60)
    .map(({ lastTs, ...bar }) => bar);
}

function normalizeHigherTimeframeBars(bars, minutes) {
  if (!Array.isArray(bars)) return [];
  const step = minutes * 60;
  const valid = bars.map(bar => ({
    ts: Number(bar?.ts), o: Number(bar?.o), h: Number(bar?.h), l: Number(bar?.l), c: Number(bar?.c)
  }));
  let contiguous = [];
  for (const bar of valid) {
    if (!Object.values(bar).every(finite) || !Number.isInteger(bar.ts) || bar.ts % step !== 0 ||
        bar.h < Math.max(bar.o, bar.c, bar.l) || bar.l > Math.min(bar.o, bar.c, bar.h)) {
      contiguous = [];
      continue;
    }
    if (contiguous.length && bar.ts !== contiguous.at(-1).ts + step) contiguous = [];
    contiguous.push(bar);
  }
  return contiguous;
}

function bollinger(values, period = 20, deviations = 2) {
  if (values.length < period) return null;
  const sample = values.slice(-period);
  const mean = sample.reduce((sum, value) => sum + value, 0) / period;
  const variance = sample.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
  const sigma = Math.sqrt(variance);
  return { middle: mean, upper: mean + deviations * sigma, lower: mean - deviations * sigma };
}

/**
 * Multi-setup challenger. M1 trigger, completed M5 confirmation and completed
 * M15 regime. Research/shadow only: thresholds are candidates, not calibrated
 * probabilities or live trade instructions.
 */
export function buildPredatorMultiSetupSignal(bars = [], higherTimeframes = {}) {
  // 200 M1 candles are enough for the longest M1 feature (EMA50/MACD warmup).
  // M5 and M15 confirmations are fetched from their own deeper rolling windows.
  if (!Array.isArray(bars) || bars.length < 200) return wait("at_least_200_m1_bars_required");
  const window = bars.slice(-Math.min(360, bars.length));
  for (let i = 0; i < window.length; i += 1) {
    const bar = window[i];
    if (!bar || ![bar.ts, bar.o, bar.h, bar.l, bar.c].every(finite) ||
        bar.h < bar.l || bar.h < Math.max(bar.o, bar.c) || bar.l > Math.min(bar.o, bar.c)) {
      return wait("invalid_ohlc_or_timestamp");
    }
    if (i > 0 && bar.ts - window[i - 1].ts !== 60) return wait("quote_gap_in_feature_window");
  }

  const m5 = Array.isArray(higherTimeframes?.m5Bars)
    ? normalizeHigherTimeframeBars(higherTimeframes.m5Bars, 5)
    : completedCandles(window, 5);
  const m15 = Array.isArray(higherTimeframes?.m15Bars)
    ? normalizeHigherTimeframeBars(higherTimeframes.m15Bars, 15)
    : completedCandles(window, 15);
  if (m5.length < 25 || m15.length < 21) return wait("higher_timeframe_warmup_incomplete");
  const latestM1End = currentTime(window.at(-1));
  if (m5.at(-1).ts + 300 > latestM1End || m15.at(-1).ts + 900 > latestM1End) {
    return wait("higher_timeframe_candle_not_closed");
  }

  const closes = window.map(bar => bar.c);
  const previousCloses = closes.slice(0, -1);
  const current = window.at(-1);
  const previous = window.at(-2);
  const m5Closes = m5.map(bar => bar.c);
  const m15Closes = m15.map(bar => bar.c);

  const m1Ema9 = ema(closes, 9);
  const m1Ema21 = ema(closes, 21);
  const previousEma9 = ema(previousCloses, 9);
  const m1Ema50 = ema(closes, 50);
  const m5Ema9 = ema(m5Closes, 9);
  const m5Ema21 = ema(m5Closes, 21);
  const m15Ema9 = ema(m15Closes, 9);
  const m15Ema20 = ema(m15Closes, 20);
  const atr14 = atr(window, 14);
  const atr50 = atr(window, 50);
  const rsi14 = rsi(closes, 14);
  const macdLine = ema(closes, 12) - ema(closes, 26);
  const macdHistory = [];
  for (let i = 25; i < closes.length; i += 1) {
    macdHistory.push(ema(closes.slice(0, i + 1), 12) - ema(closes.slice(0, i + 1), 26));
  }
  const macdSignal = ema(macdHistory, 9);
  const macdHistogram = macdLine - macdSignal;
  const bands = bollinger(closes, 20);
  const previousBands = bollinger(closes.slice(0, -1), 20);
  if (![m1Ema9,m1Ema21,previousEma9,m1Ema50,m5Ema9,m5Ema21,m15Ema9,m15Ema20,atr14,atr50,rsi14,macdHistogram].every(finite) ||
      !bands || !previousBands || atr14 <= 0 || atr50 <= 0 || current.h <= current.l) {
    return wait("indicator_warmup_or_zero_range");
  }

  const closeLocation = (current.c - current.l) / (current.h - current.l);
  const atrRatio = atr14 / atr50;
  const m15Bull = m15Ema9 > m15Ema20;
  const m15Bear = m15Ema9 < m15Ema20;
  const m5Bull = m5Ema9 > m5Ema21;
  const m5Bear = m5Ema9 < m5Ema21;
  const m1Bull = m1Ema9 > m1Ema21 && m1Ema21 > m1Ema50;
  const m1Bear = m1Ema9 < m1Ema21 && m1Ema21 < m1Ema50;
  const volatilityUsable = atrRatio >= 0.65 && atrRatio <= 2.5;

  const priorHigh = Math.max(...window.slice(-21, -1).map(bar => bar.h));
  const priorLow = Math.min(...window.slice(-21, -1).map(bar => bar.l));
  const pullbackBuy = m15Bull && m5Bull && m1Bull &&
    previous.c <= previousEma9 && current.c > m1Ema9 &&
    current.c > current.o && closeLocation >= 0.6 &&
    rsi14 >= 48 && rsi14 <= 72 && macdHistogram > 0 && volatilityUsable;
  const pullbackSell = m15Bear && m5Bear && m1Bear &&
    previous.c >= previousEma9 && current.c < m1Ema9 &&
    current.c < current.o && closeLocation <= 0.4 &&
    rsi14 >= 28 && rsi14 <= 52 && macdHistogram < 0 && volatilityUsable;
  const breakoutBuy = m15Bull && m5Bull && m1Ema9 > m1Ema21 &&
    current.c > priorHigh && current.c > current.o &&
    rsi14 >= 52 && rsi14 <= 78 && macdHistogram > 0 && volatilityUsable;
  const breakoutSell = m15Bear && m5Bear && m1Ema9 < m1Ema21 &&
    current.c < priorLow && current.c < current.o &&
    rsi14 >= 22 && rsi14 <= 48 && macdHistogram < 0 && volatilityUsable;

  const m15Atr = atr(m15, 14);
  const m15Neutral = finite(m15Atr) && m15Atr > 0 &&
    Math.abs(m15Ema9 - m15Ema20) / m15Atr <= 0.2;
  const rangeBuy = m15Neutral && previous.c < previousBands.lower &&
    current.c > bands.lower && rsi14 < 38 && current.c > current.o && volatilityUsable;
  const rangeSell = m15Neutral && previous.c > previousBands.upper &&
    current.c < bands.upper && rsi14 > 62 && current.c < current.o && volatilityUsable;

  const buyPatterns = [];
  const sellPatterns = [];
  if (pullbackBuy) buyPatterns.push("M1_PULLBACK_RECLAIM");
  if (breakoutBuy) buyPatterns.push("M1_RANGE_BREAKOUT");
  if (rangeBuy) buyPatterns.push("M15_RANGE_REVERSION");
  if (pullbackSell) sellPatterns.push("M1_PULLBACK_REJECT");
  if (breakoutSell) sellPatterns.push("M1_RANGE_BREAKDOWN");
  if (rangeSell) sellPatterns.push("M15_RANGE_REVERSION");

  const features = {
    rsi14: Number(rsi14.toFixed(2)),
    atr14_over_atr50: Number(atrRatio.toFixed(3)),
    macdHistogram: Number(macdHistogram.toFixed(6)),
    closeLocation: Number(closeLocation.toFixed(3)),
    m5Bull, m5Bear, m15Bull, m15Bear, m15Neutral
  };
  if (buyPatterns.length && !sellPatterns.length) return Object.freeze({
    action: "BUY", status: "SHADOW_ONLY", strategyVersion: "predator-multi-setup-challenger-v1",
    matchedPatterns: Object.freeze(buyPatterns), tpDistance: 5, slDistance: 5,
    reason: "multi_timeframe_setup_candidate_not_a_probability", features: Object.freeze(features)
  });
  if (sellPatterns.length && !buyPatterns.length) return Object.freeze({
    action: "SELL", status: "SHADOW_ONLY", strategyVersion: "predator-multi-setup-challenger-v1",
    matchedPatterns: Object.freeze(sellPatterns), tpDistance: 5, slDistance: 5,
    reason: "multi_timeframe_setup_candidate_not_a_probability", features: Object.freeze(features)
  });
  if (buyPatterns.length && sellPatterns.length) return wait("conflicting_setup_families", features);
  return wait("no_multi_setup_confirmation", features);
}
