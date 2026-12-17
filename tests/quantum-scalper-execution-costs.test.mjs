import test from "node:test";
import assert from "node:assert/strict";
import { estimateQuantumExecutionCost } from "../src/quantum-scalper-execution-costs.js";

test("uses observed spread and converts round-trip commission into price units", () => {
  const result = estimateQuantumExecutionCost({
    bid: 99.9, ask: 100.1, slippagePerSide: 0.05,
    commissionRoundTripCash: 4, cashValuePerPriceUnitPerLot: 20, lots: 1
  });
  assert.equal(result.status, "OK");
  assert.equal(result.totalPriceUnits, 0.5);
  assert.deepEqual(result.components, {
    spread: 0.2, slippage: 0.1, commission: 0.2,
    latencyAdverseMove: 0, extraStress: 0
  });
  assert.equal(result.source, "OBSERVED_BID_ASK");
});

test("supports conservative spread and latency stress without a quote", () => {
  const result = estimateQuantumExecutionCost({
    fallbackSpread: 0.3, spreadStressMultiplier: 1.5,
    slippagePerSide: 0.1, latencyAdversePrice: 0.2, extraCostPrice: 0.05
  });
  assert.equal(result.status, "OK");
  assert.equal(result.totalPriceUnits, 0.9);
  assert.equal(result.source, "CONFIGURED_FALLBACK_SPREAD");
});

test("rejects malformed quotes and invalid contract conversion metadata", () => {
  assert.equal(estimateQuantumExecutionCost({ bid: 101, ask: 100 }).status, "INVALID");
  assert.equal(estimateQuantumExecutionCost({
    commissionRoundTripCash: 3, cashValuePerPriceUnitPerLot: 0
  }).status, "INVALID");
  assert.equal(estimateQuantumExecutionCost({ spreadStressMultiplier: 0.8 }).status, "INVALID");
});
