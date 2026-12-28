import test from "node:test";
import assert from "node:assert/strict";
import { advancePredatorShadowJournal } from "../src/tradepilot-predator-shadow-journal.js";

function motifBars() {
  const bars = [];
  let close = 2000;
  const signalTs = 1_700_000_040;
  const startTs = signalTs - 199 * 60;
  for (let i = 0; i < 200; i += 1) {
    const open = close;
    if (i >= 186 && i < 194) close -= 0.3;
    else if (i >= 194 && i < 199) close += 0.3;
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

test("first journal cycle inspects only the newest completed signal/entry pair", () => {
  const result = advancePredatorShadowJournal({}, motifBars(), 1_800_000_000_000);
  assert.equal(result.ok, true);
  assert.equal(result.state.lastProcessedTs, 1_700_000_040);
  assert.equal(result.created, 1);
  assert.equal(result.state.records.length, 1);
  assert.equal(result.state.records[0].status, "OPEN");
  assert.ok(Array.isArray(result.state.records));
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
