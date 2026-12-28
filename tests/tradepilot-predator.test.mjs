import test from "node:test";
import assert from "node:assert/strict";
import { analyzePredator } from "../src/tradepilot-predator.js";

function candles(direction = 1, count = 60) {
  return Array.from({ length: count }, (_, i) => {
    const close = 2300 + i * direction * 0.12;
    const open = close - direction * 0.08;
    return { time: i, open, high: Math.max(open, close) + 0.08, low: Math.min(open, close) - 0.08, close, volume: 100 + i };
  });
}

test("Predator rejects insufficient history", () => {
  const result = analyzePredator(candles().slice(0, 20));
  assert.equal(result.signal, "WAIT");
  assert.equal(result.valid, false);
});

test("Predator is shadow-only and returns a bounded confluence score", () => {
  const result = analyzePredator(candles(1));
  assert.equal(result.valid, true);
  assert.ok(["BUY", "SELL", "WAIT"].includes(result.signal));
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.equal(result.mode, "SHADOW_ONLY");
  assert.equal(result.scoreMeaning, "Confluence score; not a probability.");
  assert.equal(result.targetDistance, 5);
  assert.equal(result.stopDistance, 5);
});

test("Predator rejects malformed OHLC data", () => {
  const bars = candles();
  bars[50] = { open: 10, high: 9, low: 8, close: 10 };
  const result = analyzePredator(bars);
  assert.equal(result.valid, false);
  assert.equal(result.signal, "WAIT");
});

test("Predator never emits an execution instruction", () => {
  const result = analyzePredator(candles(-1));
  assert.equal("order" in result, false);
  assert.equal("execute" in result, false);
});
