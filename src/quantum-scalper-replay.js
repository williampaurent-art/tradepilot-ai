import { evaluateQuantumTradeOutcome } from "./quantum-scalper-validation.js";
import { buildQuantumPerformanceReport } from "./quantum-scalper-statistics.js";

const finite = value => typeof value === "number" && Number.isFinite(value);
const round = (value, digits = 3) => Number(value.toFixed(digits));

/**
 * Replay immutable, precomputed signal snapshots against strictly later bars.
 * This intentionally does NOT generate indicators or signals from future data:
 * signal generation must have been frozen at each decision timestamp.
 *
 * candlesByInstrument: { XAUUSD: [{ time, open, high, low, close }, ...] }
 * Signal snapshot: { id, instrument, timestamp, signal }
 */
export function runQuantumHistoricalReplay({
  signalSnapshots = [],
  candlesByInstrument = {},
  roundTripCostByInstrument = {},
  maxBars = 60,
  trainRatio = 0.6,
  validationRatio = 0.2
} = {}) {
  const errors = [];
  if (!Array.isArray(signalSnapshots) || !signalSnapshots.length) {
    return { status: "INVALID_INPUT", errors: ["Aucun snapshot de signal fourni."], trades: [], splits: null };
  }
  if (!Number.isInteger(maxBars) || maxBars < 1 ||
      !finite(trainRatio) || !finite(validationRatio) ||
      trainRatio <= 0 || validationRatio <= 0 || trainRatio + validationRatio >= 1) {
    return { status: "INVALID_INPUT", errors: ["Horizon ou ratios de séparation invalides."], trades: [], splits: null };
  }

  const sortedSignals = [...signalSnapshots].sort((a, b) => a.timestamp - b.timestamp);
  const seenIds = new Set();
  for (const snapshot of sortedSignals) {
    if (!snapshot || !finite(snapshot.timestamp) || !snapshot.instrument ||
        !snapshot.signal || !snapshot.id || seenIds.has(snapshot.id)) {
      errors.push("Snapshot invalide, sans identifiant unique, horodatage ou signal.");
      continue;
    }
    seenIds.add(snapshot.id);
  }
  if (errors.length) return { status: "INVALID_INPUT", errors, trades: [], splits: null };

  const preparedCandles = {};
  for (const [instrument, rows] of Object.entries(candlesByInstrument)) {
    if (!Array.isArray(rows)) {
      errors.push("Historique invalide pour " + instrument + ".");
      continue;
    }
    let previous = -Infinity;
    preparedCandles[instrument] = [];
    for (const bar of rows) {
      if (!finite(bar?.time) || !finite(bar?.high) || !finite(bar?.low) ||
          !finite(bar?.close) || bar.high < bar.low || bar.time <= previous) {
        errors.push("Bougies invalides ou non chronologiques pour " + instrument + ".");
        break;
      }
      previous = bar.time;
      preparedCandles[instrument].push(bar);
    }
  }
  if (errors.length) return { status: "INVALID_INPUT", errors, trades: [], splits: null };

  const trades = sortedSignals.map(snapshot => {
    const history = preparedCandles[snapshot.instrument] || [];
    // Strictly later timestamps prevent the signal candle from entering its own outcome.
    const future = history.filter(bar => bar.time > snapshot.timestamp);
    const cost = roundTripCostByInstrument[snapshot.instrument] ?? 0;
    const outcome = evaluateQuantumTradeOutcome({
      signal: snapshot.signal,
      candles: future.slice(0, maxBars),
      maxBars,
      roundTripCost: cost
    });
    return {
      id: snapshot.id,
      instrument: snapshot.instrument,
      signalTimestamp: snapshot.timestamp,
      firstOutcomeBarTimestamp: future[0]?.time ?? null,
      outcome
    };
  });

  const trainEnd = Math.floor(trades.length * trainRatio);
  const validationEnd = trainEnd + Math.floor(trades.length * validationRatio);
  const train = trades.slice(0, trainEnd);
  const validation = trades.slice(trainEnd, validationEnd);
  const test = trades.slice(validationEnd);
  const summarize = rows => buildQuantumPerformanceReport(rows.map(row => row.outcome));
  return {
    status: "OK",
    methodology: {
      ordering: "Chronological by signal timestamp.",
      lookAheadProtection: "Only candles with timestamp strictly greater than the signal timestamp are evaluated.",
      split: "Chronological train / validation / untouched final test; no random shuffling.",
      ambiguity: "If TP and SL are touched in one OHLC candle, stop is assumed first.",
      costs: "Per-instrument round-trip cost deducted in instrument price units.",
      warning: "This replay evaluates frozen signal snapshots; it does not prove that the signal-generation pipeline itself was free of look-ahead bias."
    },
    counts: { total: trades.length, train: train.length, validation: validation.length, test: test.length },
    reports: {
      train: summarize(train),
      validation: summarize(validation),
      untouchedTest: summarize(test)
    },
    trades,
    liveTrading: false
  };
}
