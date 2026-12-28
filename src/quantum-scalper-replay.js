import { evaluateQuantumTradeOutcome } from "./quantum-scalper-validation.js";
import { buildQuantumPerformanceReport } from "./quantum-scalper-statistics.js";
import { estimateQuantumExecutionCost } from "./quantum-scalper-execution-costs.js";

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
  executionCostModelByInstrument = {},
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


  const trainEnd = Math.floor(sortedSignals.length * trainRatio);
  const validationEnd = trainEnd + Math.floor(sortedSignals.length * validationRatio);
  const trainBoundary = sortedSignals[trainEnd]?.timestamp ?? Infinity;
  const testBoundary = sortedSignals[validationEnd]?.timestamp ?? Infinity;

  // Isolate each split's outcome horizon to prevent cross-split leakage.
  const trades = sortedSignals.map((snapshot, index) => {
    const history = preparedCandles[snapshot.instrument] || [];
    const splitEndExclusive = index < trainEnd ? trainBoundary
      : index < validationEnd ? testBoundary : Infinity;
    const future = history.filter(bar =>
      bar.time > snapshot.timestamp && bar.time < splitEndExclusive
    );
    const configuredCost = roundTripCostByInstrument[snapshot.instrument] ?? 0;
    const costModel = executionCostModelByInstrument[snapshot.instrument];
    const estimated = costModel
      ? estimateQuantumExecutionCost({ ...costModel, ...(snapshot.quote || {}) })
      : { status: "OK", totalPriceUnits: 0 };
    const outcome = estimated.status !== "OK"
      ? { status: "INVALID", reason: "Execution-cost model invalid: " + estimated.reason }
      : evaluateQuantumTradeOutcome({
          signal: snapshot.signal,
          candles: future.slice(0, maxBars),
          maxBars,
          roundTripCost: configuredCost + estimated.totalPriceUnits
        });
    return {
      id: snapshot.id,
      instrument: snapshot.instrument,
      signalTimestamp: snapshot.timestamp,
      split: index < trainEnd ? "train" : index < validationEnd ? "validation" : "test",
      outcomeCutoffExclusive: finite(splitEndExclusive) ? splitEndExclusive : null,
      firstOutcomeBarTimestamp: future[0]?.time ?? null,
      lastOutcomeBarTimestamp: future[Math.min(future.length, maxBars) - 1]?.time ?? null,
      executionCost: estimated.status === "OK" ? estimated : null,
      outcome
    };
  });

  const train = trades.filter(row => row.split === "train");
  const validation = trades.filter(row => row.split === "validation");
  const test = trades.filter(row => row.split === "test");
  const summarize = rows => buildQuantumPerformanceReport(rows.map(row => row.outcome));
  return {
    status: "OK",
    methodology: {
      ordering: "Chronological by signal timestamp.",
      lookAheadProtection: "Only candles with timestamp strictly greater than the signal timestamp are evaluated.",
      split: "Chronological train / validation / untouched final test; no random shuffling. Outcome candles are clipped at each split boundary to prevent cross-split leakage.",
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


/**
 * Generate signals in a strict point-in-time replay, rather than replaying
 * precomputed snapshots. All timestamps are Unix milliseconds.
 *
 * barsByTimeframe values use { openTime, closeTime, open, high, low, close }.
 * analyzeFrame receives only candles whose closeTime <= decisionTime.
 * getQuote must return { timestamp, bid, ask, ... } at/before decisionTime.
 * Confirmed trades are filled at the next M1 executable open (Ask for BUY,
 * Bid for SELL); the original SL/TP distances are translated to that fill.
 * If the next open has already crossed the original stop, the entry is skipped.
 * Future M1 candles are isolated and used only by the outcome evaluator.
 */
export async function replayQuantumScalperPointInTime({
  instrument = "XAUUSD",
  barsByTimeframe = {},
  decisionTimes = [],
  getQuote,
  analyzeFrame,
  buildSignal,
  marketOpen = true,
  calendar = null,
  getCalendar,
  getMarketOpen,
  getRoundTripCost,
  maxQuoteAgeSeconds = 60,
  maxOutcomeBars = 60,
  roundTripCost = 0
} = {}) {
  const { buildQuantumScalpingSignal } = await import("./quantum-scalper-engine.js");
  const signalBuilder = buildSignal || buildQuantumScalpingSignal;
  if (!barsByTimeframe || typeof barsByTimeframe !== "object" ||
      !Array.isArray(decisionTimes) || typeof getQuote !== "function" ||
      typeof analyzeFrame !== "function" || typeof signalBuilder !== "function" ||
      (getCalendar !== undefined && typeof getCalendar !== "function") ||
      (getMarketOpen !== undefined && typeof getMarketOpen !== "function") ||
      (getRoundTripCost !== undefined && typeof getRoundTripCost !== "function") ||
      !finite(maxQuoteAgeSeconds) || maxQuoteAgeSeconds < 0 ||
      !Number.isInteger(maxOutcomeBars) || maxOutcomeBars < 1 ||
      !finite(roundTripCost) || roundTripCost < 0) {
    throw new TypeError("Point-in-time replay configuration is invalid.");
  }

  for (const [timeframe, bars] of Object.entries(barsByTimeframe)) {
    if (!Array.isArray(bars)) throw new TypeError(timeframe + " bars must be an array.");
    let previousOpen = -Infinity, previousClose = -Infinity;
    for (const bar of bars) {
      const valid = finite(bar?.openTime) && finite(bar?.closeTime) &&
        bar.openTime < bar.closeTime && finite(bar.open) && finite(bar.high) &&
        finite(bar.low) && finite(bar.close) &&
        bar.high >= Math.max(bar.open, bar.close, bar.low) &&
        bar.low <= Math.min(bar.open, bar.close, bar.high);
      if (!valid || bar.openTime <= previousOpen || bar.closeTime <= previousClose ||
          bar.openTime < previousClose) {
        throw new TypeError(timeframe + " bars must be valid, non-overlapping and strictly chronological.");
      }
      previousOpen = bar.openTime;
      previousClose = bar.closeTime;
    }
  }

  let previousDecision = -Infinity;
  for (const time of decisionTimes) {
    if (!finite(time) || time <= previousDecision) {
      throw new TypeError("Decision times must be finite and strictly increasing.");
    }
    previousDecision = time;
  }

  const m1 = barsByTimeframe.M1 || [];
  const records = [];
  for (const decisionTime of decisionTimes) {
    const results = [];
    for (const [timeframe, bars] of Object.entries(barsByTimeframe)) {
      const available = bars.filter(bar => bar.closeTime <= decisionTime)
        .map(bar => Object.freeze({ ...bar }));
      if (!available.length) {
        results.push({ timeframe, ok: false, reason: "NO_CLOSED_BARS" });
        continue;
      }
      const analysis = await analyzeFrame({
        timeframe, decisionTime, candles: Object.freeze(available)
      });
      results.push(analysis
        ? { timeframe, ok: true, analysis }
        : { timeframe, ok: false, reason: "ANALYSIS_UNAVAILABLE" });
    }

    const rawQuote = await getQuote({ decisionTime });
    const quote = rawQuote && finite(rawQuote.timestamp) && rawQuote.timestamp <= decisionTime
      ? { ...rawQuote, quoteAgeSeconds: (decisionTime - rawQuote.timestamp) / 1000 }
      : rawQuote ? { ...rawQuote, quoteAgeSeconds: Infinity } : null;
    // Preserve Infinity for future-dated/invalid quote timestamps so the
    // caller and tests can distinguish them from merely stale observations.
    if (quote && finite(quote.quoteAgeSeconds) && quote.quoteAgeSeconds > maxQuoteAgeSeconds) {
      quote.quoteAgeSeconds = maxQuoteAgeSeconds + 1;
    }

    const calendarAtDecision = getCalendar ? await getCalendar({ decisionTime }) : calendar;
    const marketOpenAtDecision = getMarketOpen ? await getMarketOpen({ decisionTime }) : marketOpen;
    const costAtDecision = getRoundTripCost ? await getRoundTripCost({ decisionTime, instrument, quote }) : roundTripCost;
    if (!finite(costAtDecision) || costAtDecision < 0) {
      throw new TypeError("Point-in-time replay cost must be a finite non-negative price distance.");
    }
    const signal = await signalBuilder({
      instrument, results, quote, marketOpen: marketOpenAtDecision,
      calendar: calendarAtDecision, now: decisionTime,
      options: { maxQuoteAgeSeconds }
    });
    const futureM1 = m1.filter(bar => bar.openTime >= decisionTime)
      .map(bar => {
        // With bid/ask OHLC history, a BUY is opened at ask and closed at bid;
        // a SELL is opened at bid and closed at ask. Mid prices are only a
        // fallback for legacy fixtures without side-specific candles.
        const executable = signal?.direction === "BUY" ? bar.bid
          : signal?.direction === "SELL" ? bar.ask : null;
        const entrySide = signal?.direction === "BUY" ? bar.ask
          : signal?.direction === "SELL" ? bar.bid : null;
        const prices = executable || bar;
        // Exits use the closing side (Bid for BUY, Ask for SELL); entry uses
        // the opposite side (Ask for BUY, Bid for SELL).
        return {
          open: prices.open ?? bar.open,
          entryOpen: entrySide?.open ?? bar.open,
          high: prices.high, low: prices.low, close: prices.close
        };
      });
    // A signal is observed at the decision close, but a historical order
    // cannot be assumed filled at that already-known quote. Model entry at
    // the first executable quote of the next M1 bar.
    const originalPlan = signal?.tradePlan;
    const nextBar = futureM1[0];
    const nextBarEntry = nextBar?.entryOpen ?? nextBar?.open;
    const validPlan = signal?.status === "CONFIRMED" &&
      originalPlan && finite(originalPlan.entry) &&
      finite(originalPlan.stopLoss) && finite(originalPlan.takeProfit);
    const crossedOriginalStopBeforeEntry = validPlan && finite(nextBarEntry) &&
      (signal.direction === "BUY"
        ? nextBarEntry <= originalPlan.stopLoss
        : signal.direction === "SELL" ? nextBarEntry >= originalPlan.stopLoss : true);
    const entryDelta = validPlan && finite(nextBarEntry)
      ? nextBarEntry - originalPlan.entry : 0;
    const executionSignal = validPlan && finite(nextBarEntry) && !crossedOriginalStopBeforeEntry
      ? {
          ...signal,
          tradePlan: {
            ...originalPlan,
            entry: nextBarEntry,
            stopLoss: originalPlan.stopLoss + entryDelta,
            takeProfit: originalPlan.takeProfit + entryDelta
          }
        }
      : signal;
    const outcome = signal?.status !== "CONFIRMED" ? null
      : !nextBar ? { status: "PENDING", barsObserved: 0, reason: "NO_NEXT_M1_BAR" }
        : crossedOriginalStopBeforeEntry
          ? { status: "SKIPPED", reason: "ENTRY_INVALIDATED_BEFORE_NEXT_BAR_FILL" }
          : evaluateQuantumTradeOutcome({
              signal: executionSignal, candles: futureM1.slice(0, maxOutcomeBars),
              maxBars: maxOutcomeBars, roundTripCost: costAtDecision
            });

    records.push({
      decisionTime,
      entryExecution: signal?.status === "CONFIRMED" ? {
        status: crossedOriginalStopBeforeEntry ? "SKIPPED" : nextBar ? "FILLED" : "PENDING",
        price: crossedOriginalStopBeforeEntry || !nextBar ? null : nextBarEntry,
        source: nextBar ? (signal.direction === "BUY" ? "ASK_OPEN_NEXT_M1" : "BID_OPEN_NEXT_M1") : null,
        originalSignalEntry: originalPlan?.entry ?? null,
        originalStopLoss: originalPlan?.stopLoss ?? null,
        originalTakeProfit: originalPlan?.takeProfit ?? null
      } : null,
      availableBars: Object.fromEntries(results.map(row => [
        row.timeframe, row.ok ? row.analysis.candles?.length ?? 0 : 0
      ])),
      quoteTimestamp: quote?.timestamp ?? null,
      quoteAgeSeconds: quote?.quoteAgeSeconds ?? null,
      marketOpen: marketOpenAtDecision,
      calendarStatus: calendarAtDecision?.status || "NOT_SUPPLIED",
      roundTripCost: costAtDecision,
      signal,
      outcome
    });
  }

  const outcomes = records.map(record => record.outcome).filter(Boolean);
  return {
    instrument: String(instrument).toUpperCase().replace("/", ""),
    decisions: records.length,
    outcomes: outcomes.length,
    performance: buildQuantumPerformanceReport(outcomes),
    records,
    execution: "RESEARCH_ONLY",
    liveTrading: false,
    note: "Analyse limitée aux données disponibles à l'instant de décision ; bougies futures réservées à l'évaluation."
  };
}
