import { buildPredatorMultiSetupSignal } from "./tradepilot-predator-challenger.js";
import {
  createPredatorShadowObservation,
  resolvePredatorShadowObservation
} from "./tradepilot-predator-shadow.js";

const finite = Number.isFinite;
const MAX_RECORDS = 500;
const STRATEGY_VERSION = "predator-pullback-reclaim-forward-v1";

/**
 * Forward-only journal for the isolated M1_PULLBACK_RECLAIM hypothesis.
 * Uses completed contiguous M1 feature windows, completed M5 boundaries,
 * synthetic Bid OHLC and executable-side BUY entry/exit. Never sends alerts.
 */
export function advancePredatorPullbackReclaimJournal(
  state = {}, bars = [], now = Date.now(), signalBuilder = buildPredatorMultiSetupSignal, spread = 0.22,
  higherTimeframes = {}
) {
  // 300 M1 candles are enough for the 240-bar virtual trade horizon; the
  // feature engine uses 200 M1 candles plus separately fetched M5/M15 history.
  if (!Array.isArray(bars) || bars.length < 200) {
    return Object.freeze({ ok: false, reason: "insufficient_closed_m1_history" });
  }
  if (!finite(spread) || spread < 0) return Object.freeze({ ok: false, reason: "invalid_spread" });

  const normalized = bars.slice(-400).map(bar => ({
    ts: Number(bar.ts), o: Number(bar.o), h: Number(bar.h), l: Number(bar.l), c: Number(bar.c)
  }));
  for (let i = 0; i < normalized.length; i += 1) {
    const bar = normalized[i];
    if (!Object.values(bar).every(finite) || !Number.isInteger(bar.ts) || bar.ts % 60 !== 0 ||
        bar.h < Math.max(bar.o, bar.c, bar.l) || bar.l > Math.min(bar.o, bar.c, bar.h) ||
        (i > 0 && bar.ts <= normalized[i - 1].ts)) {
      return Object.freeze({ ok: false, reason: "invalid_or_unsorted_m1_history" });
    }
  }

  const records = Array.isArray(state.records) ? [...state.records] : [];
  const cursor = Number.isInteger(state.lastProcessedTs) ? state.lastProcessedTs : null;

  // Resolve existing virtual positions with every newly available closed bar.
  for (const openRecord of records.filter(item => item.status === "OPEN")) {
    const entryIndex = normalized.findIndex(bar => bar.ts === openRecord.entryTs);
    if (entryIndex < 0) continue;
    const result = resolvePredatorShadowObservation(openRecord, normalized.slice(entryIndex));
    if (result.ok && result.observation.status !== "OPEN") {
      const index = records.findIndex(item => item.id === openRecord.id);
      records[index] = result.observation;
    } else if (result.ok) {
      const index = records.findIndex(item => item.id === openRecord.id);
      records[index] = result.observation;
    }
  }

  let startIndex = normalized.length - 2;
  if (cursor !== null) {
    const priorIndex = normalized.findIndex(bar => bar.ts === cursor);
    if (priorIndex >= 0) startIndex = Math.min(priorIndex + 1, normalized.length - 1);
  }

  let created = 0;
  let lastEvaluation = state.lastEvaluation || null;
  for (let i = startIndex; i < normalized.length - 1; i += 1) {
    const signalBar = normalized[i];
    const nextBar = normalized[i + 1];
    if (cursor !== null && signalBar.ts <= cursor) continue;
    if (signalBar.ts % 300 !== 240 || nextBar.ts !== signalBar.ts + 60) continue;
    if (records.some(item => item.status === "OPEN")) continue;
    if (records.some(item => item.signalTs === signalBar.ts)) continue;
    if (i < 199) continue;

    const signal = signalBuilder(normalized.slice(i - 199, i + 1), higherTimeframes);
    lastEvaluation = Object.freeze({
      signalTs: signalBar.ts,
      action: signal?.action || "WAIT",
      matchedPatterns: Array.isArray(signal?.matchedPatterns) ? [...signal.matchedPatterns] : [],
      reason: signal?.reason || null
    });

    // Strict isolation: only a standalone reclaim signal is tracked. If the
    // same candle also matches another setup family, it is deliberately skipped.
    if (signal?.action !== "BUY" || signal.status !== "SHADOW_ONLY" ||
        !Array.isArray(signal.matchedPatterns) || signal.matchedPatterns.length !== 1 ||
        signal.matchedPatterns[0] !== "M1_PULLBACK_RECLAIM") continue;

    const createdResult = createPredatorShadowObservation({
      signal, signalBar, nextBar, spread,
      strategyVersion: STRATEGY_VERSION,
      tpDistance: 5, slDistance: 5, maxHoldBars: 240
    });
    if (!createdResult.ok) continue;
    records.push(Object.freeze({
      ...createdResult.observation,
      matchedPatterns: ["M1_PULLBACK_RECLAIM"],
      mode: "SHADOW_ONLY"
    }));
    created += 1;
  }

  const newestEligibleSignalTs = normalized[normalized.length - 2].ts;
  const retained = records.slice(-MAX_RECORDS);
  const closed = retained.filter(item => item.status === "CLOSED");
  const tp = closed.filter(item => item.outcome === "TP").length;
  const sl = closed.filter(item => item.outcome === "SL").length;
  const timeout = closed.filter(item => item.outcome === "TIMEOUT").length;
  const gaps = retained.filter(item => item.status === "GAP").length;
  const resultState = Object.freeze({
    schema: "TRADEPILOT_PREDATOR_PULLBACK_RECLAIM_FORWARD_V1",
    strategyVersion: STRATEGY_VERSION,
    instrument: "XAUUSD",
    mode: "SHADOW_ONLY",
    liveTrading: false,
    updatedAt: new Date(now).toISOString(),
    lastProcessedTs: newestEligibleSignalTs,
    lastEvaluation,
    records: Object.freeze(retained)
  });
  return Object.freeze({
    ok: true, state: resultState, created,
    open: retained.filter(item => item.status === "OPEN").length,
    total: retained.length,
    stats: Object.freeze({ closed: closed.length, tp, sl, timeout, gaps,
      resolvedTpSlWinRate: tp + sl ? Number((tp / (tp + sl) * 100).toFixed(2)) : null }),
    lastEvaluation
  });
}
