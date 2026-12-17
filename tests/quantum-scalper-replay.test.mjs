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
