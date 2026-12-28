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

test("joins unequal Bid/Ask arrays by exact timestamp without fabricating missing minutes", () => {
  const t0 = 1_700_000_040_000;
  const bid = [
    candle(t0, 2000, 2002, 1999, 2001),
    candle(t0 + 60_000, 2001, 2003, 2000, 2002),
    candle(t0 + 120_000, 2002, 2004, 2001, 2003)
  ];
  const ask = [
    candle(t0, 2000.2, 2002.3, 1999.2, 2001.2),
    candle(t0 + 120_000, 2002.2, 2004.3, 2001.2, 2003.2)
  ];
  const rows = buildDukascopyHistoricalRows(bid, ask);
  assert.deepEqual(rows.map(row => row.ts), [t0 / 1000, (t0 + 120_000) / 1000]);
  assert.equal(rows.length, 2);
});

test("rejects a completely unmatched Bid/Ask month", () => {
  const bid = [candle(1_700_000_040_000, 2000, 2002, 1999, 2001)];
  const ask = [candle(1_700_000_100_000, 2000.2, 2002.3, 1999.2, 2001.2)];
  assert.throws(() => buildDukascopyHistoricalRows(bid, ask), /No matching UTC timestamps/);
});

test("rejects duplicate, unordered, crossed or malformed candles", () => {
  const t0 = 1_700_000_040_000;
  const bid = [candle(t0, 2000, 2002, 1999, 2001)];
  const ask = [candle(t0, 2000.2, 2002.3, 1999.2, 2001.2)];
  assert.throws(() => buildDukascopyHistoricalRows(
    [bid[0], bid[0]], [ask[0], candle(t0 + 60_000, 2000.2, 2002.3, 1999.2, 2001.2)]
  ), /non-chronological/);
  assert.throws(() => buildDukascopyHistoricalRows(
    bid, [candle(t0, 1999.9, 2002.3, 1999.2, 2001.2)]
  ), /Crossed Bid\/Ask/);
  assert.throws(() => validateDukascopyEvRows([
    { ts: 1, o: 2, h: 1, l: 0, c: 1, ao: 2.1, ah: 2.2, al: 1.1, ac: 1.1 }
  ]), /Invalid historical/);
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
