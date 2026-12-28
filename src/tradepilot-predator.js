/**
 * TradePilot Predator — shadow-only XAUUSD signal research.
 *
 * Uses completed candles only. The caller must not pass a forming candle.
 * Scores are confluence points, NOT calibrated probabilities or promises.
 * No order execution, network access, or production wiring.
 */

const DEFAULTS = Object.freeze({
  emaFast: 9,
  emaSlow: 21,
  atrPeriod: 14,
  swingLookback: 20,
  volumeLookback: 20,
  minScore: 70,
  minBodyAtr: 0.35,
  sweepWickBodyRatio: 1.15,
});

function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i += 1) value = values[i] * k + value * (1 - k);
  return value;
}

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function atr(bars, period) {
  if (bars.length < period + 1) return null;
  const ranges = [];
  for (let i = bars.length - period; i < bars.length; i += 1) {
    const current = bars[i];
    const previousClose = bars[i - 1].close;
    ranges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previousClose),
      Math.abs(current.low - previousClose),
    ));
  }
  return average(ranges);
}

function validateBars(bars) {
  if (!Array.isArray(bars) || bars.length < 40) return "At least 40 completed candles are required.";
  for (const bar of bars) {
    if (!bar || !["open", "high", "low", "close"].every((key) => Number.isFinite(bar[key]))) {
      return "Every candle must contain finite OHLC values.";
    }
    if (bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close) || bar.high < bar.low) {
      return "Invalid OHLC candle.";
    }
  }
  return null;
}

function analyzePredator(bars, options = {}) {
  const config = { ...DEFAULTS, ...options };
  const error = validateBars(bars);
  if (error) return { signal: "WAIT", score: 0, reasons: [error], valid: false };

  const last = bars[bars.length - 1];
  const prior = bars.slice(0, -1);
  const closes = bars.map((bar) => bar.close);
  const fast = ema(closes, config.emaFast);
  const slow = ema(closes, config.emaSlow);
  const volatility = atr(bars, config.atrPeriod);
  if (!volatility || volatility <= 0 || fast === null || slow === null) {
    return { signal: "WAIT", score: 0, reasons: ["Insufficient usable volatility/history."], valid: false };
  }

  const window = prior.slice(-config.swingLookback);
  const priorHigh = Math.max(...window.map((bar) => bar.high));
  const priorLow = Math.min(...window.map((bar) => bar.low));
  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const bullish = last.close > last.open;
  const bearish = last.close < last.open;
  const bullishSweep = last.low < priorLow && last.close > priorLow && lowerWick >= Math.max(body, volatility * 0.05) * config.sweepWickBodyRatio;
  const bearishSweep = last.high > priorHigh && last.close < priorHigh && upperWick >= Math.max(body, volatility * 0.05) * config.sweepWickBodyRatio;
  const displacement = body / volatility;
  const volumeBars = prior.slice(-config.volumeLookback).filter((bar) => Number.isFinite(bar.volume));
  const volumeAverage = average(volumeBars.map((bar) => bar.volume));
  const volumeKnown = Number.isFinite(last.volume) && volumeAverage > 0;
  const volumeRatio = volumeKnown ? last.volume / volumeAverage : null;
  const trendUp = fast > slow && last.close > fast;
  const trendDown = fast < slow && last.close < fast;

  let buy = 0;
  let sell = 0;
  const buyReasons = [];
  const sellReasons = [];
  if (trendUp) { buy += 25; buyReasons.push("EMA9/21 et clôture orientées à la hausse"); }
  if (trendDown) { sell += 25; sellReasons.push("EMA9/21 et clôture orientées à la baisse"); }
  if (bullishSweep) { buy += 30; buyReasons.push("Balayage du plus bas puis réintégration"); }
  if (bearishSweep) { sell += 30; sellReasons.push("Balayage du plus haut puis réintégration"); }
  if (bullish && displacement >= config.minBodyAtr) { buy += 20; buyReasons.push("Impulsion haussière supérieure au seuil ATR"); }
  if (bearish && displacement >= config.minBodyAtr) { sell += 20; sellReasons.push("Impulsion baissière supérieure au seuil ATR"); }
  if (volumeKnown && volumeRatio >= 1.25) {
    if (bullish) { buy += 10; buyReasons.push("Volume supérieur à sa moyenne"); }
    if (bearish) { sell += 10; sellReasons.push("Volume supérieur à sa moyenne"); }
  }

  const context = options.timeframeContext || {};
  if (context.m5 === "BUY" && context.m15 === "BUY") { buy += 15; buyReasons.push("Confluence M5/M15 haussière"); }
  if (context.m5 === "SELL" && context.m15 === "SELL") { sell += 15; sellReasons.push("Confluence M5/M15 baissière"); }

  const score = Math.max(buy, sell);
  const signal = buy >= config.minScore && buy > sell ? "BUY"
    : sell >= config.minScore && sell > buy ? "SELL" : "WAIT";

  return {
    valid: true,
    signal,
    score: Math.min(100, score),
    scores: { buy: Math.min(100, buy), sell: Math.min(100, sell) },
    reasons: signal === "BUY" ? buyReasons : signal === "SELL" ? sellReasons : ["Confluence insuffisante ou contradictoire."],
    metrics: {
      atr: volatility,
      emaFast: fast,
      emaSlow: slow,
      displacementAtr: displacement,
      volumeRatio,
      priorHigh,
      priorLow,
      bullishSweep,
      bearishSweep,
    },
    targetDistance: 5,
    stopDistance: 5,
    mode: "SHADOW_ONLY",
    scoreMeaning: "Confluence score; not a probability.",
  };
}

export { analyzePredator };
