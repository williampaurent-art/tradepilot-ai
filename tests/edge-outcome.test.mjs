import test from "node:test";
import assert from "node:assert/strict";
import { calculateEdgeR, resolveEdgeCandleTouch } from "../src/edge-outcome.js";

test("long stop gap is filled at the worse candle open and R reflects the extra loss", () => {
  const outcome = resolveEdgeCandleTouch({
    isBuy: true, target: 110, stop: 90,
    bar: { open: 85, high: 96, low: 84 }
  });
  assert.deepEqual(outcome, { status: "LOSS", resolvedPrice: 85 });
  assert.equal(calculateEdgeR({ isBuy: true, entry: 100, stop: 90, resolvedPrice: outcome.resolvedPrice }), -1.5);
});

test("short stop gap is filled at the worse candle open", () => {
  const outcome = resolveEdgeCandleTouch({
    isBuy: false, target: 90, stop: 110,
    bar: { open: 115, high: 116, low: 104 }
  });
  assert.deepEqual(outcome, { status: "LOSS", resolvedPrice: 115 });
  assert.equal(calculateEdgeR({ isBuy: false, entry: 100, stop: 110, resolvedPrice: outcome.resolvedPrice }), -1.5);
});

test("normal stop and target use their planned levels", () => {
  assert.deepEqual(resolveEdgeCandleTouch({
    isBuy: true, target: 110, stop: 90, bar: { open: 100, high: 105, low: 89 }
  }), { status: "LOSS", resolvedPrice: 90 });
  assert.deepEqual(resolveEdgeCandleTouch({
    isBuy: true, target: 110, stop: 90, bar: { open: 100, high: 111, low: 99 }
  }), { status: "WIN", resolvedPrice: 110 });
});

test("both levels touched in one candle remain excluded as ambiguous", () => {
  assert.deepEqual(resolveEdgeCandleTouch({
    isBuy: true, target: 110, stop: 90, bar: { open: 100, high: 111, low: 89 }
  }), { status: "AMBIGUOUS", resolvedPrice: null });
});

test("invalid inputs do not produce an outcome or R multiple", () => {
  assert.equal(resolveEdgeCandleTouch({ isBuy: true, target: 110, stop: 90, bar: { high: 111, low: 89, open: NaN } }), null);
  assert.equal(calculateEdgeR({ isBuy: true, entry: 100, stop: 100, resolvedPrice: 90 }), null);
});
