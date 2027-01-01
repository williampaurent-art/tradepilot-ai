import test from "node:test";
import assert from "node:assert/strict";
import { advancePredatorPullbackReclaimJournal } from "../src/tradepilot-predator-reclaim-forward.js";

function candles(count = 400) {
  const result = [];
  const start = 1_700_000_160; // UTC timestamp aligned so index 398 is an M5 close.
  let price = 2000;
  for (let i = 0; i < count; i += 1) {
    const ts = start + i * 60;
    const close = price + 0.02;
    result.push({ ts, o: price, h: close + 0.1, l: price - 0.1, c: close });
    price = close;
  }
  return result;
}

const reclaim = () => ({
  action: "BUY", status: "SHADOW_ONLY",
  matchedPatterns: ["M1_PULLBACK_RECLAIM"], reason: "test_candidate"
});

test("forward journal starts with only the latest eligible M5 boundary and isolates reclaim", () => {
  const bars = candles();
  const result = advancePredatorPullbackReclaimJournal({}, bars, Date.now(), reclaim, 0.22);
  assert.equal(result.ok, true);
  assert.equal(result.created, 1);
  assert.equal(result.state.records.length, 1);
  assert.equal(result.state.records[0].strategyVersion, "predator-pullback-reclaim-forward-v1");
  assert.equal(result.state.records[0].mode, "SHADOW_ONLY");
  assert.equal(result.state.records[0].entryPrice, bars.at(-1).o + 0.22);
  assert.equal(result.state.liveTrading, false);
});

test("forward journal rejects mixed setup-family signals", () => {
  const mixed = () => ({ ...reclaim(), matchedPatterns: ["M1_PULLBACK_RECLAIM", "M1_RANGE_BREAKOUT"] });
  const result = advancePredatorPullbackReclaimJournal({}, candles(), Date.now(), mixed, 0.22);
  assert.equal(result.created, 0);
  assert.equal(result.state.records.length, 0);
});

test("forward journal refuses short or malformed history", () => {
  assert.equal(advancePredatorPullbackReclaimJournal({}, candles(200)).reason, "insufficient_closed_m1_history");
  assert.equal(advancePredatorPullbackReclaimJournal({}, candles(201), Date.now(), reclaim, 0.22).ok, true);
  const broken = candles();
  broken[200].ts += 1;
  assert.equal(advancePredatorPullbackReclaimJournal({}, broken).reason, "invalid_or_unsorted_m1_history");
});

test("forward journal advances its cursor and never duplicates an observation", () => {
  const firstBars = candles();
  const first = advancePredatorPullbackReclaimJournal({}, firstBars, Date.now(), reclaim, 0.22);
  const nextBars = [...firstBars, {
    ts: firstBars.at(-1).ts + 60, o: firstBars.at(-1).c, h: firstBars.at(-1).c + 0.1,
    l: firstBars.at(-1).c - 0.1, c: firstBars.at(-1).c
  }];
  const second = advancePredatorPullbackReclaimJournal(first.state, nextBars, Date.now(), reclaim, 0.22);
  assert.equal(second.state.records.length, 1);
  assert.equal(second.created, 0);
});
