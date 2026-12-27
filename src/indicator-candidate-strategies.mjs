import { calculateBacktestAtr14 } from "./indicator-challenger-backtest.mjs";

function ema(values, period) {
  if (values.length < period) return null;
  const alpha = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) value = alpha * values[i] + (1 - alpha) * value;
  return value;
}

function rsi14(values) {
  if (values.length < 15) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= 14; i++) {
    const delta = values[i] - values[i - 1];
    gains += Math.max(0, delta);
    losses += Math.max(0, -delta);
  }
  let avgGain = gains / 14, avgLoss = losses / 14;
  for (let i = 15; i < values.length; i++) {
    const delta = values[i] - values[i - 1];
    avgGain = (avgGain * 13 + Math.max(0, delta)) / 14;
    avgLoss = (avgLoss * 13 + Math.max(0, -delta)) / 14;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function bands(values, period = 20, deviation = 2) {
  if (values.length < period) return null;
  const window = values.slice(-period);
  const mean = window.reduce((a, b) => a + b, 0) / period;
  const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
  const sd = Math.sqrt(variance);
  return { middle: mean, upper: mean + deviation * sd, lower: mean - deviation * sd };
}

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
  for (let i = 30; i < candles.length - 1; i++) {
    const atr = atrSeries[i];
    if (!Number.isFinite(atr) || atr <= 0) continue;
    const earliest = Math.max(strength, i - strength - maxAge);
    let pivotHigh = null, pivotLow = null;
    for (let p = i - strength; p >= earliest; p--) {
      let highOk = true, lowOk = true;
      for (let k = p - strength; k <= p + strength; k++) {
        if (k === p) continue;
        if (candles[k].high >= candles[p].high) highOk = false;
        if (candles[k].low <= candles[p].low) lowOk = false;
        if (!highOk && !lowOk) break;
      }
      if (!pivotHigh && highOk) pivotHigh = { index: p, value: candles[p].high };
      if (!pivotLow && lowOk) pivotLow = { index: p, value: candles[p].low };
      if (pivotHigh && pivotLow) break;
    }
    const bar = candles[i];
    if (pivotLow && pivotLow.value - bar.low >= atr * 0.1 && bar.close > pivotLow.value) {
      sweeps.push(signal(i, "BUY", atr, "Confirmed Swing Liquidity Sweep", stopAtrMultiple, rewardRisk));
    } else if (pivotHigh && bar.high - pivotHigh.value >= atr * 0.1 && bar.close < pivotHigh.value) {
      sweeps.push(signal(i, "SELL", atr, "Confirmed Swing Liquidity Sweep", stopAtrMultiple, rewardRisk));
    }

    const firstPossible = Math.max(2, i - 24);
    for (let created = i - 1; created >= firstPossible; created--) {
      const first = candles[created - 2], gapBar = candles[created];
      let direction, lower, upper;
      if (gapBar.low > first.high) {
        direction = "BUY"; lower = first.high; upper = gapBar.low;
      } else if (gapBar.high < first.low) {
        direction = "SELL"; lower = gapBar.high; upper = first.low;
      } else continue;
      let touchedEarlier = false;
      for (let j = created + 1; j < i; j++) {
        if (candles[j].low <= upper && candles[j].high >= lower) {
          touchedEarlier = true; break;
        }
      }
      if (touchedEarlier || bar.low > upper || bar.high < lower) continue;
      const midpoint = (lower + upper) / 2;
      if ((direction === "BUY" && bar.close > midpoint) ||
          (direction === "SELL" && bar.close < midpoint)) {
        fvgRetests.push(signal(i, direction, atr, "FVG First Retest", stopAtrMultiple, rewardRisk));
        break;
      }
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
  for (let i = 30; i < candles.length - 1; i++) {
    const atr = atrSeries[i];
    if (!Number.isFinite(atr) || atr <= 0) continue;
    const latestPivot = side => {
      const earliest = Math.max(strength, i - strength - maxAge);
      for (let p = i - strength; p >= earliest; p--) {
        let valid = true;
        for (let k = p - strength; k <= p + strength; k++) {
          if (k === p) continue;
          if (side === "high" ? candles[k].high >= candles[p].high : candles[k].low <= candles[p].low) {
            valid = false; break;
          }
        }
        if (valid) return { index: p, value: side === "high" ? candles[p].high : candles[p].low };
      }
      return null;
    };
    const high = latestPivot("high"), low = latestPivot("low");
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
  const equal = new Map(buildEqualLiquidityContext(candles, options).map(x => [x.index, x]));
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
        directionalBias: adx.get(s.index).directionalBias,
        equalHighs: equal.get(s.index)?.equalHighs ?? null,
        equalLows: equal.get(s.index)?.equalLows ?? null }
    }));
    result.push({ name, signals });
  };

  addAdxFiltered("EMA9/21 RSI14 + ADX/DI filter", byName("EMA9/21 + RSI14 crossback"));
  addAdxFiltered("ATR Channel Flip + ADX/DI filter", byName("ATR Channel Flip EMA20"));
  addAdxFiltered("Squeeze Release + ADX/DI filter", byName("Bollinger/Keltner Squeeze Release"));

  const confluence = (name, left, right) => {
    const signals = [];
    for (const event of left) {
      const match = right.find(candidate => candidate.direction === event.direction &&
        candidate.index <= event.index && candidate.index >= event.index - confluenceBars + 1);
      if (!match) continue;
      signals.push({
        ...event, indicator: name,
        context: { confirmingEvent: match.indicator, confirmingIndex: match.index,
          barsApart: event.index - match.index,
          equalHighs: equal.get(event.index)?.equalHighs ?? null,
          equalLows: equal.get(event.index)?.equalLows ?? null }
      });
    }
    result.push({ name, signals });
  };
  confluence("Liquidity Sweep + FVG first retest", fvgs, sweeps);
  confluence("Liquidity Sweep + BOS/CHoCH", sweeps, bos);
  return result;
}
