import test from "node:test";
import assert from "node:assert/strict";
import { parseOHLCVCSV, parseAlgoSpecialOHLCJSON, parseKrakenOHLCVTCSV, resampleOHLCV, parseProvenanceCSV, excludeProvenanceIntervals } from "../src/historical-ohlcv.js";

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


test("parses Bitstamp provenance intervals and excludes flagged outage candles", () => {
  const csv = [
    "start_timestamp,end_timestamp,duration_minutes,flag,price_jump,reference",
    "1704067260,1704067380,2,suspected_outage,0.8,reviewed"
  ].join("\n");
  const parsed = parseProvenanceCSV(csv);
  assert.equal(parsed.intervals.length, 1);
  assert.equal(parsed.intervals[0].startTimestamp, 1704067260000);
  const candles = [0, 1, 2, 3].map(i => ({
    timestamp: 1704067200000 + i * 60000,
    open: 100, high: 100, low: 100, close: 100,
    volume: i === 3 ? 0 : 1
  }));
  const filtered = excludeProvenanceIntervals(candles, parsed.intervals);
  assert.deepEqual(filtered.candles.map(x => x.timestamp), [
    1704067200000, 1704067380000
  ]);
  assert.equal(filtered.quality.excludedCandles, 2);
  assert.equal(filtered.candles[1].volume, 0,
    "zero-volume candle outside a flagged interval must be preserved");
});

test("supports selecting only confirmed outages and counts malformed provenance rows", () => {
  const intervals = [
    { startTimestamp: 60000, endTimestamp: 120000, flag: "suspected_outage" },
    { startTimestamp: 180000, endTimestamp: 240000, flag: "confirmed_outage" }
  ];
  const candles = [60000, 180000].map(timestamp => ({
    timestamp, open: 1, high: 1, low: 1, close: 1, volume: 0
  }));
  const filtered = excludeProvenanceIntervals(candles, intervals, {
    flags: ["confirmed_outage"]
  });
  assert.deepEqual(filtered.candles.map(x => x.timestamp), [60000]);
  const malformed = parseProvenanceCSV([
    "start_timestamp,end_timestamp,duration_minutes,flag",
    "120,60,1,confirmed_outage"
  ].join("\n"));
  assert.equal(malformed.quality.invalidRows, 1);
});


test("parses Kraken headerless OHLCVT, volume and trade count without filling gaps", () => {
  const csv = [
    "1704067200,100,101,99,100.5,2.5,12",
    "1704067260,100.5,102,100,101,3,18",
    "1704067380,101,103,100,102,4,22"
  ].join("\n");
  const parsed = parseKrakenOHLCVTCSV(csv);
  assert.equal(parsed.candles.length, 3);
  assert.equal(parsed.candles[0].timestamp, 1704067200000);
  assert.equal(parsed.candles[0].volume, 2.5);
  assert.equal(parsed.candles[0].trades, 12);
  assert.equal(parsed.quality.missingMinutes, 1);
  assert.equal(parsed.quality.noTradeMinutes, 1);
  assert.equal(parsed.quality.source, "kraken-spot-ohlcvt");
});

test("rejects duplicate or out-of-order Kraken timestamps", () => {
  const csv = [
    "1704067200,100,101,99,100,2,12",
    "1704067260,100,101,99,100,2,12",
    "1704067260,100,101,99,100,2,12"
  ].join("\n");
  assert.throws(() => parseKrakenOHLCVTCSV(csv), /non chronologique ou doublon/);
});

test("rejects invalid Kraken OHLCVT values and non-minute timestamps", () => {
  const malformed = [
    "1704067200,100,101,99,100,2,12",
    "1704067260,100,98,99,100,2,12",
    "1704067320,100,101,99,100,2,12",
    "1704067380,100,101,99,100,2,12"
  ].join("\n");
  const parsed = parseKrakenOHLCVTCSV(malformed);
  assert.equal(parsed.quality.invalidRows, 1);
  assert.equal(parsed.candles.length, 3);
  assert.throws(() => parseKrakenOHLCVTCSV([
    "1704067201,100,101,99,100,2,12",
    "1704067261,100,101,99,100,2,12",
    "1704067321,100,101,99,100,2,12"
  ].join("\n")), /invalide ou non aligné/);
});


test("rejects duplicate timestamps hidden in malformed Kraken rows", () => {
  const csv = [
    "1704067200,100,101,99,100,2,12",
    "1704067260,100,101,99,100,2,12",
    "1704067260,100,101,99,100,2",
    "1704067320,100,101,99,100,2,12"
  ].join("\n");
  assert.throws(() => parseKrakenOHLCVTCSV(csv), /non chronologique ou doublon/);
});

test("counts malformed Kraken rows with valid timestamps without fabricating candles", () => {
  const csv = [
    "1704067200,100,101,99,100,2,12",
    "1704067260,100,101,99,100,2",
    "1704067320,100,101,99,100,2,12",
    "1704067380,100,101,99,100,2,12"
  ].join("\n");
  const parsed = parseKrakenOHLCVTCSV(csv);
  assert.equal(parsed.candles.length, 3);
  assert.equal(parsed.quality.invalidRows, 1);
});


test("requires an explicit broker-server timezone offset for AlgoSpecial", () => {
  const rows = ["00:00", "00:01", "00:02"].map((time, i) => ({
    Timestamp: `2026.10.29 ${time}:00`, Open: 2700+i, High: 2702+i,
    Low: 2699+i, Close: 2701+i, TickVolume: 12, Spread: 25
  }));
  assert.throws(() => parseAlgoSpecialOHLCJSON({ data: rows }), /Fuseau AlgoSpecial non vérifié/);
  const parsed = parseAlgoSpecialOHLCJSON({ data: rows }, { serverTimeOffsetMinutes: 120 });
  assert.equal(parsed.candles.length, 3);
  assert.equal(parsed.candles[0].timestamp, Date.UTC(2026, 9, 28, 22, 0));
  assert.equal(parsed.candles[0].spreadPoints, 25);
  assert.equal(parsed.quality.serverTimeOffsetMinutes, 120);
  assert.equal(parsed.quality.spreadUniqueValues, 1);
  assert.equal(parsed.quality.spreadConstant, true);
  assert.equal(parsed.quality.zeroVolumeRows, 0);
});

test("rejects duplicate AlgoSpecial wall-clock timestamps", () => {
  const row = { Timestamp: "2026.10.29 00:00:00", Open: 2700, High: 2702,
    Low: 2699, Close: 2701, TickVolume: 12, Spread: 25 };
  assert.throws(() => parseAlgoSpecialOHLCJSON({ data: [row, row, { ...row, Timestamp: "2026.10.29 00:02:00" }] },
    { serverTimeOffsetMinutes: 120 }), /non chronologiques ou doublon/);
});

test("parses MetaTrader 5 XAUUSD export with explicit server offset and variable spread", async () => {
  const { parseMT5XAUUSDCSV } = await import("../src/historical-ohlcv.js");
  const csv = [
    "<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOLUME>\t<SPREAD>",
    "2026.12.01\t10:00\t2650.00\t2651.00\t2649.50\t2650.50\t120\t0\t18",
    "2026.12.01\t10:01\t2650.50\t2652.00\t2650.00\t2651.50\t140\t0\t24",
    "2026.12.01\t10:02\t2651.50\t2652.50\t2651.00\t2652.00\t160\t0\t30"
  ].join("\n");
  assert.throws(() => parseMT5XAUUSDCSV(csv, { priceDigits: 2 }), /Fuseau serveur MT5 non vérifié/);
  const parsed = parseMT5XAUUSDCSV(csv, { serverTimeOffsetMinutes: 120, priceDigits: 2 });
  assert.equal(parsed.candles.length, 3);
  assert.equal(parsed.candles[0].timestamp, Date.UTC(2026, 11, 1, 8, 0));
  assert.deepEqual(parsed.candles.map(c => c.spreadPoints), [18, 24, 30]);
  assert.deepEqual(parsed.candles.map(c => c.spreadPrice), [0.18, 0.24, 0.3]);
  assert.equal(parsed.quality.spreadUniqueValues, 3);
  assert.equal(parsed.quality.spreadConstant, false);
  assert.equal(parsed.quality.minSpreadPoints, 18);
  assert.equal(parsed.quality.maxSpreadPoints, 30);
});

test("rejects MT5 export without historical spread or with duplicate time", async () => {
  const { parseMT5XAUUSDCSV } = await import("../src/historical-ohlcv.js");
  const header = "<DATE>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<SPREAD>";
  const row = "2026.12.01,10:00,2650,2651,2649,2650.5,20";
  assert.throws(() => parseMT5XAUUSDCSV([
    "<DATE>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>",
    "2026.12.01,10:00,2650,2651,2649,2650.5",
    "2026.12.01,10:01,2650,2651,2649,2650.5",
    "2026.12.01,10:02,2650,2651,2649,2650.5"
  ].join("\n"), { serverTimeOffsetMinutes: 120, priceDigits: 2 }), /SPREAD/);
  assert.throws(() => parseMT5XAUUSDCSV([header, row, row, row.replace("10:00", "10:02")].join("\n"),
    { serverTimeOffsetMinutes: 120, priceDigits: 2 }), /non chronologique ou doublon/);
});
