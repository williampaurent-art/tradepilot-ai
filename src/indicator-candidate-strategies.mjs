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
  const sets = {
    "EMA9/21 + RSI14 crossback": [],
    "ATR Channel Flip EMA20": [],
    "Bollinger/Keltner Squeeze Release": []
  };
  for (let i = 29; i < candles.length - 1; i++) {
    const history = candles.slice(0, i + 1);
    const closes = history.map(c => c.close);
    const atr = calculateBacktestAtr14(history);
    if (!Number.isFinite(atr) || atr <= 0) continue;
    const previous = candles.slice(0, i);
    const previousCloses = previous.map(c => c.close);
    const ema9 = ema(closes, 9), ema21 = ema(closes, 21);
    const prevEma9 = ema(previousCloses, 9);
    const rsi = rsi14(closes), prevRsi = rsi14(previousCloses);

    if (Number.isFinite(ema9) && Number.isFinite(ema21) && Number.isFinite(prevEma9) &&
        Number.isFinite(rsi) && Number.isFinite(prevRsi)) {
      if (candles[i - 1].close <= prevEma9 && candles[i].close > ema9 && rsi > 50 && prevRsi <= 50) {
        sets["EMA9/21 + RSI14 crossback"].push(signal(i, "BUY", atr, "EMA9/21 + RSI14 crossback", stopAtrMultiple, rewardRisk));
      } else if (candles[i - 1].close >= prevEma9 && candles[i].close < ema9 && rsi < 50 && prevRsi >= 50) {
        sets["EMA9/21 + RSI14 crossback"].push(signal(i, "SELL", atr, "EMA9/21 + RSI14 crossback", stopAtrMultiple, rewardRisk));
      }
    }

    const center = ema(closes, 20);
    const prevCenter = ema(previousCloses, 20);
    if (Number.isFinite(center) && Number.isFinite(prevCenter)) {
      const upper = center + 1.5 * atr, lower = center - 1.5 * atr;
      const prevAtr = calculateBacktestAtr14(previous);
      if (Number.isFinite(prevAtr) && prevAtr > 0) {
        const prevUpper = prevCenter + 1.5 * prevAtr, prevLower = prevCenter - 1.5 * prevAtr;
        if (candles[i - 1].close <= prevUpper && candles[i].close > upper) {
          sets["ATR Channel Flip EMA20"].push(signal(i, "BUY", atr, "ATR Channel Flip EMA20", stopAtrMultiple, rewardRisk));
        } else if (candles[i - 1].close >= prevLower && candles[i].close < lower) {
          sets["ATR Channel Flip EMA20"].push(signal(i, "SELL", atr, "ATR Channel Flip EMA20", stopAtrMultiple, rewardRisk));
        }
      }
    }

    const bb = bands(closes, 20, 2), prevBb = bands(previousCloses, 20, 2);
    const kcUpper = center + 1.5 * atr, kcLower = center - 1.5 * atr;
    const prevCenter20 = prevCenter;
    const prevAtr14 = calculateBacktestAtr14(previous);
    if (bb && prevBb && Number.isFinite(prevCenter20) && Number.isFinite(prevAtr14) && prevAtr14 > 0) {
      const wasSqueezed = prevBb.upper < prevCenter20 + 1.5 * prevAtr14 &&
        prevBb.lower > prevCenter20 - 1.5 * prevAtr14;
      const released = !(bb.upper < kcUpper && bb.lower > kcLower);
      if (wasSqueezed && released) {
        const direction = candles[i].close >= center ? "BUY" : "SELL";
        sets["Bollinger/Keltner Squeeze Release"].push(signal(i, direction, atr, "Bollinger/Keltner Squeeze Release", stopAtrMultiple, rewardRisk));
      }
    }
  }
  return Object.entries(sets).map(([name, signals]) => ({ name, signals }));
}


/**
 * Structure/liquidity baselines with confirmed pivots and first FVG retests.
 * Pivot strength is 3 on both sides, so a pivot is only usable after three
 * subsequent candles have closed. The signal itself is confirmed at index close.
 */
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
  for (let i = 30; i < candles.length - 1; i++) {
    const history = candles.slice(0, i + 1);
    const atr = calculateBacktestAtr14(history);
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
