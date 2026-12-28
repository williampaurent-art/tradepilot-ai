import test from "node:test";
import assert from "node:assert/strict";
import { runQuantumHistoricalReplay } from "../src/quantum-scalper-replay.js";

const signal = { direction: "BUY", tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 } };
const snap = (id, timestamp) => ({ id, instrument: "XAUUSD", timestamp, signal });

test("replay uses only bars strictly after each signal timestamp", () => {
  const result = runQuantumHistoricalReplay({
    signalSnapshots: [snap("a", 1000)],
    candlesByInstrument: { XAUUSD: [
      { time: 1000, high: 115, low: 95, close: 110 },
      { time: 2000, high: 111, low: 99, close: 109 }
    ] },
    maxBars: 1
  });
  assert.equal(result.status, "OK");
  assert.equal(result.trades[0].outcome.status, "WIN");
  assert.equal(result.trades[0].firstOutcomeBarTimestamp, 2000);
});

test("replay sorts signals chronologically and makes chronological splits", () => {
  const signals = Array.from({ length: 10 }, (_, i) => snap("s" + i, (i + 1) * 1000)).reverse();
  const candles = Array.from({ length: 20 }, (_, i) => ({
    time: (i + 1) * 1000 + 1, high: 111, low: 99, close: 110
  }));
  const result = runQuantumHistoricalReplay({
    signalSnapshots: signals, candlesByInstrument: { XAUUSD: candles }, maxBars: 1
  });
  assert.equal(result.status, "OK");
  assert.deepEqual(result.trades.map(row => row.signalTimestamp), [...result.trades.map(row => row.signalTimestamp)].sort((a,b) => a-b));
  assert.deepEqual(result.counts, { total: 10, train: 6, validation: 2, test: 2 });
});

test("rejects duplicate signal IDs and non-chronological candle history", () => {
  const duplicate = runQuantumHistoricalReplay({
    signalSnapshots: [snap("x", 1), snap("x", 2)],
    candlesByInstrument: { XAUUSD: [] }
  });
  assert.equal(duplicate.status, "INVALID_INPUT");
  const badBars = runQuantumHistoricalReplay({
    signalSnapshots: [snap("x", 1)],
    candlesByInstrument: { XAUUSD: [
      { time: 3, high: 2, low: 1, close: 1.5 },
      { time: 2, high: 2, low: 1, close: 1.5 }
    ] }
  });
  assert.equal(badBars.status, "INVALID_INPUT");
});

test("costs are instrument-specific and reduce net R", () => {
  const result = runQuantumHistoricalReplay({
    signalSnapshots: [snap("x", 1000)],
    candlesByInstrument: { XAUUSD: [{ time: 2000, high: 111, low: 99, close: 110 }] },
    roundTripCostByInstrument: { XAUUSD: 2 },
    maxBars: 1
  });
  assert.equal(result.trades[0].outcome.netR, 0.8);
  assert.equal(result.liveTrading, false);
});

test("never authorizes live trading", () => {
  const result = runQuantumHistoricalReplay({
    signalSnapshots: [snap("x", 1000)],
    candlesByInstrument: { XAUUSD: [{ time: 2000, high: 111, low: 99, close: 110 }] },
    maxBars: 1
  });
  assert.equal(result.liveTrading, false);
});


test("point-in-time replay never exposes future bars to indicator analysis", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const bar = (openTime, closeTime, close = 100) => ({
    openTime, closeTime, open: close, high: close + 1, low: close - 1, close
  });
  const analyzed = [];
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [
      bar(0, 60_000), bar(60_000, 120_000),
      { openTime: 120_000, closeTime: 180_000, open: 100, high: 111, low: 99, close: 110 }
    ] },
    decisionTimes: [120_000],
    maxOutcomeBars: 1,
    getQuote: () => ({ timestamp: 119_000, bid: 99, ask: 100 }),
    analyzeFrame: ({ candles, decisionTime }) => {
      analyzed.push(...candles.map(c => c.closeTime));
      assert.ok(candles.every(c => c.closeTime <= decisionTime));
      return { candles, dataQuality: { ok: true } };
    },
    buildSignal: () => ({
      status: "CONFIRMED", direction: "BUY",
      tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 }
    })
  });
  assert.deepEqual(analyzed, [60_000, 120_000]);
  assert.equal(result.records[0].availableBars.M1, 2);
  assert.equal(result.records[0].outcome.status, "WIN");
  assert.equal(result.records[0].entryExecution.price, 100);
  assert.equal(result.records[0].entryExecution.source, "ASK_OPEN_NEXT_M1");
  assert.equal(result.liveTrading, false);
});

test("point-in-time replay rejects future quotes and malformed chronology", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  let quoteSeen;
  const bar = { openTime: 0, closeTime: 60_000, open: 100, high: 101, low: 99, close: 100 };
  await replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [bar] }, decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 61_000, bid: 99, ask: 100 }),
    analyzeFrame: ({ candles }) => ({ candles, dataQuality: { ok: true } }),
    buildSignal: input => { quoteSeen = input.quote; return { status: "WAIT" }; }
  });
  assert.equal(quoteSeen.quoteAgeSeconds, Infinity);
  await assert.rejects(() => replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [bar, bar] }, decisionTimes: [60_000],
    getQuote: () => null, analyzeFrame: () => null
  }), /strictly chronological/);
});


test("point-in-time replay rejects overlapping timeframe candles", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const bar = (openTime, closeTime) => ({
    openTime, closeTime, open: 100, high: 101, low: 99, close: 100
  });
  await assert.rejects(() => replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [bar(0, 60_000), bar(30_000, 90_000)] },
    decisionTimes: [90_000], getQuote: () => null, analyzeFrame: () => null
  }), /non-overlapping/);
});


test("outcome candles are clipped at chronological split boundaries", () => {
  const signals = Array.from({ length: 10 }, (_, i) => snap("split-" + i, (i + 1) * 1000));
  const candles = Array.from({ length: 15 }, (_, i) => ({
    time: (i * 2 + 1) * 1000 + 1, high: 111, low: 99, close: 110
  }));
  const result = runQuantumHistoricalReplay({
    signalSnapshots: signals,
    candlesByInstrument: { XAUUSD: candles },
    maxBars: 3
  });
  assert.equal(result.status, "OK");
  const trainTrades = result.trades.filter(row => row.split === "train");
  const validationTrades = result.trades.filter(row => row.split === "validation");
  const testTrades = result.trades.filter(row => row.split === "test");
  assert.ok(trainTrades.every(row =>
    row.lastOutcomeBarTimestamp === null || row.lastOutcomeBarTimestamp < 7000
  ));
  assert.ok(validationTrades.every(row =>
    row.lastOutcomeBarTimestamp === null || row.lastOutcomeBarTimestamp < 9000
  ));
  assert.equal(testTrades.length, 2);
  assert.equal(trainTrades[5].outcome.status, "PENDING");
  assert.equal(validationTrades[1].outcome.status, "PENDING");
});


test("historical replay deducts instrument-specific modeled execution friction", () => {
  const result = runQuantumHistoricalReplay({
    signalSnapshots: [{ ...snap("friction", 1000), quote: { bid: 99.9, ask: 100.1 } }],
    candlesByInstrument: { XAUUSD: [{ time: 2000, high: 111, low: 99, close: 110 }] },
    executionCostModelByInstrument: {
      XAUUSD: { slippagePerSide: 0.05, commissionRoundTripCash: 4,
        cashValuePerPriceUnitPerLot: 20, lots: 1 }
    },
    maxBars: 1
  });
  assert.equal(result.status, "OK");
  assert.equal(result.trades[0].executionCost.totalPriceUnits, 0.5);
  assert.equal(result.trades[0].outcome.netMove, 9.5);
});


test("point-in-time replay reports net performance and resolves historical context per decision", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const bar = (openTime, closeTime, close = 100) => ({
    openTime, closeTime, open: close, high: close + 1, low: close - 1, close
  });
  const calendarTimes = [], marketTimes = [], costTimes = [];
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [
      bar(0, 60_000), bar(60_000, 120_000),
      { openTime: 120_000, closeTime: 180_000, open: 100.1, high: 111.2, low: 99.8, close: 110.9,
        bid: { open: 100, high: 111.1, low: 99.7, close: 110.8 },
        ask: { open: 100.2, high: 111.3, low: 99.9, close: 111 } }
    ] },
    decisionTimes: [120_000],
    maxOutcomeBars: 1,
    getQuote: () => ({ timestamp: 119_000, bid: 99, ask: 100 }),
    analyzeFrame: ({ candles }) => ({ candles, dataQuality: { ok: true } }),
    getCalendar: ({ decisionTime }) => { calendarTimes.push(decisionTime); return { status: "HISTORICAL_FIXTURE" }; },
    getMarketOpen: ({ decisionTime }) => { marketTimes.push(decisionTime); return true; },
    getRoundTripCost: ({ decisionTime }) => { costTimes.push(decisionTime); return 1; },
    buildSignal: input => {
      assert.equal(input.calendar.status, "HISTORICAL_FIXTURE");
      assert.equal(input.marketOpen, true);
      return { status: "CONFIRMED", direction: "BUY", tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 } };
    }
  });
  assert.deepEqual(calendarTimes, [120_000]);
  assert.deepEqual(marketTimes, [120_000]);
  assert.deepEqual(costTimes, [120_000]);
  assert.equal(result.outcomes, 1);
  assert.equal(result.performance.sampleSize, 1);
  assert.equal(result.performance.netR, 0.9);
  assert.equal(result.records[0].calendarStatus, "HISTORICAL_FIXTURE");
  assert.equal(result.records[0].roundTripCost, 1);
  assert.equal(result.liveTrading, false);
});

test("point-in-time replay rejects invalid dynamic execution costs", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  await assert.rejects(() => replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [] }, decisionTimes: [60_000],
    getQuote: () => null, analyzeFrame: () => null,
    getRoundTripCost: () => -1
  }), /finite non-negative/);
});


test("point-in-time replay forwards its quote freshness limit to the signal engine", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  let receivedOptions;
  await replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [] },
    decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 59_000, bid: 99, ask: 100 }),
    analyzeFrame: () => null,
    maxQuoteAgeSeconds: 20,
    buildSignal: input => {
      receivedOptions = input.options;
      return { status: "WAIT" };
    }
  });
  assert.equal(receivedOptions.maxQuoteAgeSeconds, 20);
});


test("point-in-time replay evaluates BUY exits on bid candles, not mid candles", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: {
      M1: [{
        openTime: 60_000, closeTime: 120_000,
        open: 105, high: 112, low: 104, close: 110,
        bid: { open: 104.9, high: 109.9, low: 103.9, close: 109.9 },
        ask: { open: 105.1, high: 112.1, low: 104.1, close: 110.1 }
      }]
    },
    decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 59_000, bid: 99.9, ask: 100 }),
    analyzeFrame: () => null,
    maxOutcomeBars: 1,
    buildSignal: () => ({
      status: "CONFIRMED", direction: "BUY",
      tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 }
    })
  });
  assert.equal(result.records[0].outcome.exitReason, "EXPIRED");
  assert.equal(result.records[0].outcome.exitPrice, 109.9);
});

test("point-in-time replay uses bid open to model a long stop gap fill", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: {
      M1: [{
        openTime: 60_000, closeTime: 120_000,
        open: 85, high: 96, low: 84, close: 92,
        bid: { open: 85, high: 96, low: 84, close: 92 },
        ask: { open: 85.2, high: 96.2, low: 84.2, close: 92.2 }
      }]
    },
    decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 59_000, bid: 99.9, ask: 100 }),
    analyzeFrame: () => null,
    maxOutcomeBars: 1,
    buildSignal: () => ({
      status: "CONFIRMED", direction: "BUY",
      tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 }
    })
  });
  assert.equal(result.records[0].entryExecution.status, "SKIPPED");
  assert.equal(result.records[0].outcome.status, "SKIPPED");
  assert.equal(result.records[0].outcome.reason, "ENTRY_INVALIDATED_BEFORE_NEXT_BAR_FILL");
});

test("point-in-time replay uses ask open to model a short stop gap fill", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: {
      M1: [{
        openTime: 60_000, closeTime: 120_000,
        open: 115, high: 116, low: 104, close: 108,
        bid: { open: 114.8, high: 115.8, low: 103.8, close: 107.8 },
        ask: { open: 115, high: 116, low: 104, close: 108 }
      }]
    },
    decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 59_000, bid: 100, ask: 100.1 }),
    analyzeFrame: () => null,
    maxOutcomeBars: 1,
    buildSignal: () => ({
      status: "CONFIRMED", direction: "SELL",
      tradePlan: { entry: 100, stopLoss: 110, takeProfit: 90 }
    })
  });
  assert.equal(result.records[0].entryExecution.status, "SKIPPED");
  assert.equal(result.records[0].outcome.status, "SKIPPED");
  assert.equal(result.records[0].outcome.reason, "ENTRY_INVALIDATED_BEFORE_NEXT_BAR_FILL");
});

test("point-in-time replay fills a BUY at the next ask open and translates TP/SL", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [{
      openTime: 60_000, closeTime: 120_000, open: 100.2, high: 106, low: 99, close: 104,
      bid: { open: 100, high: 105.3, low: 98.8, close: 103.8 },
      ask: { open: 100.2, high: 105.2, low: 99, close: 104 }
    }] },
    decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 59_000, bid: 99.9, ask: 100 }),
    analyzeFrame: () => null,
    maxOutcomeBars: 1,
    buildSignal: () => ({
      status: "CONFIRMED", direction: "BUY",
      tradePlan: { entry: 100, stopLoss: 95, takeProfit: 105 }
    })
  });
  assert.equal(result.records[0].entryExecution.price, 100.2);
  assert.equal(result.records[0].outcome.exitReason, "TAKE_PROFIT");
  assert.equal(result.records[0].outcome.exitPrice, 105.2);
});

test("point-in-time replay skips entry when next executable open crossed original stop", async () => {
  const { replayQuantumScalperPointInTime } = await import("../src/quantum-scalper-replay.js");
  const result = await replayQuantumScalperPointInTime({
    barsByTimeframe: { M1: [{
      openTime: 60_000, closeTime: 120_000, open: 89, high: 96, low: 84, close: 92,
      bid: { open: 89, high: 96, low: 84, close: 92 },
      ask: { open: 89.2, high: 96.2, low: 84.2, close: 92.2 }
    }] },
    decisionTimes: [60_000],
    getQuote: () => ({ timestamp: 59_000, bid: 99.9, ask: 100 }),
    analyzeFrame: () => null,
    buildSignal: () => ({
      status: "CONFIRMED", direction: "BUY",
      tradePlan: { entry: 100, stopLoss: 90, takeProfit: 110 }
    })
  });
  assert.equal(result.records[0].entryExecution.status, "SKIPPED");
  assert.equal(result.records[0].outcome.status, "SKIPPED");
});
