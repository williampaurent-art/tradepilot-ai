import { buildAbsorptionSimilaritySignal } from "./tradepilot-absorption-similarity.js";
import {
  createPredatorShadowObservation,
  resolvePredatorShadowObservation
} from "./tradepilot-predator-shadow.js";

const finite = Number.isFinite;
const MAX_RECORDS = 500;

/**
 * Convert BiQuote Mid OHLC bars into synthetic Bid OHLC using a fixed spread.
 * Entry Ask is then reconstructed by adding the full spread to Bid open.
 */
export function convertMidCandlesToSyntheticBid(bars = [], spread = 0.22) {
  if (!Array.isArray(bars) || !Number.isFinite(spread) || spread < 0) {
    return Object.freeze({ ok: false, reason: "invalid_mid_candle_input" });
  }
  const halfSpread = spread / 2;
  // BiQuote marks bars reconstructed after an outage as backfilled; their
  // price basis may differ from ordinary Mid candles, so never mix them in.
  const converted = bars.filter((bar) => bar?.backfilled !== true).map((bar) => ({
    ts: Math.floor(Number(bar.time) / 1000),
    o: Number(bar.open) - halfSpread,
    h: Number(bar.high) - halfSpread,
    l: Number(bar.low) - halfSpread,
    c: Number(bar.close) - halfSpread
  }));
  if (converted.some((bar) => !Object.values(bar).every(finite) ||
      !Number.isInteger(bar.ts) || bar.ts % 60 !== 0 ||
      bar.h < Math.max(bar.o, bar.c, bar.l) ||
      bar.l > Math.min(bar.o, bar.c, bar.h))) {
    return Object.freeze({ ok: false, reason: "invalid_mid_candle_values" });
  }
  return Object.freeze({ ok: true, bars: Object.freeze(converted) });
}


/**
 * Advance a frozen, forward-only shadow journal using closed contiguous M1 bars.
 * Bars use Unix seconds and Bid OHLC. No network, alerts, or order execution.
 */
export function advancePredatorShadowJournal(state = {}, bars = [], now = Date.now(), signalBuilder = buildAbsorptionSimilaritySignal, spread = 0.22) {
  if (!Array.isArray(bars) || bars.length < 200) {
    return Object.freeze({ ok: false, reason: "insufficient_closed_m1_history" });
  }
  const normalized = bars.slice(-250).map((bar) => ({
    ts: Number(bar.ts), o: Number(bar.o), h: Number(bar.h),
    l: Number(bar.l), c: Number(bar.c)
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
  let lastProcessedTs = Number.isInteger(state.lastProcessedTs) ? state.lastProcessedTs : null;
  let startIndex = normalized.length - 2;
  if (lastProcessedTs !== null) {
    const priorIndex = normalized.findIndex((bar) => bar.ts === lastProcessedTs);
    if (priorIndex >= 0) startIndex = Math.min(priorIndex + 1, normalized.length - 1);
    // If the previous cursor fell outside the source window, only observe the
    // newest completed candle; never fabricate backfilled entries.
  }

  let created = 0;
  let resolved = 0;
  let lastEvaluation = null;
  let lastBoundaryEvaluation = state.lastBoundaryEvaluation || null;
  for (let i = 0; i < normalized.length; i += 1) {
    const openRecord = records.find((item) => item.status === "OPEN");
    if (openRecord) {
      const entryIndex = normalized.findIndex((bar) => bar.ts === openRecord.entryTs);
      if (entryIndex >= 0 && i >= entryIndex) {
        const result = resolvePredatorShadowObservation(openRecord, normalized.slice(entryIndex, i + 1));
        if (result.ok && result.observation.status !== "OPEN") {
          const index = records.findIndex((item) => item.id === openRecord.id);
          records[index] = result.observation;
          resolved += 1;
        }
      }
    }

    if (i < startIndex || i >= normalized.length - 1) continue;
    const signalBar = normalized[i];
    if (lastProcessedTs !== null && signalBar.ts <= lastProcessedTs) continue;
    if (records.some((item) => item.status === "OPEN")) continue;
    if (records.some((item) => item.signalTs === signalBar.ts)) continue;
    if (i < 199 || normalized[i + 1].ts !== signalBar.ts + 60) continue;

    if (signalBar.ts % 300 !== 240) {
      lastEvaluation = Object.freeze({
        signalTs: signalBar.ts, action: "WAIT",
        reason: "awaiting_completed_utc_m5_boundary", features: null
      });
      continue;
    }

    const signal = signalBuilder(normalized.slice(i - 199, i + 1));
    lastEvaluation = Object.freeze({ signalTs: signalBar.ts, action: signal.action || "WAIT", reason: signal.reason || null, features: signal.features || null });
    lastBoundaryEvaluation = lastEvaluation;
    if (!["BUY", "SELL"].includes(signal.action) || signal.status !== "SHADOW_ONLY") continue;
    const createdResult = createPredatorShadowObservation({
      signal, signalBar, nextBar: normalized[i + 1],
      spread, strategyVersion: "absorption-bidirectional-v2",
      tpDistance: 5, slDistance: 5, maxHoldBars: 240
    });
    if (!createdResult.ok) continue;
    records.push(createdResult.observation);
    created += 1;
  }

  // The newest closed candle cannot be a signal until its following M1
  // candle exists. Persist the newest eligible signal candle as the cursor.
  const newestEligibleSignalTs = normalized[normalized.length - 2].ts;
  return Object.freeze({
    ok: true,
    state: Object.freeze({
      schema: "TRADEPILOT_PREDATOR_FORWARD_SHADOW_V1",
      strategyVersion: "absorption-bidirectional-v2",
      instrument: "XAUUSD",
      updatedAt: new Date(now).toISOString(),
      lastProcessedTs: newestEligibleSignalTs,
      lastBoundaryEvaluation,
      records: Object.freeze(records.slice(-MAX_RECORDS))
    }),
    created, resolved,
    // Prefer the last real M5-boundary strategy evaluation; non-boundary M1
    // candles must not hide the result of the last completed M5 evaluation.
    lastEvaluation: lastBoundaryEvaluation || lastEvaluation,
    latestEvaluation: lastEvaluation,
    lastProcessedTs: newestEligibleSignalTs,
    open: records.filter((item) => item.status === "OPEN").length,
    total: Math.min(records.length, MAX_RECORDS)
  });
}
