function signal(index, direction, atr, name, stopAtrMultiple, rewardRisk) {
  const stopDistance = atr * stopAtrMultiple;
  return {
    index, direction, indicator: name, stopDistance,
    targetDistance: stopDistance * rewardRisk
  };
}


function buildEmaSeries(values, period) {
  const output = Array(values.length).fill(null);
  if (values.length < period) return output;
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  output[period - 1] = value;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    value = alpha * values[i] + (1 - alpha) * value;
    output[i] = value;
  }
  return output;
}
function buildRsi14Series(values) {
  const output = Array(values.length).fill(null);
  if (values.length < 15) return output;
  let gains = 0, losses = 0;
  for (let i = 1; i <= 14; i++) {
    const delta = values[i] - values[i - 1];
    gains += Math.max(0, delta); losses += Math.max(0, -delta);
  }
  let avgGain = gains / 14, avgLoss = losses / 14;
  output[14] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = 15; i < values.length; i++) {
    const delta = values[i] - values[i - 1];
    avgGain = (avgGain * 13 + Math.max(0, delta)) / 14;
    avgLoss = (avgLoss * 13 + Math.max(0, -delta)) / 14;
    output[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return output;
}
function buildAtr14Series(candles) {
  const output = Array(candles.length).fill(null);
  if (candles.length < 15) return output;
  let seed = 0;
  for (let i = 1; i <= 14; i++) {
    const pc = candles[i - 1].close;
    seed += Math.max(candles[i].high - candles[i].low,
      Math.abs(candles[i].high - pc), Math.abs(candles[i].low - pc));
  }
  let value = seed / 14; output[14] = value;
  for (let i = 15; i < candles.length; i++) {
    const pc = candles[i - 1].close;
    const tr = Math.max(candles[i].high - candles[i].low,
      Math.abs(candles[i].high - pc), Math.abs(candles[i].low - pc));
    value = (value * 13 + tr) / 14; output[i] = value;
  }
  return output;
}

function assertBars(candles) {
  if (!Array.isArray(candles) || candles.length < 30) throw new Error("Au moins 30 bougies clôturées sont nécessaires.");
  let previous = -Infinity;
  for (const [i, c] of candles.entries()) {
    if (!c || !Number.isFinite(c.timestamp) || c.timestamp <= previous ||
        ![c.open, c.high, c.low, c.close].every(Number.isFinite) ||
        c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.high < c.low ||
        c.isOpen === true) throw new Error("Historique invalide ou bougie ouverte à l'index " + i);
    previous = c.timestamp;
  }
}

/**
 * Standalone, causal baselines. A signal is timestamped at the completed bar close;
 * runSignalBacktest enters at the next bar open. No candidate uses future candles.
 * These are research definitions, not claims that the published indicator is profitable.
 */

export function buildStandaloneIndicatorCandidates(candles, options = {}) {
  assertBars(candles);
  const stopAtrMultiple = options.stopAtrMultiple ?? 1.2;
  const rewardRisk = options.rewardRisk ?? 1.5;
  if (![stopAtrMultiple, rewardRisk].every(Number.isFinite) || stopAtrMultiple <= 0 || rewardRisk <= 0) {
    throw new Error("Paramètres de risque invalides.");
  }
  const closes = candles.map(c => c.close);
  const ema9 = buildEmaSeries(closes, 9), ema20 = buildEmaSeries(closes, 20), ema21 = buildEmaSeries(closes, 21);
  const rsi = buildRsi14Series(closes), atr = buildAtr14Series(candles);
  const sets = {
    "EMA9/21 + RSI14 crossback": [],
    "ATR Channel Flip EMA20": [],
    "Bollinger/Keltner Squeeze Release": []
  };
  const bandsAt = index => {
    if (index < 19) return null;
    const window = closes.slice(index - 19, index + 1);
    const mean = window.reduce((a, b) => a + b, 0) / 20;
    const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 20;
    const sd = Math.sqrt(variance);
    return { upper: mean + 2 * sd, lower: mean - 2 * sd };
  };
  for (let i = 29; i < candles.length - 1; i++) {
    const volatility = atr[i];
    if (!Number.isFinite(volatility) || volatility <= 0) continue;
    if ([ema9[i], ema9[i - 1], ema21[i], rsi[i], rsi[i - 1]].every(Number.isFinite)) {
      if (ema9[i] > ema21[i] && candles[i - 1].close <= ema9[i - 1] && candles[i].close > ema9[i] && rsi[i] > 50 && rsi[i - 1] <= 50) {
        sets["EMA9/21 + RSI14 crossback"].push(signal(i, "BUY", volatility, "EMA9/21 + RSI14 crossback", stopAtrMultiple, rewardRisk));
      } else if (ema9[i] < ema21[i] && candles[i - 1].close >= ema9[i - 1] && candles[i].close < ema9[i] && rsi[i] < 50 && rsi[i - 1] >= 50) {
        sets["EMA9/21 + RSI14 crossback"].push(signal(i, "SELL", volatility, "EMA9/21 + RSI14 crossback", stopAtrMultiple, rewardRisk));
      }
    }
    if (Number.isFinite(ema20[i]) && Number.isFinite(ema20[i - 1]) &&
        Number.isFinite(atr[i - 1]) && atr[i - 1] > 0) {
      const upper = ema20[i] + 1.5 * volatility, lower = ema20[i] - 1.5 * volatility;
      const prevUpper = ema20[i - 1] + 1.5 * atr[i - 1], prevLower = ema20[i - 1] - 1.5 * atr[i - 1];
      if (candles[i - 1].close <= prevUpper && candles[i].close > upper) {
        sets["ATR Channel Flip EMA20"].push(signal(i, "BUY", volatility, "ATR Channel Flip EMA20", stopAtrMultiple, rewardRisk));
      } else if (candles[i - 1].close >= prevLower && candles[i].close < lower) {
        sets["ATR Channel Flip EMA20"].push(signal(i, "SELL", volatility, "ATR Channel Flip EMA20", stopAtrMultiple, rewardRisk));
      }
    }
    const bb = bandsAt(i), prevBb = bandsAt(i - 1);
    if (bb && prevBb && Number.isFinite(ema20[i]) && Number.isFinite(ema20[i - 1]) &&
        Number.isFinite(atr[i - 1]) && atr[i - 1] > 0) {
      const wasSqueezed = prevBb.upper < ema20[i - 1] + 1.5 * atr[i - 1] &&
        prevBb.lower > ema20[i - 1] - 1.5 * atr[i - 1];
      const released = !(bb.upper < ema20[i] + 1.5 * volatility &&
        bb.lower > ema20[i] - 1.5 * volatility);
      if (wasSqueezed && released) {
        const direction = candles[i].close >= ema20[i] ? "BUY" : "SELL";
        sets["Bollinger/Keltner Squeeze Release"].push(signal(i, direction, volatility, "Bollinger/Keltner Squeeze Release", stopAtrMultiple, rewardRisk));
      }
    }
  }
  return Object.entries(sets).map(([name, signals]) => ({ name, signals }));
}

export function buildStructureIndicatorCandidates(candles, options = {}) {
  assertBars(candles);
  const strength = 3;
  const maxAge = options.maxSwingAge ?? 200;
  const stopAtrMultiple = options.stopAtrMultiple ?? 1.2;
  const rewardRisk = options.rewardRisk ?? 1.5;
  if (!Number.isInteger(maxAge) || maxAge < 10 ||
      ![stopAtrMultiple, rewardRisk].every(Number.isFinite) ||
      stopAtrMultiple <= 0 || rewardRisk <= 0) throw new Error("Paramètres de structure invalides.");
  const sweeps = [], fvgRetests = [];
  const atrSeries = buildAtr14Series(candles);
  const pivotHighs = [], pivotLows = [];
  const activeGaps = [];
  for (let i = 30; i < candles.length - 1; i++) {
    // A swing at i-3 becomes knowable only after its three right-side bars close.
    const pivotIndex = i - strength;
    let highOk = true, lowOk = true;
    for (let k = pivotIndex - strength; k <= pivotIndex + strength; k++) {
      if (k === pivotIndex) continue;
      if (candles[k].high >= candles[pivotIndex].high) highOk = false;
      if (candles[k].low <= candles[pivotIndex].low) lowOk = false;
      if (!highOk && !lowOk) break;
    }
    if (highOk) pivotHighs.push({ index: pivotIndex, value: candles[pivotIndex].high });
    if (lowOk) pivotLows.push({ index: pivotIndex, value: candles[pivotIndex].low });
    const earliestPivot = i - strength - maxAge;
    while (pivotHighs.length && pivotHighs[0].index < earliestPivot) pivotHighs.shift();
    while (pivotLows.length && pivotLows[0].index < earliestPivot) pivotLows.shift();

    const atr = atrSeries[i];
    if (!Number.isFinite(atr) || atr <= 0) continue;
    const bar = candles[i];
    const pivotLow = pivotLows[pivotLows.length - 1] ?? null;
    const pivotHigh = pivotHighs[pivotHighs.length - 1] ?? null;
    if (pivotLow && pivotLow.value - bar.low >= atr * 0.1 && bar.close > pivotLow.value) {
      sweeps.push(signal(i, "BUY", atr, "Confirmed Swing Liquidity Sweep", stopAtrMultiple, rewardRisk));
    } else if (pivotHigh && bar.high - pivotHigh.value >= atr * 0.1 && bar.close < pivotHigh.value) {
      sweeps.push(signal(i, "SELL", atr, "Confirmed Swing Liquidity Sweep", stopAtrMultiple, rewardRisk));
    }

    // Add the newest fully formed three-candle gap; retain only the last 24 bars.
    const created = i - 1;
    const first = candles[created - 2], gapBar = candles[created];
    if (gapBar.low > first.high) {
      activeGaps.push({ created, direction: "BUY", lower: first.high, upper: gapBar.low });
    } else if (gapBar.high < first.low) {
      activeGaps.push({ created, direction: "SELL", lower: gapBar.high, upper: first.low });
    }
    while (activeGaps.length && activeGaps[0].created < i - 24) activeGaps.shift();

    // Gaps are newest-first, matching the original first-eligible-retest rule.
    for (let g = activeGaps.length - 1; g >= 0; g--) {
      const gap = activeGaps[g];
      if (bar.low <= gap.upper && bar.high >= gap.lower) {
        const midpoint = (gap.lower + gap.upper) / 2;
        if ((gap.direction === "BUY" && bar.close > midpoint) ||
            (gap.direction === "SELL" && bar.close < midpoint)) {
          fvgRetests.push(signal(i, gap.direction, atr, "FVG First Retest", stopAtrMultiple, rewardRisk));
          break;
        }
      }
    }
    // A gap touched now cannot qualify as a first retest on a later candle.
    for (let g = activeGaps.length - 1; g >= 0; g--) {
      const gap = activeGaps[g];
      if (bar.low <= gap.upper && bar.high >= gap.lower) activeGaps.splice(g, 1);
    }
  }
  return [
    { name: "Confirmed Swing Liquidity Sweep", signals: sweeps },
    { name: "FVG First Retest", signals: fvgRetests }
  ];
}


/**
 * Confirmed swing-structure breaks. Breaks are evaluated on the close, and
 * the pivot being broken must already have three right-side bars confirmed.
 * A direction change relative to the previous confirmed break is labelled CHoCH.
 */
export function buildStructureBreakCandidates(candles, options = {}) {
  assertBars(candles);
  const strength = 3;
  const maxAge = options.maxSwingAge ?? 200;
  const stopAtrMultiple = options.stopAtrMultiple ?? 1.2;
  const rewardRisk = options.rewardRisk ?? 1.5;
  if (!Number.isInteger(maxAge) || maxAge < 10 ||
      ![stopAtrMultiple, rewardRisk].every(Number.isFinite) ||
      stopAtrMultiple <= 0 || rewardRisk <= 0) throw new Error("Paramètres BOS/CHoCH invalides.");
  const signals = [];
  let previousBreakDirection = null;
  let lastBrokenHigh = -1, lastBrokenLow = -1;
  const atrSeries = buildAtr14Series(candles);
  const pivotHighs = [], pivotLows = [];
  for (let i = 30; i < candles.length - 1; i++) {
    const pivotIndex = i - strength;
    let highOk = true, lowOk = true;
    for (let k = pivotIndex - strength; k <= pivotIndex + strength; k++) {
      if (k === pivotIndex) continue;
      if (candles[k].high >= candles[pivotIndex].high) highOk = false;
      if (candles[k].low <= candles[pivotIndex].low) lowOk = false;
      if (!highOk && !lowOk) break;
    }
    if (highOk) pivotHighs.push({ index: pivotIndex, value: candles[pivotIndex].high });
    if (lowOk) pivotLows.push({ index: pivotIndex, value: candles[pivotIndex].low });
    const earliestPivot = i - strength - maxAge;
    while (pivotHighs.length && pivotHighs[0].index < earliestPivot) pivotHighs.shift();
    while (pivotLows.length && pivotLows[0].index < earliestPivot) pivotLows.shift();

    const atr = atrSeries[i];
    if (!Number.isFinite(atr) || atr <= 0) continue;
    const high = pivotHighs[pivotHighs.length - 1] ?? null;
    const low = pivotLows[pivotLows.length - 1] ?? null;
    const bar = candles[i];
    let direction = null;
    if (high && high.index > lastBrokenHigh && bar.close > high.value) {
      direction = "BUY"; lastBrokenHigh = high.index;
    } else if (low && low.index > lastBrokenLow && bar.close < low.value) {
      direction = "SELL"; lastBrokenLow = low.index;
    }
    if (!direction) continue;
    const label = previousBreakDirection && previousBreakDirection !== direction ? "CHoCH" : "BOS";
    signals.push(signal(i, direction, atr, label + " confirmed swing break", stopAtrMultiple, rewardRisk));
    previousBreakDirection = direction;
  }
  return [{ name: "BOS / CHoCH confirmed swing break", signals }];
}

/**
 * Research reimplementation of the publicly visible SwingLevelBreaks logic:
 * confirmed left/right swings, live support/resistance levels, and volume-surge
 * grading. This is not the compiled Telegram binary. Volume must be supplied;
 * in the public XAU tick feed it is minute tick-count proxy, not exchange volume.
 */
export function buildSwingLevelBreaksCandidates(candles, options = {}) {
  assertBars(candles);
  const left = options.left ?? 15;
  const right = options.right ?? 15;
  const surgePercent = options.surgePercent ?? 20;
  const keep = options.keep ?? 3;
  const stopAtrMultiple = options.stopAtrMultiple ?? 1.2;
  const rewardRisk = options.rewardRisk ?? 1.5;
  if (!Number.isInteger(left) || left < 1 || !Number.isInteger(right) || right < 1 ||
      !Number.isFinite(surgePercent) || surgePercent < 0 ||
      !Number.isInteger(keep) || keep < 1 || keep > 10 ||
      ![stopAtrMultiple, rewardRisk].every(Number.isFinite) ||
      stopAtrMultiple <= 0 || rewardRisk <= 0 ||
      candles.some((c, i) => !Number.isFinite(c.volume) || c.volume < 0)) {
    throw new Error("SwingLevelBreaks requires valid swing, volume and risk parameters.");
  }
  const atr = buildAtr14Series(candles);
  const volumeAverage = (period) => {
    const out = Array(candles.length).fill(null);
    if (candles.length < period) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += candles[i].volume;
    let value = sum / period;
    out[period - 1] = value;
    const alpha = 2 / (period + 1);
    for (let i = period; i < candles.length; i++) {
      value = alpha * candles[i].volume + (1 - alpha) * value;
      out[i] = value;
    }
    return out;
  };
  const fastVolume = volumeAverage(5);
  const slowVolume = volumeAverage(10);
  const liveHighs = [], liveLows = [];
  const sets = {
    "SwingLevelBreaks-style — all breaks": [],
    "SwingLevelBreaks-style — volume surge": [],
    "SwingLevelBreaks-style — wick rejection": [],
    "SwingLevelBreaks-style — weak break": []
  };
  const adopt = (levels, price, pivot, born) => {
    if (levels.some(level => level.price === price)) return;
    while (levels.length >= keep) levels.shift();
    levels.push({ price, pivot, born });
  };
  for (let i = 1 + right + left; i < candles.length - 1; i++) {
    // At close i, the pivot at i-1-right has all right-side bars completed.
    const pivot = i - 1 - right;
    let swingHigh = true, swingLow = true;
    for (let j = pivot - left; j < pivot; j++) {
      if (candles[j].high >= candles[pivot].high) swingHigh = false;
      if (candles[j].low <= candles[pivot].low) swingLow = false;
      if (!swingHigh && !swingLow) break;
    }
    if (swingHigh || swingLow) {
      for (let j = pivot + 1; j <= pivot + right; j++) {
        if (candles[j].high > candles[pivot].high) swingHigh = false;
        if (candles[j].low < candles[pivot].low) swingLow = false;
        if (!swingHigh && !swingLow) break;
      }
    }
    if (swingHigh) adopt(liveHighs, candles[pivot].high, pivot, i);
    if (swingLow) adopt(liveLows, candles[pivot].low, pivot, i);

    const bar = candles[i];
    let brokeUp = 0, brokeDown = 0;
    for (let j = liveHighs.length - 1; j >= 0; j--) {
      if (bar.close > liveHighs[j].price) {
        liveHighs.splice(j, 1);
        brokeUp++;
      }
    }
    for (let j = liveLows.length - 1; j >= 0; j--) {
      if (bar.close < liveLows[j].price) {
        liveLows.splice(j, 1);
        brokeDown++;
      }
    }
    if ((brokeUp > 0) === (brokeDown > 0)) continue;
    if (!Number.isFinite(atr[i]) || atr[i] <= 0) continue;
    const surge = Number.isFinite(fastVolume[i]) && Number.isFinite(slowVolume[i]) && slowVolume[i] > 0
      ? 100 * (fastVolume[i] - slowVolume[i]) / slowVolume[i]
      : null;
    const surging = surge !== null && surge > surgePercent;
    const lowerWick = bar.open - bar.low > bar.close - bar.open;
    const upperWick = bar.open - bar.close < bar.high - bar.open;
    const direction = brokeUp > 0 ? "BUY" : "SELL";
    const mark = direction === "BUY"
      ? (lowerWick ? "wick_rejection" : surging ? "volume_surge" : "weak_break")
      : (upperWick ? "wick_rejection" : surging ? "volume_surge" : "weak_break");
    const common = {
      ...signal(i, direction, atr[i], "SwingLevelBreaks-style", stopAtrMultiple, rewardRisk),
      context: { mark, volumeSurgePercent: surge, brokenLevels: direction === "BUY" ? brokeUp : brokeDown }
    };
    sets["SwingLevelBreaks-style — all breaks"].push(common);
    if (mark === "volume_surge") sets["SwingLevelBreaks-style — volume surge"].push(common);
    if (mark === "wick_rejection") sets["SwingLevelBreaks-style — wick rejection"].push(common);
    if (mark === "weak_break") sets["SwingLevelBreaks-style — weak break"].push(common);
  }
  return Object.entries(sets).map(([name, signals]) => ({ name, signals }));
}


/**
 * Research reimplementation of the public PriceChannel_Stop v1.2 rules:
 * rolling high/low channel, risk-adjusted inner bands and close-confirmed
 * trend flips. The Telegram MTF/filled variant is not the same binary; this
 * candidate tests the documented single-timeframe core only.
 */
export function buildPriceChannelStopCandidates(candles, options = {}) {
  assertBars(candles);
  const period = options.period ?? 9;
  const risk = options.risk ?? 0.3;
  const rewardRisk = options.rewardRisk ?? 1.5;
  const fallbackStopAtrMultiple = options.fallbackStopAtrMultiple ?? 1.2;
  if (!Number.isInteger(period) || period < 2 ||
      !Number.isFinite(risk) || risk < 0 || risk >= 0.5 ||
      ![rewardRisk, fallbackStopAtrMultiple].every(Number.isFinite) ||
      rewardRisk <= 0 || fallbackStopAtrMultiple <= 0) {
    throw new Error("PriceChannel_Stop parameters are invalid.");
  }
  const upperStop = Array(candles.length).fill(null);
  const lowerStop = Array(candles.length).fill(null);
  const trend = Array(candles.length).fill(0);
  const atr = buildAtr14Series(candles);
  const signals = [];
  const name = "PriceChannel_Stop-style trend flip (9, 0.30)";
  for (let i = period - 1; i < candles.length; i++) {
    let channelHigh = -Infinity, channelLow = Infinity;
    const start = i - period + 1;
    for (let j = start; j <= i; j++) {
      if (candles[j].high > channelHigh) channelHigh = candles[j].high;
      if (candles[j].low < channelLow) channelLow = candles[j].low;
    }
    const width = channelHigh - channelLow;
    const rawUpper = channelHigh - width * risk;
    const rawLower = channelLow + width * risk;
    if (i === period - 1) {
      upperStop[i] = rawUpper;
      lowerStop[i] = rawLower;
      continue;
    }

    let direction = trend[i - 1];
    if (candles[i].close > upperStop[i - 1]) direction = 1;
    if (candles[i].close < lowerStop[i - 1]) direction = -1;
    trend[i] = direction;
    upperStop[i] = rawUpper;
    lowerStop[i] = rawLower;

    if (direction > 0) {
      if (risk > 0 && candles[i].close < lowerStop[i]) lowerStop[i] = lowerStop[i - 1];
      if (lowerStop[i] < lowerStop[i - 1]) lowerStop[i] = lowerStop[i - 1];
    } else if (direction < 0) {
      if (risk > 0 && candles[i].close > upperStop[i]) upperStop[i] = upperStop[i - 1];
      if (upperStop[i] > upperStop[i - 1]) upperStop[i] = upperStop[i - 1];
    }

    if (i >= candles.length - 1 || direction === 0 || direction === trend[i - 1]) continue;
    const signalDirection = direction > 0 ? "BUY" : "SELL";
    const activeStop = direction > 0 ? lowerStop[i] : upperStop[i];
    let stopDistance = direction > 0
      ? candles[i].close - activeStop
      : activeStop - candles[i].close;
    if (!Number.isFinite(stopDistance) || stopDistance <= 0) {
      if (!Number.isFinite(atr[i]) || atr[i] <= 0) continue;
      stopDistance = atr[i] * fallbackStopAtrMultiple;
    }
    signals.push({
      index: i,
      direction: signalDirection,
      indicator: name,
      stopDistance,
      targetDistance: stopDistance * rewardRisk,
      context: { channelPeriod: period, risk, activeStop, trend: direction }
    });
  }
  return [{ name, signals }];
}


/** Aggregate only complete, contiguous UTC M1 intervals into closed M5/M15 bars. */
export function aggregateClosedTimeframeBars(m1, minutes) {
  assertBars(m1);
  if (!Number.isInteger(minutes) || minutes < 2 || minutes > 60) {
    throw new Error("Timeframe aggregation minutes must be an integer from 2 to 60.");
  }
  const intervalMs = minutes * 60_000;
  const output = [];
  let bucketStart = null, bucket = [];
  const flush = () => {
    if (bucket.length !== minutes) return;
    for (let j = 0; j < minutes; j++) {
      if (bucket[j].timestamp !== bucketStart + j * 60_000) return;
    }
    const row = {
      timestamp: bucketStart,
      open: bucket[0].open,
      high: Math.max(...bucket.map(x => x.high)),
      low: Math.min(...bucket.map(x => x.low)),
      close: bucket[bucket.length - 1].close,
      isOpen: false
    };
    if (bucket.every(x => Number.isFinite(x.volume))) {
      row.volume = bucket.reduce((sum, x) => sum + x.volume, 0);
    }
    output.push(row);
  };
  for (const candle of m1) {
    const nextBucket = Math.floor(candle.timestamp / intervalMs) * intervalMs;
    if (bucketStart !== null && nextBucket !== bucketStart) {
      flush();
      bucket = [];
    }
    bucketStart = nextBucket;
    bucket.push(candle);
  }
  flush();
  return output;
}

/**
 * M1 trigger with closed M5 EMA direction and closed M15 ADX/DI regime.
 * Higher-timeframe bars are used only when their full interval has elapsed
 * and are rejected when stale across market closures.
 */
export function buildMultiTimeframeIndicatorCandidates({
  m1, m5, m15, signalSets, options = {}
} = {}) {
  assertBars(m1);
  assertBars(m5);
  assertBars(m15);
  if (!Array.isArray(signalSets) || !signalSets.length) {
    throw new Error("Multi-timeframe candidate sources are required.");
  }
  const adxThreshold = options.adxThreshold ?? 20;
  const maxM5AgeMs = options.maxM5AgeMs ?? 5 * 60_000;
  const maxM15AgeMs = options.maxM15AgeMs ?? 15 * 60_000;
  if (!Number.isFinite(adxThreshold) || adxThreshold <= 0 ||
      !Number.isFinite(maxM5AgeMs) || maxM5AgeMs < 0 ||
      !Number.isFinite(maxM15AgeMs) || maxM15AgeMs < 0) {
    throw new Error("Multi-timeframe context parameters are invalid.");
  }
  const m5Close = m5.map(x => x.close);
  const m5Ema9 = buildEmaSeries(m5Close, 9);
  const m5Ema21 = buildEmaSeries(m5Close, 21);
  const m15Adx = new Map(buildAdxRegimeContext(m15, { trendThreshold: adxThreshold }).map(x => [x.index, x]));
  const source = name => signalSets.find(x => x.name === name)?.signals ?? [];
  const definitions = [
    {
      source: "EMA9/21 + RSI14 crossback",
      name: "MTF EMA/RSI M1 + EMA9/21 M5 + ADX/DI M15"
    },
    {
      source: "Liquidity Sweep + FVG first retest",
      name: "MTF FVG retest M1 + EMA9/21 M5 + ADX/DI M15"
    },
    {
      source: "PriceChannel_Stop-style trend flip (9, 0.30)",
      name: "MTF PriceChannel_Stop M1 + EMA9/21 M5 + ADX/DI M15"
    },
    {
      source: "SwingLevelBreaks-style — wick rejection",
      name: "MTF SwingLevelBreaks wick M1 + EMA9/21 M5 + ADX/DI M15"
    }
  ];
  return definitions.map(definition => {
    const inputSignals = source(definition.source);
    const signals = [];
    let m5Cursor = 0, m15Cursor = 0;
    for (const event of inputSignals) {
      const decisionCloseTime = m1[event.index]?.timestamp + 60_000;
      if (!Number.isFinite(decisionCloseTime)) continue;
      while (m5Cursor < m5.length && m5[m5Cursor].timestamp + 5 * 60_000 <= decisionCloseTime) m5Cursor++;
      while (m15Cursor < m15.length && m15[m15Cursor].timestamp + 15 * 60_000 <= decisionCloseTime) m15Cursor++;
      const m5Index = m5Cursor - 1, m15Index = m15Cursor - 1;
      if (m5Index < 20 || m15Index < 0) continue;
      const m5Age = decisionCloseTime - (m5[m5Index].timestamp + 5 * 60_000);
      const m15Age = decisionCloseTime - (m15[m15Index].timestamp + 15 * 60_000);
      if (m5Age > maxM5AgeMs || m15Age > maxM15AgeMs) continue;
      const m5Up = m5Ema9[m5Index] > m5Ema21[m5Index];
      const m5Down = m5Ema9[m5Index] < m5Ema21[m5Index];
      const regime = m15Adx.get(m15Index);
      if (!regime || regime.adx < adxThreshold) continue;
      const m15Up = regime.plusDi > regime.minusDi;
      const m15Down = regime.minusDi > regime.plusDi;
      const aligned = event.direction === "BUY"
        ? m5Up && m15Up
        : m5Down && m15Down;
      if (!aligned) continue;
      signals.push({
        ...event,
        indicator: definition.name,
        context: {
          ...(event.context ?? {}),
          m5Index, m15Index,
          m5Ema9: Number(m5Ema9[m5Index].toFixed(8)),
          m5Ema21: Number(m5Ema21[m5Index].toFixed(8)),
          m15Adx: regime.adx,
          m15PlusDi: regime.plusDi,
          m15MinusDi: regime.minusDi,
          m5AgeMs: m5Age,
          m15AgeMs: m15Age
        }
      });
    }
    return { name: definition.name, signals };
  });
}


/**
 * Equal-high / equal-low liquidity pools are context, not directional entries.
 * Each record only uses pivots confirmed by the current candle close.
 */
export function buildEqualLiquidityContext(candles, options = {}) {
  assertBars(candles);
  const strength = 3;
  const toleranceAtr = options.toleranceAtr ?? 0.1;
  const maxAge = options.maxSwingAge ?? 200;
  if (![toleranceAtr].every(Number.isFinite) || toleranceAtr <= 0 ||
      !Number.isInteger(maxAge) || maxAge < 10) throw new Error("Paramètres Equal High/Low invalides.");
  const output = [];
  const atrSeries = buildAtr14Series(candles);
  for (let i = 30; i < candles.length; i++) {
    const atr = atrSeries[i];
    if (!Number.isFinite(atr) || atr <= 0) continue;
    const highs = [], lows = [];
    const earliest = Math.max(strength, i - strength - maxAge);
    for (let p = earliest; p <= i - strength; p++) {
      let highOk = true, lowOk = true;
      for (let k = p - strength; k <= p + strength; k++) {
        if (k === p) continue;
        if (candles[k].high >= candles[p].high) highOk = false;
        if (candles[k].low <= candles[p].low) lowOk = false;
      }
      if (highOk) highs.push({ index: p, value: candles[p].high });
      if (lowOk) lows.push({ index: p, value: candles[p].low });
    }
    const pool = pivots => {
      for (let a = pivots.length - 1; a >= 0; a--) {
        for (let b = a - 1; b >= 0; b--) {
          if (Math.abs(pivots[a].value - pivots[b].value) <= atr * toleranceAtr) {
            return {
              level: Number(((pivots[a].value + pivots[b].value) / 2).toFixed(8)),
              pivotIndices: [pivots[b].index, pivots[a].index],
              age: i - pivots[a].index
            };
          }
        }
      }
      return null;
    };
    output.push({
      index: i,
      equalHighs: pool(highs),
      equalLows: pool(lows),
      tolerance: Number((atr * toleranceAtr).toFixed(8))
    });
  }
  return output;
}

/**
 * ADX/DI regime context using Wilder smoothing. This is a filter series only;
 * it deliberately does not create BUY/SELL signals by itself.
 */
export function buildAdxRegimeContext(candles, options = {}) {
  assertBars(candles);
  const period = options.period ?? 14;
  const threshold = options.trendThreshold ?? 20;
  if (!Number.isInteger(period) || period < 2 || !Number.isFinite(threshold) || threshold <= 0) {
    throw new Error("Paramètres ADX invalides.");
  }
  const output = [];
  let trSum = 0, plusSum = 0, minusSum = 0, adx = null;
  const dxValues = [];
  for (let i = 1; i < candles.length; i++) {
    const current = candles[i], previous = candles[i - 1];
    const up = current.high - previous.high;
    const down = previous.low - current.low;
    const plusDm = up > down && up > 0 ? up : 0;
    const minusDm = down > up && down > 0 ? down : 0;
    const tr = Math.max(current.high - current.low,
      Math.abs(current.high - previous.close), Math.abs(current.low - previous.close));
    if (i <= period) {
      trSum += tr; plusSum += plusDm; minusSum += minusDm;
    } else {
      trSum = trSum - trSum / period + tr;
      plusSum = plusSum - plusSum / period + plusDm;
      minusSum = minusSum - minusSum / period + minusDm;
    }
    if (i < period) continue;
    const plusDi = trSum ? 100 * plusSum / trSum : 0;
    const minusDi = trSum ? 100 * minusSum / trSum : 0;
    const dx = plusDi + minusDi ? 100 * Math.abs(plusDi - minusDi) / (plusDi + minusDi) : 0;
    if (adx === null) {
      dxValues.push(dx);
      if (dxValues.length === period) adx = dxValues.reduce((a, b) => a + b, 0) / period;
    } else {
      adx = ((adx * (period - 1)) + dx) / period;
    }
    if (adx !== null) output.push({
      index: i, adx: Number(adx.toFixed(5)),
      plusDi: Number(plusDi.toFixed(5)), minusDi: Number(minusDi.toFixed(5)),
      regime: adx >= threshold ? "TREND" : "RANGE",
      directionalBias: plusDi > minusDi ? "BULLISH" : minusDi > plusDi ? "BEARISH" : "NEUTRAL"
    });
  }
  return output;
}


/**
 * Same-bar / recent-context combinations for controlled comparison.
 * ADX is a regime filter; DI must agree with the entry direction. Structure
 * confluence is restricted to a short lookback and never changes the event time.
 * This is still single-timeframe research, not the final M15/M5/M1 engine.
 */
export function buildCombinedIndicatorCandidates(candles, options = {}) {
  assertBars(candles);
  const adxThreshold = options.adxThreshold ?? 20;
  const confluenceBars = options.confluenceBars ?? 5;
  if (!Number.isFinite(adxThreshold) || adxThreshold <= 0 ||
      !Number.isInteger(confluenceBars) || confluenceBars < 1 || confluenceBars > 20) {
    throw new Error("Paramètres de confluence invalides.");
  }
  const standalone = buildStandaloneIndicatorCandidates(candles, options);
  const structure = buildStructureIndicatorCandidates(candles, options);
  const breaks = buildStructureBreakCandidates(candles, options);
  const adx = new Map(buildAdxRegimeContext(candles, { trendThreshold: adxThreshold }).map(x => [x.index, x]));
  const byName = name => standalone.find(x => x.name === name).signals;
  const sweeps = structure.find(x => x.name === "Confirmed Swing Liquidity Sweep").signals;
  const fvgs = structure.find(x => x.name === "FVG First Retest").signals;
  const bos = breaks[0].signals;
  const result = [];

  const addAdxFiltered = (name, source) => {
    const signals = source.filter(s => {
      const regime = adx.get(s.index);
      return regime && regime.adx >= adxThreshold &&
        ((s.direction === "BUY" && regime.plusDi > regime.minusDi) ||
         (s.direction === "SELL" && regime.minusDi > regime.plusDi));
    }).map(s => ({
      ...s, indicator: name,
      context: { adx: adx.get(s.index).adx, regime: adx.get(s.index).regime,
        directionalBias: adx.get(s.index).directionalBias }
    }));
    result.push({ name, signals });
  };

  addAdxFiltered("EMA9/21 RSI14 + ADX/DI filter", byName("EMA9/21 + RSI14 crossback"));
  addAdxFiltered("ATR Channel Flip + ADX/DI filter", byName("ATR Channel Flip EMA20"));
  addAdxFiltered("Squeeze Release + ADX/DI filter", byName("Bollinger/Keltner Squeeze Release"));

  const confluence = (name, left, right) => {
    const signals = [];
    const byDirection = { BUY: new Map(), SELL: new Map() };
    for (const candidate of right) {
      if (!byDirection[candidate.direction].has(candidate.index)) {
        byDirection[candidate.direction].set(candidate.index, candidate);
      }
    }
    for (const event of left) {
      let match = null;
      const firstIndex = Math.max(0, event.index - confluenceBars + 1);
      // Preserve Array.find's original chronological-first match while making
      // lookup O(confluenceBars) rather than scanning the full opposite signal set.
      for (let index = firstIndex; index <= event.index; index++) {
        match = byDirection[event.direction].get(index) ?? null;
        if (match) break;
      }
      if (!match) continue;
      signals.push({
        ...event, indicator: name,
        context: { confirmingEvent: match.indicator, confirmingIndex: match.index,
          barsApart: event.index - match.index }
      });
    }
    result.push({ name, signals });
  };
  confluence("Liquidity Sweep + FVG first retest", fvgs, sweeps);
  confluence("Liquidity Sweep + BOS/CHoCH", sweeps, bos);
  return result;
}
