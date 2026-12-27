import test from "node:test";
import assert from "node:assert/strict";
import { runSignalBacktest, compareSignalSets } from "../signal-backtest.mjs";

function candles() {
  return [
    { open: 100, high: 101, low: 99, close: 100.5 },
    { open: 100.5, high: 104, low: 100, close: 103 },
    { open: 103, high: 103.5, low: 101, close: 102 },
    { open: 102, high: 102.5, low: 98, close: 99 },
    { open: 99, high: 100, low: 98, close: 99.5 }
  ];
}

test("executes a completed-bar BUY signal at the next candle open", () => {
  const result = runSignalBacktest(candles(), [{ index: 0, direction: "BUY", indicator: "test" }], {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2,
    spread: 0, slippage: 0, commissionPerUnit: 0
  });
  assert.equal(result.trades, 1);
  assert.equal(result.history[0].entry, 100.5);
  assert.equal(result.history[0].exitReason, "take_profit");
  assert.equal(result.wins, 1);
});

test("uses conservative stop-first handling when both levels touch", () => {
  const data = candles();
  data[1] = { open: 100.5, high: 104, low: 97, close: 102 };
  const result = runSignalBacktest(data, [{ index: 0, direction: "BUY" }], {
    initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2,
    spread: 0, slippage: 0, commissionPerUnit: 0
  });
  assert.equal(result.history[0].exitReason, "stop_and_target_same_bar");
  assert.equal(result.losses, 1);
});

test("rejects unfinished candles and malformed signals", () => {
  const data = candles();
  data[2].isOpen = true;
  assert.throws(() => runSignalBacktest(data, []), /ouverte/);
  assert.throws(() => runSignalBacktest(candles(), [{ index: 1, direction: "UP" }]), /Direction/);
});

test("compares separate indicator signal sets", () => {
  const data = candles();
  const result = compareSignalSets(data, [
    { name: "A", signals: [{ index: 0, direction: "BUY" }] },
    { name: "B", signals: [{ index: 1, direction: "SELL" }] }
  ], { initialCapital: 1000, riskPerTrade: 1, stopDistance: 2, targetDistance: 2, spread: 0, slippage: 0 });
  assert.equal(result.length, 2);
  assert.ok(result.every(item => typeof item.expectancy === "number"));
});
