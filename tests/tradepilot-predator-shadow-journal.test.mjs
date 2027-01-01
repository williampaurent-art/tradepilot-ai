import test from "node:test";
import assert from "node:assert/strict";
import { advancePredatorShadowJournal, convertMidCandlesToSyntheticBid } from "../src/tradepilot-predator-shadow-journal.js";
import { createPredatorShadowObservation } from "../src/tradepilot-predator-shadow.js";

function motifBars() {
  const bars = [];
  let close = 2000;
  const signalTs = 1_699_974_240;
  const startTs = signalTs - 199 * 60;
  for (let i = 0; i < 200; i += 1) {
    const open = close;
    if (i >= 186 && i < 199) close -= 0.3;
    else close += 0.3;
    const wide = i >= 186 ? 1.0 : 0.1;
    const high = Math.max(open, close) + wide;
    const low = Math.min(open, close) - wide;
    bars.push({ ts: startTs + i * 60, o: open, h: high, l: low, c: close });
  }
  // Ensure the completed signal candle has a mid-range close and positive range.
  const last = bars[199];
  const mid = (last.h + last.l) / 2;
  bars[199] = { ...last, c: mid };
  bars.push({ ts: signalTs + 60, o: mid, h: mid + 0.1, l: mid - 0.1, c: mid });
  return bars;
}

test("converts BiQuote Mid OHLC into synthetic Bid using half the fixed spread", () => {
  const result = convertMidCandlesToSyntheticBid([{
    time: 1_699_974_240_000, open: 2000, high: 2002, low: 1998, close: 2001
  }], 0.22);
  assert.equal(result.ok, true);
  assert.deepEqual(result.bars[0], {
    ts: 1_699_974_240, o: 1999.89, h: 2001.89, l: 1997.89, c: 2000.89
  });
});

test("excludes BiQuote backfilled candles from synthetic Bid conversion", () => {
  const result = convertMidCandlesToSyntheticBid([
    { time: 1_699_974_240_000, open: 2000, high: 2002, low: 1998, close: 2001 },
    { time: 1_699_974_300_000, open: 2001, high: 2003, low: 2000, close: 2002, backfilled: true }
  ], 0.22);
  assert.equal(result.ok, true);
  assert.equal(result.bars.length, 1);
  assert.equal(result.bars[0].ts, 1_699_974_240);
});

test("first journal cycle inspects only the newest completed signal/entry pair", () => {
  const result = advancePredatorShadowJournal({}, motifBars(), 1_800_000_000_000);
  assert.equal(result.ok, true);
  assert.equal(result.state.lastProcessedTs, 1_699_974_240);
  assert.equal(result.created, 1);
  assert.equal(result.state.records.length, 1);
  assert.equal(result.state.records[0].status, "OPEN");
  assert.ok(Array.isArray(result.state.records));
});

test("does not use future candles to close a position before later signals", () => {
  const priorSignalTs = 1_699_974_240;
  const startTs = priorSignalTs - 189 * 60;
  const bars = Array.from({ length: 250 }, (_, i) => ({
    ts: startTs + i * 60, o: 1000, h: 1001, l: 999, c: 1000
  }));
  bars[210] = { ...bars[210], h: 1006 };
  const initial = createPredatorShadowObservation({
    signal: { action: "BUY", status: "SHADOW_ONLY" },
    signalBar: bars[189], nextBar: bars[190], spread: 0.22
  });
  assert.equal(initial.ok, true);
  const result = advancePredatorShadowJournal(
    { lastProcessedTs: priorSignalTs, records: [initial.observation] },
    bars, Date.now(), () => ({ action: "BUY", status: "SHADOW_ONLY" })
  );
  assert.equal(result.ok, true);
  assert.equal(result.resolved, 1);
  assert.equal(result.created, 1);
  assert.equal(result.state.records[0].outcome, "TP");
  assert.equal(result.state.records[0].exitTs, bars[210].ts);
  assert.equal(result.state.records[1].signalTs, bars[214].ts);
});

test("does not use future candles to close a position before they arrive", () => {
  const priorSignalTs = 1_699_974_240;
  const startTs = priorSignalTs - 189 * 60;
  const bars = Array.from({ length: 250 }, (_, i) => ({
    ts: startTs + i * 60, o: 1000, h: 1001, l: 999, c: 1000
  }));
  bars[210] = { ...bars[210], h: 1006 };
  const initial = createPredatorShadowObservation({
    signal: { action: "BUY", status: "SHADOW_ONLY" },
    signalBar: bars[189], nextBar: bars[190], spread: 0.22
  });
  assert.equal(initial.ok, true);
  const state = { lastProcessedTs: priorSignalTs, records: [initial.observation] };
  const first = advancePredatorShadowJournal(
    state, bars.slice(0, 205), Date.now(), () => ({ action: "WAIT" })
  );
  assert.equal(first.ok, true);
  assert.equal(first.resolved, 0);
  assert.equal(first.state.records[0].status, "OPEN");
  const second = advancePredatorShadowJournal(
    first.state, bars.slice(0, 220), Date.now(), () => ({ action: "WAIT" })
  );
  assert.equal(second.ok, true);
  assert.equal(second.resolved, 1);
  assert.equal(second.state.records[0].outcome, "TP");
  assert.equal(second.state.records[0].exitTs, bars[210].ts);
});

test("journal cursor prevents replaying the same completed candle pair", () => {
  const bars = motifBars();
  const first = advancePredatorShadowJournal({}, bars);
  assert.equal(first.ok, true);
  const second = advancePredatorShadowJournal(first.state, bars);
  assert.equal(second.ok, true);
  assert.equal(second.created, 0);
  assert.equal(second.state.records.length, first.state.records.length);
});

test("rejects timestamps that are not aligned to UTC minute boundaries", () => {
  const bars = motifBars();
  bars[199] = { ...bars[199], ts: bars[199].ts + 1 };
  assert.equal(advancePredatorShadowJournal({}, bars).reason, "invalid_or_unsorted_m1_history");
});

test("invalid or out-of-order candle feed is rejected", () => {
  const bars = motifBars();
  bars[100] = { ...bars[100], ts: bars[99].ts };
  assert.equal(advancePredatorShadowJournal({}, bars).reason, "invalid_or_unsorted_m1_history");
});


test("exposes the latest WAIT reason and measured features without creating an observation", () => {
  const bars = motifBars();
  const result = advancePredatorShadowJournal({}, bars, Date.now(), () => ({
    action: "WAIT", status: "SHADOW_ONLY", reason: "no_volatility_exhaustion_match",
    features: { atr14_over_atr50: 1.1, rsi14: 52, close_location: 0.7, utc_hour: 15, return_15_atr: 0.22 }
  }));
  assert.equal(result.ok, true);
  assert.equal(result.created, 0);
  assert.equal(result.lastEvaluation.reason, "no_volatility_exhaustion_match");
  assert.equal(result.lastEvaluation.features.rsi14, 52);
});


test("does not run indicator evaluation on non-M5-boundary candles", () => {
  const bars = motifBars().map((bar) => ({ ...bar, ts: bar.ts + 60 }));
  let builderCalls = 0;
  const result = advancePredatorShadowJournal({}, bars, Date.now(), () => {
    builderCalls += 1;
    return { action: "WAIT", status: "SHADOW_ONLY", reason: "should_not_run" };
  });
  assert.equal(result.ok, true);
  assert.equal(builderCalls, 0);
  assert.equal(result.created, 0);
  assert.equal(result.lastEvaluation.reason, "awaiting_completed_utc_m5_boundary");
  assert.equal(result.lastEvaluation.signalTs % 300, 0);
});


test("journal records an experimental SELL candidate without promoting it to live trading", () => {
  const result = advancePredatorShadowJournal(
    {}, motifBars(), Date.now(),
    () => ({
      action: "SELL", status: "SHADOW_ONLY",
      reason: "experimental_mirrored_sell_hypothesis_not_validated",
      evidenceClass: "EXPERIMENTAL_UNVALIDATED"
    })
  );
  assert.equal(result.ok, true);
  assert.equal(result.created, 1);
  assert.equal(result.state.records[0].action, "SELL");
  assert.equal(result.state.records[0].strategyVersion, "absorption-bidirectional-v2");
});

test("persists the last M5-boundary WAIT instead of hiding it behind later M1 candles", () => {
  const bars = motifBars();
  const first = advancePredatorShadowJournal({}, bars, Date.now(), () => ({
    action: "WAIT", status: "SHADOW_ONLY", reason: "m5_setup_not_confirmed",
    features: { rsi14: 52 }
  }));
  assert.equal(first.ok, true);
  assert.equal(first.lastEvaluation.reason, "m5_setup_not_confirmed");
  assert.equal(first.state.lastBoundaryEvaluation.signalTs % 300, 240);

  const extended = [...bars, {
    ts: bars[bars.length - 1].ts + 60,
    o: 2000, h: 2001, l: 1999, c: 2000
  }];
  const second = advancePredatorShadowJournal(first.state, extended, Date.now(), () => {
    throw new Error("non-boundary M1 candles must not invoke the strategy builder");
  });
  assert.equal(second.ok, true);
  assert.equal(second.lastEvaluation.reason, "m5_setup_not_confirmed");
  assert.equal(second.latestEvaluation.reason, "awaiting_completed_utc_m5_boundary");
  assert.equal(second.state.lastProcessedTs, extended[extended.length - 2].ts);
});
