import test from "node:test";
import assert from "node:assert/strict";
import { parseOHLCVCSV, resampleOHLCV } from "../src/historical-ohlcv.js";

test("parses Unix seconds and reports missing minutes without filling them", () => {
  const csv = [
    "timestamp,open,high,low,close,volume",
    "1704067200,100,101,99,100.5,2",
    "1704067260,100.5,102,100,101,3",
    "1704067380,101,103,100,102,4"
  ].join("\n");
  const parsed = parseOHLCVCSV(csv);
  assert.equal(parsed.candles.length, 3);
  assert.equal(parsed.quality.missingMinutes, 1);
  assert.equal(parsed.candles[0].timestamp, 1704067200000);
});

test("rejects duplicate or out-of-order timestamps", () => {
  const csv = [
    "timestamp,open,high,low,close",
    "1704067200,100,101,99,100",
    "1704067260,100,101,99,100",
    "1704067260,100,101,99,100"
  ].join("\n");
  assert.throws(() => parseOHLCVCSV(csv), /non chronologiques ou doublon/);
});

test("rejects duplicate timestamps even when the duplicate OHLC row is malformed", () => {
  const csv = [
    "timestamp,open,high,low,close",
    "1704067200,100,101,99,100",
    "1704067260,100,101,99,100",
    "1704067260,100,98,99,100",
    "1704067320,100,101,99,100"
  ].join("\n");
  assert.throws(() => parseOHLCVCSV(csv), /non chronologiques ou doublon/);
});

test("rejects out-of-order timestamps even when the out-of-order OHLC row is malformed", () => {
  const csv = [
    "timestamp,open,high,low,close",
    "1704067200,100,101,99,100",
    "1704067320,100,101,99,100",
    "1704067260,100,98,99,100",
    "1704067380,100,101,99,100"
  ].join("\n");
  assert.throws(() => parseOHLCVCSV(csv), /non chronologiques ou doublon/);
});

test("rejects invalid timestamps instead of silently skipping the row", () => {
  const csv = [
    "timestamp,open,high,low,close",
    "1704067200,100,101,99,100",
    "not-a-time,100,101,99,100",
    "1704067260,100,101,99,100",
    "1704067320,100,101,99,100"
  ].join("\n");
  assert.throws(() => parseOHLCVCSV(csv), /Horodatage invalide/);
});

test("rejects timestamps that are not aligned to a full minute", () => {
  const csv = [
    "timestamp,open,high,low,close",
    "1704067201,100,101,99,100",
    "1704067261,100,101,99,100",
    "1704067321,100,101,99,100"
  ].join("\n");
  assert.throws(() => parseOHLCVCSV(csv), /non aligné sur une minute/);
});

test("rejects malformed OHLC candles and counts invalid rows", () => {
  const csv = [
    "datetime_utc,open,high,low,close",
    "2024-01-01T00:00:00Z,100,101,99,100",
    "2024-01-01T00:01:00Z,100,98,99,100",
    "2024-01-01T00:02:00Z,100,101,99,100",
    "2024-01-01T00:03:00Z,100,101,99,100"
  ].join("\n");
  const parsed = parseOHLCVCSV(csv);
  assert.equal(parsed.quality.invalidRows, 1);
  assert.equal(parsed.candles.length, 3);
});

test("resamples only complete UTC-aligned M5 buckets", () => {
  const start = Date.UTC(2024, 0, 1, 0, 0);
  const candles = Array.from({ length: 6 }, (_, i) => ({
    timestamp: start + i * 60000,
    open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1
  }));
  const m5 = resampleOHLCV(candles, 5);
  assert.equal(m5.length, 1);
  assert.equal(m5[0].open, 100);
  assert.equal(m5[0].close, 105);
  assert.equal(m5[0].high, 106);
  assert.equal(m5[0].low, 99);
  assert.equal(m5[0].volume, 5);
});

test("does not create M5 candles across missing minutes", () => {
  const start = Date.UTC(2024, 0, 1, 0, 0);
  const candles = Array.from({ length: 5 }, (_, i) => ({
    timestamp: start + (i === 3 ? 4 : i) * 60000,
    open: 100, high: 101, low: 99, close: 100, volume: null
  }));
  assert.equal(resampleOHLCV(candles, 5).length, 0);
});
