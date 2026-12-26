import test from "node:test";
import assert from "node:assert/strict";
import { buildQuantumResearchLedger } from "../src/quantum-research-ledger.js";

test("builds chronological daily gross-R baseline without claiming net returns", () => {
  const result = buildQuantumResearchLedger([
    { createdAt: Date.parse("2026-12-01T10:00:00Z"), outcome: "WIN", targetMove: 10, stopMove: 5 },
    { createdAt: Date.parse("2026-12-01T11:00:00Z"), outcome: "LOSS", targetMove: 10, stopMove: 5 },
    { createdAt: Date.parse("2026-12-02T10:00:00Z"), outcome: "WIN", targetMove: 5, stopMove: 5 }
  ]);
  assert.equal(result.status, "BASELINE_GROSS_PROXY_ONLY");
  assert.equal(result.baseline.periods, 2);
  assert.equal(result.baseline.daily[0].grossRProxy, 1);
  assert.equal(result.baseline.daily[1].grossRProxy, 1);
  assert.equal(result.challenger.status, "NOT_TRACKED");
  assert.equal(result.gateReady, false);
  assert.equal(result.promotion, "NONE");
  assert.equal(result.liveTrading, false);
  assert.ok(result.blockers.some(x => x.includes("commissions")));
});

test("timeouts and pending samples are visible but excluded from gross R", () => {
  const result = buildQuantumResearchLedger([
    { createdAt: Date.now(), outcome: "TIMEOUT", targetMove: 5, stopMove: 5 },
    { createdAt: Date.now(), outcome: "PENDING", targetMove: 5, stopMove: 5 }
  ]);
  assert.equal(result.baseline.resolvedTrades, 0);
  assert.equal(result.baseline.pending, 1);
  assert.equal(result.baseline.timeouts, 1);
  assert.equal(result.status, "COLLECTING_BASELINE");
});

test("malformed resolved samples are excluded and counted", () => {
  const result = buildQuantumResearchLedger([
    { createdAt: Date.now(), outcome: "WIN", targetMove: 5, stopMove: 0 }
  ]);
  assert.equal(result.baseline.missingRiskPlan, 1);
  assert.equal(result.baseline.resolvedTrades, 0);
});
