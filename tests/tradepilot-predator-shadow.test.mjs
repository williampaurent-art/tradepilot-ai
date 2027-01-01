import test from "node:test";
import assert from "node:assert/strict";
import {
  createPredatorShadowObservation,
  resolvePredatorShadowObservation,
  appendPredatorShadowObservation
} from "../src/tradepilot-predator-shadow.js";

const signal = { action: "BUY", status: "SHADOW_ONLY" };
const signalBar = { ts: 1_700_000_040, o: 2000, h: 2001, l: 1999, c: 2000.5 };
const nextBar = { ts: signalBar.ts + 60, o: 2000, h: 2001, l: 1999, c: 2000.2 };

function observation(overrides = {}) {
  const result = createPredatorShadowObservation({ signal, signalBar, nextBar, ...overrides });
  assert.equal(result.ok, true);
  return result.observation;
}

test("creates a deterministic BUY observation at next contiguous M1 Ask open", () => {
  const item = observation();
  assert.equal(item.entryPrice, 2000.22);
  assert.equal(item.tpPrice, 2005.22);
  assert.equal(item.slPrice, 1995.22);
  assert.equal(item.status, "OPEN");
  assert.equal(item.id, `XAUUSD:absorption-v1:BUY:${signalBar.ts}`);
});

test("rejects a signal before its UTC M5 candle is complete", () => {
  assert.equal(createPredatorShadowObservation({
    signal, signalBar: { ...signalBar, ts: signalBar.ts - 1 }, nextBar
  }).reason, "signal_bar_not_closed_m5_boundary");
});

test("rejects gaps between signal and executable next bar", () => {
  assert.equal(createPredatorShadowObservation({
    signal, signalBar, nextBar: { ...nextBar, ts: nextBar.ts + 60 }
  }).reason, "next_bar_not_contiguous");
});

test("resolves TP from Bid high and keeps immutable original entry", () => {
  const item = observation();
  const result = resolvePredatorShadowObservation(item, [
    nextBar,
    { ts: nextBar.ts + 60, o: 2000, h: 2006, l: 1999, c: 2004 }
  ]);
  assert.equal(result.observation.outcome, "TP");
  assert.equal(result.observation.exitPrice, item.tpPrice);
  assert.equal(item.status, "OPEN");
});

test("counts same-candle TP and SL collision as SL first", () => {
  const item = observation();
  const result = resolvePredatorShadowObservation(item, [
    { ...nextBar, h: item.tpPrice + 1, l: item.slPrice - 1 }
  ]);
  assert.equal(result.observation.outcome, "SL");
});

test("marks a quote interruption as GAP at last executable Bid close", () => {
  const item = observation();
  const last = nextBar;
  const result = resolvePredatorShadowObservation(item, [
    last,
    { ...nextBar, ts: nextBar.ts + 120, o: 2001, h: 2002, l: 2000, c: 2001.5 }
  ]);
  assert.equal(result.observation.outcome, "GAP");
  assert.equal(result.observation.exitPrice, last.c);
});

test("does not call an unfinished horizon a loss or win", () => {
  const item = observation({ maxHoldBars: 3 });
  const result = resolvePredatorShadowObservation(item, [nextBar]);
  assert.equal(result.observation.status, "OPEN");
  assert.equal(result.observation.outcome, null);
});

test("deduplicates identical observation IDs and rejects conflicting duplicates", () => {
  const item = observation();
  const first = appendPredatorShadowObservation([], item);
  assert.equal(first.inserted, true);
  assert.equal(appendPredatorShadowObservation(first.records, item).inserted, false);
  assert.equal(appendPredatorShadowObservation(first.records, { ...item, entryPrice: 1 }).reason,
    "observation_id_conflict");
});


test("creates a SELL observation at next contiguous M1 Bid open with mirrored targets", () => {
  const result = createPredatorShadowObservation({
    signal: { action: "SELL", status: "SHADOW_ONLY" }, signalBar, nextBar,
    spread: 0.22, strategyVersion: "absorption-bidirectional-v2"
  });
  assert.equal(result.ok, true);
  assert.equal(result.observation.entryPrice, 2000);
  assert.equal(result.observation.tpPrice, 1995);
  assert.equal(result.observation.slPrice, 2005);
  assert.equal(result.observation.action, "SELL");
});

test("resolves SELL TP from Bid low and SELL SL from Bid high", () => {
  const opened = createPredatorShadowObservation({
    signal: { action: "SELL", status: "SHADOW_ONLY" }, signalBar, nextBar,
    spread: 0.22, strategyVersion: "absorption-bidirectional-v2"
  }).observation;
  const tp = resolvePredatorShadowObservation(opened, [
    nextBar, { ts: nextBar.ts + 60, o: 2000, h: 2001, l: 1994, c: 1996 }
  ]);
  assert.equal(tp.observation.outcome, "TP");
  const sl = resolvePredatorShadowObservation(opened, [
    nextBar, { ts: nextBar.ts + 60, o: 2000, h: 2006, l: 1999, c: 2004 }
  ]);
  assert.equal(sl.observation.outcome, "SL");
});
