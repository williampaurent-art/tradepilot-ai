import test from "node:test";
import assert from "node:assert/strict";
import { runMultiAgentAssessment } from "../src/engine/multi-agent.js";

const market = {
  symbol: "XAUUSD",
  dataAvailable: true,
  candleCount: 250,
  quoteAgeSeconds: 2,
  marketOpen: true,
  timeframes: ["M1", "M5", "M15", "H1", "H4"]
};

const analysis = {
  signal: "ACHAT",
  score: 82,
  alertLevel: "CONFIRMED",
  confirmationBlockers: [],
  riskChecks: {
    spreadToATR: 0.12,
    spreadOK: true,
    entryTriggerConfirmed: true,
    structuralPlanConfirmed: true,
    marketRegime: "TREND"
  }
};

test("a confirmed setup can only become a manual-review signal", () => {
  const result = runMultiAgentAssessment({ market, analysis });
  assert.equal(result.final.status, "READY_FOR_MANUAL_REVIEW");
  assert.equal(result.final.signal, "ACHAT");
  assert.equal(result.final.execution, "MANUAL_ONLY");
  assert.equal(result.final.orderSent, false);
  assert.equal(result.final.liveTrading, false);
});

test("stale market data blocks the signal", () => {
  const result = runMultiAgentAssessment({
    market: { ...market, quoteAgeSeconds: 120 },
    analysis
  });
  assert.equal(result.agents.scanner.status, "BLOCKED");
  assert.equal(result.final.status, "NO_SIGNAL");
  assert.ok(result.final.blockers.includes("STALE_OR_UNKNOWN_QUOTE"));
});

test("an early or unconfirmed core setup is never promoted", () => {
  const result = runMultiAgentAssessment({
    market,
    analysis: { ...analysis, alertLevel: "EARLY" }
  });
  assert.equal(result.agents.analyst.status, "BLOCKED");
  assert.equal(result.final.status, "NO_SIGNAL");
});

test("risk vetoes an excessive spread and never permits live trading", () => {
  const result = runMultiAgentAssessment({
    market,
    analysis: { ...analysis, riskChecks: { ...analysis.riskChecks, spreadToATR: 0.45, spreadOK: false } }
  });
  assert.equal(result.agents.risk.status, "BLOCKED");
  assert.equal(result.final.status, "NO_SIGNAL");
  assert.equal(result.final.liveTrading, false);
  assert.equal(result.final.orderSent, false);
});

test("missing evidence fails closed", () => {
  const result = runMultiAgentAssessment({ market, analysis: { signal: "ACHAT", score: 90 } });
  assert.equal(result.final.status, "NO_SIGNAL");
  assert.ok(result.final.blockers.length > 0);
});
