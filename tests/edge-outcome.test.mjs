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

test("score buckets are descriptive and reject invalid scores", async () => {
  const { edgeScoreBucket } = await import("../src/edge-outcome.js");
  assert.equal(edgeScoreBucket(59), "0-59");
  assert.equal(edgeScoreBucket(60), "60-69");
  assert.equal(edgeScoreBucket(79.9), "70-79");
  assert.equal(edgeScoreBucket(80), "80-89");
  assert.equal(edgeScoreBucket(100), "90-100");
  assert.equal(edgeScoreBucket(101), null);
  assert.equal(edgeScoreBucket("unknown"), null);
});

test("performance groups calculate win rate and expectancy R from resolved exits", async () => {
  const { buildEdgePerformanceGroup } = await import("../src/edge-outcome.js");
  const group = buildEdgePerformanceGroup([
    { signal: "ACHAT", entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "WIN", resolvedPrice: 110 } },
    { signal: "VENTE", entry: 100, stopPrice: 110, targetPrice: 90, edgeOutcome: { status: "LOSS", resolvedPrice: 115 } },
    { signal: "ACHAT", entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "PENDING" } }
  ]);
  assert.deepEqual(group, { sample: 2, wins: 1, losses: 1, winRate: 50, averageR: -0.25, expectancyR: -0.25 });
});

test("empty performance groups stay null rather than showing a misleading zero win rate", async () => {
  const { buildEdgePerformanceGroup } = await import("../src/edge-outcome.js");
  assert.deepEqual(buildEdgePerformanceGroup([]), { sample: 0, wins: 0, losses: 0, winRate: null, averageR: null, expectancyR: null });
});
test("legacy outcomes with null resolved price use the recorded TP or SL", async () => {
  const { buildEdgePerformanceGroup } = await import("../src/edge-outcome.js");
  const group = buildEdgePerformanceGroup([
    { signal: "ACHAT", entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "WIN", resolvedPrice: null } },
    { signal: "ACHAT", entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "LOSS", resolvedPrice: null } }
  ]);
  assert.equal(group.averageR, 0);
});

test("Edge performance is separated by instrument and score band with sample quality labels", async () => {
  const { buildEdgeInstrumentBreakdown } = await import("../src/edge-outcome.js");
  const items = [
    { instrument: "XAUUSD", alertSent: true, signal: "ACHAT", score: 85, entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "WIN", resolvedPrice: 110 } },
    { instrument: "XAUUSD", alertSent: true, signal: "VENTE", score: 85, entry: 100, stopPrice: 110, targetPrice: 90, edgeOutcome: { status: "LOSS", resolvedPrice: 110 } },
    { instrument: "BTC/USD", alertSent: true, signal: "ACHAT", score: 65, entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "WIN", resolvedPrice: 110 } },
    { instrument: "BTC/USD", alertSent: true, signal: "ACHAT", score: 65, entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "PENDING" } }
  ];
  const result = buildEdgeInstrumentBreakdown(items, "XAUUSD");
  assert.deepEqual(Object.keys(result), ["BTCUSD", "XAUUSD"]);
  assert.equal(result.XAUUSD.sample, 2);
  assert.equal(result.XAUUSD.winRate, 50);
  assert.equal(result.XAUUSD.sampleQuality, "ÉCHANTILLON INSUFFISANT");
  assert.equal(result.XAUUSD.byScore["80-89"].sample, 2);
  assert.equal(result.BTCUSD.sample, 1);
  assert.equal(result.BTCUSD.pending, 1);
  assert.equal(result.BTCUSD.byScore["60-69"].sample, 1);
  assert.equal(result.BTCUSD.byScore["60-69"].sampleQuality, "ÉCHANTILLON INSUFFISANT");
});

test("legacy Edge records use the explicit default instrument without mixing new instruments", async () => {
  const { buildEdgeInstrumentBreakdown } = await import("../src/edge-outcome.js");
  const result = buildEdgeInstrumentBreakdown([
    { alertSent: true, signal: "ACHAT", entry: 100, stopPrice: 90, targetPrice: 110, edgeOutcome: { status: "WIN", resolvedPrice: 110 } }
  ], "XAUUSD");
  assert.equal(result.XAUUSD.sample, 1);
});
