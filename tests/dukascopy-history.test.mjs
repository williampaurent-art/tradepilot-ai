import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDukascopyHistoricalRows,
  getUtcMonthRanges,
  validateDukascopyEvRows
} from "../src/dukascopy-history.js";

const candle = (timestamp, open, high, low, close, volume = 12) =>
  ({ timestamp, open, high, low, close, volume });

test("pairs Dukascopy Bid and Ask candles by UTC timestamp into TradePilot import rows", () => {
  const bid = [candle(1_700_000_040_000, 2000, 2002, 1999, 2001)];
  const ask = [candle(1_700_000_040_000, 2000.2, 2002.3, 1999.2, 2001.2)];
  const rows = buildDukascopyHistoricalRows(bid, ask);
  assert.deepEqual(rows[0], {
    ts: 1_700_000_040,
    o: 2000, h: 2002, l: 1999, c: 2001,
    ao: 2000.2, ah: 2002.3, al: 1999.2, ac: 2001.2, v: 12
  });
  assert.equal(validateDukascopyEvRows(rows).barCount, 1);
});

test("rejects Bid/Ask timestamp or count mismatch instead of silently joining", () => {
  const bid = [candle(1_700_000_040_000, 2000, 2002, 1999, 2001)];
  const ask = [candle(1_700_000_100_000, 2000.2, 2002.3, 1999.2, 2001.2)];
  assert.throws(() => buildDukascopyHistoricalRows(bid, ask), /Invalid, misaligned/);
  assert.throws(() => buildDukascopyHistoricalRows(bid, [ask[0], candle(1_700_000_160_000, 2000, 2002, 1999, 2001)]), /count mismatch/);
});

test("rejects crossed or malformed candles", () => {
  const bid = [candle(1_700_000_040_000, 2000, 1998, 1999, 2001)];
  const ask = [candle(1_700_000_040_000, 2000.2, 2002.3, 1999.2, 2001.2)];
  assert.throws(() => buildDukascopyHistoricalRows(bid, ask), /Invalid, misaligned/);
  assert.throws(() => validateDukascopyEvRows([{ ts: 1, o: 2, h: 1, l: 0, c: 1, ao: 2.1, ah: 2.2, al: 1.1, ac: 1.1 }]), /Invalid historical/);
});

test("splits exact five-year UTC range into month chunks without overlap", () => {
  const ranges = getUtcMonthRanges("2021-12-28", "2026-12-28");
  assert.equal(ranges.length, 61);
  assert.deepEqual(ranges[0], { from: "2021-12-28", to: "2022-01-01" });
  assert.deepEqual(ranges.at(-1), { from: "2026-12-01", to: "2026-12-28" });
  assert.equal(ranges[0].from, "2021-12-28");
  assert.equal(ranges.at(-1).to, "2026-12-28");
});

test("rejects invalid or reversed UTC date ranges", () => {
  assert.throws(() => getUtcMonthRanges("2021-02-30", "2021-03-01"), /valid UTC/);
  assert.throws(() => getUtcMonthRanges("2022-01-01", "2021-12-31"), /later/);
});
