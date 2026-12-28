import test from "node:test";
import assert from "node:assert/strict";
import { runUltimaStpCostSensitivity } from "../src/ultima-stp-sensitivity.mjs";

function history() {
  return Array.from({ length: 420 }, (_, i) => ({
    open: 2000 + Math.sin(i / 4) * 2,
    high: 2002 + Math.sin(i / 4) * 2,
    low: 1998 + Math.sin(i / 4) * 2,
    close: 2000 + Math.sin(i / 4) * 2 + 0.2,
    timestamp: i * 60_000
  }));
}

test("runs identical walk-forward indicator sets under multiple labelled cost stresses", () => {
  const signals = [{ name: "EMA-RSI", signals: Array.from({ length: 15 }, (_, i) => ({
    index: 30 + i * 20, direction: i % 2 ? "SELL" : "BUY"
  })) }];
  const result = runUltimaStpCostSensitivity(history(), signals, {
    priceDigits: 2,
    testBars: 100,
    warmupBars: 30,
    maxHoldBars: 5,
    riskPerTrade: 1,
    stopDistance: 1,
    targetDistance: 1,
    scenarios: [
      { label: "stress-low", spreadPoints: 10, slippagePricePerSide: 0.01 },
      { label: "stress-high", spreadPoints: 40, slippagePricePerSide: 0.05 }
    ]
  });
  assert.equal(result.scenarios.length, 2);
  assert.equal(result.scenarios[0].scenario.spreadPrice, 0.1);
  assert.equal(result.scenarios[1].scenario.spreadPrice, 0.4);
  assert.ok(result.scenarios.every(s => s.folds.length > 0));
  assert.equal(result.researchOnly, true);
  assert.equal(result.productionEligible, false);
  assert.match(result.conclusion, /Analyse de sensibilité uniquement/);
});

test("rejects a single scenario and duplicate labels", () => {
  const base = { priceDigits: 2, scenarios: [
    { label: "same", spreadPoints: 10, slippagePricePerSide: 0.01 },
    { label: "same", spreadPoints: 20, slippagePricePerSide: 0.02 }
  ] };
  assert.throws(() => runUltimaStpCostSensitivity(history(), [], {
    ...base, scenarios: [base.scenarios[0]]
  }), /au moins deux scénarios/);
  assert.throws(() => runUltimaStpCostSensitivity(history(), [{ name: "A", signals: [] }], base), /libellé unique/);
});
