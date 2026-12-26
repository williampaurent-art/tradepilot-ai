import test from "node:test";
import assert from "node:assert/strict";
import { createMovementStudy, updateMovementStudies, summarizeMovementStudies } from "../src/price-movement-study.js";

const bar = (time, high, low) => ({ time, high, low });
test("compares symmetric upward and downward targets and resolves first touch", () => {
  const sample = {
    createdAt: 0, firstEligibleBarTime: 60_000,
    movementStudy: createMovementStudy(4500, 0)
  };
  updateMovementStudies(sample, [bar(60_000, 4506, 4499)], 120_000);
  assert.equal(sample.movementStudy.results["5m_5p"].outcome, "UP_FIRST");
  assert.equal(sample.movementStudy.results["5m_10p"].outcome, "PENDING");
  const summary = summarizeMovementStudies([sample]);
  assert.equal(summary.groups.find(x => x.horizonMinutes === 5 && x.targetPoints === 5).upFirst, 1);
});

test("marks same-candle double touches ambiguous and never guesses direction", () => {
  const sample = { createdAt: 0, firstEligibleBarTime: 60_000, movementStudy: createMovementStudy(4500, 0) };
  updateMovementStudies(sample, [bar(60_000, 4511, 4489)], 120_000);
  assert.equal(sample.movementStudy.results["5m_5p"].outcome, "AMBIGUOUS");
  assert.equal(sample.movementStudy.results["5m_10p"].outcome, "AMBIGUOUS");
});

test("marks no touch only after each horizon has fully elapsed", () => {
  const sample = { createdAt: 0, firstEligibleBarTime: 60_000, movementStudy: createMovementStudy(4500, 0) };
  updateMovementStudies(sample, [bar(60_000, 4502, 4498)], 4 * 60_000);
  assert.equal(sample.movementStudy.results["5m_5p"].outcome, "PENDING");
  updateMovementStudies(sample, [], 5 * 60_000);
  assert.equal(sample.movementStudy.results["5m_5p"].outcome, "NO_TOUCH");
  assert.equal(sample.movementStudy.results["10m_5p"].outcome, "PENDING");
});
