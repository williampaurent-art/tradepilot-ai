/**
 * Indicator challenger research layer.
 *
 * Original, deterministic closed-candle implementations of:
 * - rolling-range liquidity sweeps (wick through a prior 20-bar extreme, close back inside)
 * - first retest of a three-candle fair-value gap (FVG)
 *
 * Research/shadow only: this module cannot authorize entries, alerts or orders.
 * It intentionally returns evidence, not a calibrated probability or win rate.
 */
const TIMEFRAME_WEIGHTS = Object.freeze({ M1: 1, M5: 1.5, M15: 1.25 });
const finite = Number.isFinite;
const round = value => Number(value.toFixed(5));

function validCandle(c) {
  return c && [c.open, c.high, c.low, c.close].every(finite) &&
    c.high >= Math.max(c.open, c.close) &&
    c.low <= Math.min(c.open, c.close) && c.high >= c.low;
}

function trueRange(current, previousClose) {
  return Math.max(current.high - current.low,
    Math.abs(current.high - previousClose),
    Math.abs(current.low - previousClose));
}

function calculateAtr(candles, period = 14) {
  if (candles.length < period + 1) return null;
  const ranges = [];
  for (let i = candles.length - period; i < candles.length; i++) {
    ranges.push(trueRange(candles[i], candles[i - 1].close));
  }
  return ranges.every(finite) ? ranges.reduce((a, b) => a + b, 0) / ranges.length : null;
}

function completedCandles(frame) {
  if (!frame || frame.ok !== true || frame.analysis?.dataQuality?.ok !== true) return [];
  const input = frame.analysis.candles;
  if (!Array.isArray(input)) return [];
  const candles = input.filter(validCandle);
  // Never interpret a candle explicitly marked as open as a confirmed signal.
  if (input.length && input[input.length - 1]?.isOpen === true) {
    const last = candles[candles.length - 1];
    if (last === input[input.length - 1]) candles.pop();
  }
  return candles;
}

function detectRollingSweep(candles, atr, lookback = 20) {
  if (candles.length < lookback + 1 || !finite(atr) || atr <= 0) return null;
  const current = candles[candles.length - 1];
  const prior = candles.slice(-(lookback + 1), -1);
  const priorHigh = Math.max(...prior.map(c => c.high));
  const priorLow = Math.min(...prior.map(c => c.low));
  const minimumPenetration = atr * 0.1;
  const sweptLow = priorLow - current.low >= minimumPenetration && current.close > priorLow;
  const sweptHigh = current.high - priorHigh >= minimumPenetration && current.close < priorHigh;
  if (sweptLow && !sweptHigh) {
    return { direction: "BUY", level: round(priorLow), penetration: round(priorLow - current.low), type: "LOW_SWEEP" };
  }
  if (sweptHigh && !sweptLow) {
    return { direction: "SELL", level: round(priorHigh), penetration: round(current.high - priorHigh), type: "HIGH_SWEEP" };
  }
  return null;
}

function detectFirstFvgRetest(candles) {
  if (candles.length < 4) return null;
  const currentIndex = candles.length - 1;
  const firstPossible = Math.max(2, currentIndex - 24);
  // Most recent unmitigated gap is considered first.
  for (let i = currentIndex - 1; i >= firstPossible; i--) {
    const first = candles[i - 2];
    const creation = candles[i];
    let direction, lower, upper;
    if (creation.low > first.high) {
      direction = "BUY";
      lower = first.high;
      upper = creation.low;
    } else if (creation.high < first.low) {
      direction = "SELL";
      lower = creation.high;
      upper = first.low;
    } else continue;

    // Ignore gaps already touched by a candle before the current completed bar.
    let previouslyTouched = false;
    for (let j = i + 1; j < currentIndex; j++) {
      if (candles[j].low <= upper && candles[j].high >= lower) {
        previouslyTouched = true;
        break;
      }
    }
    if (previouslyTouched) continue;

    const bar = candles[currentIndex];
    const retested = bar.low <= upper && bar.high >= lower;
    const midpoint = (lower + upper) / 2;
    const rejectedInDirection = direction === "BUY" ? bar.close > midpoint : bar.close < midpoint;
    if (retested && rejectedInDirection) {
      return { direction, lower: round(lower), upper: round(upper), type: direction === "BUY" ? "BULLISH_FVG_FIRST_RETEST" : "BEARISH_FVG_FIRST_RETEST" };
    }
  }
  return null;
}

export function buildIndicatorChallenger({ results = [], instrument = "XAUUSD" } = {}) {
  const symbol = String(instrument).toUpperCase().replace("/", "");
  if (!["XAUUSD", "BTCUSD"].includes(symbol)) {
    return { status: "UNSUPPORTED", instrument: symbol, researchOnly: true, votes: [], candidate: null };
  }

  const votes = [];
  for (const timeframe of ["M1", "M5", "M15"]) {
    const frame = results.find(item => item?.timeframe === timeframe);
    const candles = completedCandles(frame);
    if (candles.length < 22) {
      votes.push({ timeframe, status: "INSUFFICIENT_DATA", direction: "NEUTRAL", score: 0 });
      continue;
    }
    const suppliedAtr = Number(frame.analysis?.indicators?.atr14);
    const atr = finite(suppliedAtr) && suppliedAtr > 0 ? suppliedAtr : calculateAtr(candles);
    const sweep = detectRollingSweep(candles, atr);
    const fvgRetest = detectFirstFvgRetest(candles);
    const components = [sweep, fvgRetest].filter(Boolean);
    const signedScore = components.reduce((sum, item) => sum + (item.direction === "BUY" ? 1 : -1), 0);
    const direction = signedScore > 0 ? "BUY" : signedScore < 0 ? "SELL" : "NEUTRAL";
    votes.push({
      timeframe,
      status: "ANALYZED",
      direction,
      score: signedScore * TIMEFRAME_WEIGHTS[timeframe],
      atr: finite(atr) ? round(atr) : null,
      evidence: components
    });
  }

  const usable = votes.filter(v => v.status === "ANALYZED");
  const total = usable.reduce((sum, vote) => sum + vote.score, 0);
  const bullish = usable.filter(v => v.score > 0).length;
  const bearish = usable.filter(v => v.score < 0).length;
  const direction = total >= 2.5 && bullish >= 2 ? "BUY"
    : total <= -2.5 && bearish >= 2 ? "SELL" : "NEUTRAL";
  return {
    status: usable.length < 2 ? "INSUFFICIENT_DATA" : direction === "NEUTRAL" ? "NO_CONSENSUS" : "CANDIDATE",
    instrument: symbol,
    direction,
    score: round(total),
    votes,
    researchOnly: true,
    productionEligible: false,
    disclaimer: "Signal challenger expérimental sur bougies clôturées. Aucune validation de performance ni autorisation d'entrée."
  };
}
