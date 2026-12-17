import test from "node:test";
import assert from "node:assert/strict";
import { resampleEvHistoricalBars } from "../src/ev-historical-import.js";

const bar = (openTime, n) => ({
  openTime, closeTime: openTime + 60_000,
  open: 100 + n, high: 102 + n, low: 99 + n, close: 101 + n,
  bid: { open: 99.9 + n, high: 101.9 + n, low: 98.9 + n, close: 100.9 + n },
  ask: { open: 100.1 + n, high: 102.1 + n, low: 99.1 + n, close: 101.1 + n },
  volume: 10
});

test("resamples complete UTC M1 bars into side-specific M5 OHLC", () => {
  const start = 1_700_000_040_000; // UTC epoch-aligned M5 boundary
  const result = resampleEvHistoricalBars(
    Array.from({ length: 5 }, (_, i) => bar(start + i * 60_000, i)),
    { sourceTimeframe: "M1", targetTimeframe: "M5" }
  );
  assert.equal(result.status, "OK");
  assert.equal(result.bars.length, 1);
  assert.equal(result.bars[0].openTime, start);
  assert.equal(result.bars[0].closeTime, start + 300_000);
  assert.equal(result.bars[0].bid.open, 99.9);
  assert.equal(result.bars[0].bid.high, 105.9);
  assert.equal(result.bars[0].bid.low, 98.9);
  assert.equal(result.bars[0].bid.close, 104.9);
  assert.equal(result.bars[0].ask.close, 105.1);
  assert.equal(result.bars[0].volume, 50);
});

test("discards incomplete UTC bins instead of fabricating candles", () => {
  const start = 1_700_000_040_000;
  const result = resampleEvHistoricalBars(
    [bar(start, 0), bar(start + 60_000, 1), bar(start + 300_000, 5)],
    { sourceTimeframe: "M1", targetTimeframe: "M5" }
  );
  assert.equal(result.status, "OK");
  assert.equal(result.bars.length, 0);
  assert.equal(result.discardedIncompleteBins, 2);
});

test("rejects incompatible timeframe and invalid bid/ask chronology", () => {
  const start = 1_700_000_040_000;
  assert.equal(resampleEvHistoricalBars([bar(start, 0)], {
    sourceTimeframe: "M5", targetTimeframe: "M1"
  }).status, "INVALID_INPUT");
  const invalid = bar(start, 0);
  invalid.ask.close = invalid.bid.close - 1;
  assert.equal(resampleEvHistoricalBars([invalid]).status, "INVALID_INPUT");
});
