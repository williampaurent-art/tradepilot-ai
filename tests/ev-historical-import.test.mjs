import test from "node:test";
import assert from "node:assert/strict";
import { parseEvHistoricalCandles } from "../src/ev-historical-import.js";

const row = (ts, offset = 0) => ({
  ts, o: 2000 + offset, h: 2002 + offset, l: 1999 + offset, c: 2001 + offset,
  ao: 2000.2 + offset, ah: 2002.2 + offset, al: 1999.2 + offset, ac: 2001.2 + offset,
  v: 120
});

test("EV importer converts UTC seconds to M1 bars and preserves bid/ask", () => {
  const result = parseEvHistoricalCandles([row(1700000000)], { timeframe: "M1" });
  assert.equal(result.status, "OK");
  assert.equal(result.bars[0].openTime, 1700000000000);
  assert.equal(result.bars[0].closeTime, 1700000060000);
  assert.equal(result.bars[0].open, 2000.1);
  assert.equal(result.bars[0].bid.close, 2001);
  assert.equal(result.bars[0].ask.close, 2001.2);
  assert.equal(result.metadata.analysisPriceBasis, "SYNTHETIC_MID_FROM_BID_ASK_OHLC");
  assert.equal(result.metadata.analysisPricePrecision, "APPROXIMATE");
  assert.equal(result.metadata.liveTrading, false);
});

test("EV importer accepts JSON text and maps timeframe duration", () => {
  const result = parseEvHistoricalCandles(JSON.stringify([row(1700000000)]), { timeframe: "M5" });
  assert.equal(result.status, "OK");
  assert.equal(result.bars[0].closeTime - result.bars[0].openTime, 300000);
});

test("EV importer rejects duplicate or out-of-order timestamps", () => {
  const result = parseEvHistoricalCandles([row(1700000000), row(1700000000)], { timeframe: "M1" });
  assert.equal(result.status, "INVALID_INPUT");
  assert.equal(result.bars.length, 0);
});

test("EV importer rejects malformed ask OHLC and unsupported timeframe", () => {
  const bad = row(1700000000);
  bad.ah = bad.ao - 1;
  assert.equal(parseEvHistoricalCandles([bad]).status, "INVALID_INPUT");
  assert.equal(parseEvHistoricalCandles([row(1700000000)], { timeframe: "M2" }).status, "INVALID_INPUT");
});

test("EV importer rejects unsupported symbols and non-finite volume", () => {
  assert.equal(parseEvHistoricalCandles([row(1700000000)], { instrument: "EURUSD" }).status, "INVALID_INPUT");
  const bad = row(1700000000);
  bad.v = -1;
  assert.equal(parseEvHistoricalCandles([bad]).status, "INVALID_INPUT");
});


test("historical replay clock only returns quotes at or before decision time", async () => {
  const { createEvHistoricalReplayClock } = await import("../src/ev-historical-import.js");
  const bars = [
    { openTime: 0, closeTime: 60_000, bid: { close: 2000 }, ask: { close: 2000.2 } },
    { openTime: 60_000, closeTime: 120_000, bid: { close: 2001 }, ask: { close: 2001.2 } }
  ];
  const clock = createEvHistoricalReplayClock(bars);
  assert.deepEqual(clock.decisionTimes, [60_000, 120_000]);
  assert.equal(clock.getQuote({ decisionTime: 59_999 }), null);
  assert.equal(clock.getQuote({ decisionTime: 60_000 }).bid, 2000);
  assert.equal(clock.getQuote({ decisionTime: 60_000 }).ask, 2000.2);
  assert.equal(clock.getQuote({ decisionTime: 60_001 }).timestamp, 60_000);
  assert.equal(clock.getQuote({ decisionTime: 120_000 }).bid, 2001);
  assert.equal(clock.metadata.liveTrading, false);
});

test("historical replay clock rejects malformed bid ask history", async () => {
  const { createEvHistoricalReplayClock } = await import("../src/ev-historical-import.js");
  assert.throws(() => createEvHistoricalReplayClock([
    { openTime: 0, closeTime: 60_000, bid: { close: 100 }, ask: { close: 99 } }
  ]), /invalid or non-chronological/);
});
