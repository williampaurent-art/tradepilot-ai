import { buildIndicatorChallenger } from "./indicator-challenger-engine.js";
import { runSignalBacktest, compareSignalSets } from "../signal-backtest.mjs";

const FRAME_MS = Object.freeze({ M1: 60_000, M5: 300_000, M15: 900_000 });


function assertExplicitCostModel(options = {}) {
  const required = ["spread", "slippage", "commissionPerUnit"];
  const missing = required.filter(key => !Object.prototype.hasOwnProperty.call(options, key));
  if (missing.length) {
    throw new Error("Backtest recherche refusé : coûts broker explicites requis (" + missing.join(", ") + "). Ne pas utiliser les coûts par défaut à zéro.");
  }
  for (const key of required) {
    if (!Number.isFinite(options[key]) || options[key] < 0) {
      throw new Error("Coût broker invalide : " + key + ".");
    }
  }
}

function assertChronological(candles, timeframe) {
  if (!Array.isArray(candles)) throw new Error("Historique " + timeframe + " manquant.");
  let previous = -Infinity;
  for (const [index, candle] of candles.entries()) {
    if (!candle || !Number.isFinite(candle.timestamp) ||
        candle.timestamp <= previous || candle.timestamp % FRAME_MS[timeframe] !== 0 ||
        ![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < Math.max(candle.open, candle.close) ||
        candle.low > Math.min(candle.open, candle.close) || candle.high < candle.low ||
        candle.isOpen === true) {
      throw new Error("Bougie " + timeframe + " invalide ou non clôturée à l’index " + index + ".");
    }
    previous = candle.timestamp;
  }
}

export function calculateBacktestAtr14(candles) {
  if (candles.length < 15) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i++) {
    const current = candles[i], previousClose = candles[i - 1].close;
    const value = Math.max(current.high - current.low,
      Math.abs(current.high - previousClose),
      Math.abs(current.low - previousClose));
    if (!Number.isFinite(value)) return null;
    ranges.push(value);
  }
  if (ranges.length < 14) return null;
  // Standard Wilder ATR(14): SMA seed, then recursive Wilder smoothing.
  let value = ranges.slice(0, 14).reduce((sum, item) => sum + item, 0) / 14;
  for (let i = 14; i < ranges.length; i++) {
    value = ((value * 13) + ranges[i]) / 14;
  }
  return value;
}

function frame(timeframe, candles) {
  return {
    timeframe,
    ok: true,
    analysis: {
      dataQuality: { ok: true },
      candles,
      indicators: {}
    }
  };
}

/**
 * Replays the challenger one M1 close at a time. Higher-timeframe candles are
 * admitted only after their full interval has closed, preventing look-ahead.
 * The emitted signal is entered by the backtester at the next M1 open.
 */
export function buildChallengerSignals({
  m1, m5, m15, instrument = "XAUUSD",
  stopAtrMultiple = 1.2, rewardRisk = 1.5
} = {}) {
  assertChronological(m1, "M1");
  assertChronological(m5, "M5");
  assertChronological(m15, "M15");
  if (!Number.isFinite(stopAtrMultiple) || stopAtrMultiple <= 0 ||
      !Number.isFinite(rewardRisk) || rewardRisk <= 0) {
    throw new Error("Multiplicateur ATR et ratio rendement/risque doivent être positifs.");
  }

  const signals = [];
  const diagnostics = { evaluatedBars: 0, candidates: 0, skippedNoAtr: 0, insufficientHistory: 0 };
  let m5Cursor = 0, m15Cursor = 0;
  let closedM5 = [], closedM15 = [];

  for (let i = 21; i < m1.length - 1; i++) {
    const closeTime = m1[i].timestamp + FRAME_MS.M1;
    while (m5Cursor < m5.length && m5[m5Cursor].timestamp + FRAME_MS.M5 <= closeTime) {
      closedM5.push(m5[m5Cursor++]);
    }
    while (m15Cursor < m15.length && m15[m15Cursor].timestamp + FRAME_MS.M15 <= closeTime) {
      closedM15.push(m15[m15Cursor++]);
    }

    const currentM1 = m1.slice(0, i + 1);
    if (currentM1.length < 22 || closedM5.length < 22) {
      diagnostics.insufficientHistory++;
      continue;
    }
    const volatility = calculateBacktestAtr14(currentM1);
    if (!Number.isFinite(volatility) || volatility <= 0) {
      diagnostics.skippedNoAtr++;
      continue;
    }

    diagnostics.evaluatedBars++;
    const challenger = buildIndicatorChallenger({
      instrument,
      results: [
        frame("M1", currentM1),
        frame("M5", closedM5),
        frame("M15", closedM15)
      ]
    });
    if (challenger.status !== "CANDIDATE" ||
        !["BUY", "SELL"].includes(challenger.direction)) continue;

    const stopDistance = volatility * stopAtrMultiple;
    signals.push({
      index: i,
      direction: challenger.direction,
      indicator: "TradePilot challenger (sweep + first FVG retest)",
      stopDistance,
      targetDistance: stopDistance * rewardRisk,
      evidenceScore: challenger.score,
      evidence: challenger.votes,
      signalCloseTimestamp: closeTime
    });
    diagnostics.candidates++;
  }

  return {
    signals,
    diagnostics,
    parameters: { instrument, stopAtrMultiple, rewardRisk },
    assumptions: {
      higherTimeframeAlignment: "M5/M15 candles are visible only after their full candle interval has closed.",
      signalTiming: "Candidate confirmed at M1 close; entry at the next M1 open.",
      riskDistances: "Stop = M1 ATR(14) × stopAtrMultiple; target = stop × rewardRisk.",
      status: "Research only; this output does not authorize production alerts or orders."
    }
  };
}

/** Run a price-unit research backtest; caller must supply broker-specific costs. */
export function runChallengerResearch(input, backtestOptions = {}) {
  assertExplicitCostModel(backtestOptions);
  const generated = buildChallengerSignals(input);
  const result = runSignalBacktest(input.m1, generated.signals, backtestOptions);
  return {
    ...result,
    diagnostics: generated.diagnostics,
    signalModel: generated.parameters,
    researchOnly: true,
    productionEligible: false,
    assumptions: {
      ...result.assumptions,
      ...generated.assumptions,
      pnlUnits: "Price units × abstract units; not broker account currency or MT5 lots without contract calibration."
    }
  };
}

/** Compare a precomputed champion signal set with the challenger on same bars/costs. */
export function compareChampionToChallenger(input, championSignals, backtestOptions = {}) {
  assertExplicitCostModel(backtestOptions);
  if (!Array.isArray(championSignals)) throw new Error("Fournissez les signaux du moteur champion.");
  const generated = buildChallengerSignals(input);
  return compareSignalSets(input.m1, [
    { name: "Champion", signals: championSignals },
    { name: "Challenger", signals: generated.signals }
  ], backtestOptions);
}


/**
 * Chronological out-of-sample evaluation in disjoint test windows.
 * The challenger is replayed causally over the full history, then only signals
 * whose decision candle belongs to each test window are scored. A warm-up
 * prefix is retained so indicators and structure have prior context.
 */
export function runWalkForwardComparison({
  m1, m5, m15, championSignals,
  instrument = "XAUUSD",
  testBars = 5_000,
  warmupBars = 500,
  stopAtrMultiple = 1.2,
  rewardRisk = 1.5,
  backtestOptions = {}
} = {}) {
  assertExplicitCostModel(backtestOptions);
  if (!Array.isArray(championSignals)) {
    throw new Error("Fournissez les signaux historiques du moteur champion.");
  }
  if (!Number.isInteger(testBars) || testBars < 100 ||
      !Number.isInteger(warmupBars) || warmupBars < 22) {
    throw new Error("testBars doit être >= 100 et warmupBars >= 22.");
  }
  assertChronological(m1, "M1");
  const generated = buildChallengerSignals({
    m1, m5, m15, instrument, stopAtrMultiple, rewardRisk
  });
  const folds = [];

  for (let testStart = warmupBars; testStart < m1.length - 2; testStart += testBars) {
    const testEnd = Math.min(m1.length, testStart + testBars);
    // Keep one final candle for next-open entry; no signal is admitted on it.
    const candles = m1.slice(testStart, testEnd);
    if (candles.length < 3) break;

    const challenger = generated.signals
      .filter(s => s.index >= testStart && s.index < testEnd - 1)
      .map(s => ({ ...s, index: s.index - testStart }));
    const champion = championSignals
      .filter(s => s.index >= testStart && s.index < testEnd - 1)
      .map(s => ({ ...s, index: s.index - testStart }));

    const comparison = compareSignalSets(candles, [
      { name: "Champion", signals: champion },
      { name: "Challenger", signals: challenger }
    ], backtestOptions);

    folds.push({
      fold: folds.length + 1,
      warmupStartTimestamp: m1[Math.max(0, testStart - warmupBars)].timestamp,
      testStartTimestamp: candles[0].timestamp,
      testEndTimestamp: candles[candles.length - 1].timestamp,
      bars: candles.length,
      comparison
    });
  }

  return {
    folds,
    diagnostics: generated.diagnostics,
    researchOnly: true,
    productionEligible: false,
    protocol: {
      method: "Expanding historical warm-up + disjoint chronological test windows",
      testBars,
      warmupBars,
      noRandomShuffle: true,
      noParameterOptimization: true,
      sameBarsAndCosts: true,
      limitation: "This is rolling out-of-sample evaluation, not proof of future profitability. Parameters must be frozen before reading fold results."
    }
  };
}
