import test from "node:test";
import assert from "node:assert/strict";
import { runMultiAgentAnalysis, scannerAgent, analystAgent, brainAgent, riskAgent, signalEngineAgent } from "../src/multi-agent-engine.js";

function snapshot(overrides = {}) {
  return {
    symbol: "XAUUSD",
    timeframes: {
      M1: { ok: true, dataQuality: { ok: true } },
      M5: { ok: true, dataQuality: { ok: true } },
      M15: { ok: true, dataQuality: { ok: true } }
    },
    liveQuote: { quoteAgeSeconds: 2, spread: 0.2 },
    analysis: {
      direction: "BUY",
      alertLevel: "CONFIRMED",
      score: 82,
      alignedHigherTimeframes: 2,
      atr: 2,
      evidence: ["Structure haussière", "Momentum confirmé"]
    },
    riskChecks: { spreadOK: true, entryTriggerConfirmed: true, structuralPlanConfirmed: true },
    tradePlan: { confirmed: true },
    ...overrides
  };
}

test("scanner blocks missing or stale market data", () => {
  assert.equal(scannerAgent(null).approved, false);
  const stale = snapshot({ liveQuote: { quoteAgeSeconds: 180, spread: 0.2 } });
  assert.equal(scannerAgent(stale).approved, false);
  const missing = snapshot({ timeframes: { M1: { ok: true, dataQuality: { ok: true } }, M5: { ok: false, dataQuality: { ok: false } }, M15: { ok: true, dataQuality: { ok: true } } } });
  assert.deepEqual(scannerAgent(missing).missingTimeframes, ["M5"]);
});


test("scanner blocks timeframes without an explicit positive data-quality verdict", () => {
  const unknownQuality = snapshot({ timeframes: {
    M1: { ok: true }, M5: { ok: true, dataQuality: { ok: true } }, M15: { ok: true, dataQuality: { ok: true } }
  }});
  const result = scannerAgent(unknownQuality);
  assert.equal(result.approved, false);
  assert.deepEqual(result.missingTimeframes, ["M1"]);
  const negativeQuality = snapshot({ timeframes: {
    M1: { ok: true, dataQuality: { ok: false } }, M5: { ok: true, dataQuality: { ok: true } }, M15: { ok: true, dataQuality: { ok: true } }
  }});
  assert.equal(scannerAgent(negativeQuality).approved, false);
});

test("analyst requires an explicitly confirmed setup", () => {
  const early = snapshot({ analysis: { ...snapshot().analysis, alertLevel: "EARLY" } });
  assert.equal(analystAgent(early).status, "INSUFFICIENT");
  const noAlertLevel = snapshot({ analysis: { ...snapshot().analysis, alertLevel: undefined } });
  assert.equal(analystAgent(noAlertLevel).status, "INSUFFICIENT");
});

test("analyst consumes upstream direction and evidence without fabricating a bias", () => {
  assert.equal(analystAgent(snapshot()).direction, "BUY");
  assert.equal(analystAgent(snapshot({ analysis: { score: 90 } })).direction, "NEUTRAL");
});

test("brain requires explicit alignment and a score above threshold", () => {
  const good = brainAgent(analystAgent(snapshot()));
  assert.equal(good.status, "CONSENSUS");
  assert.ok(good.consensusScore >= 75);
  const missingAlignment = brainAgent(analystAgent(snapshot({ analysis: { direction: "BUY", score: 90, alertLevel: "CONFIRMED" } })));
  assert.equal(missingAlignment.status, "NO_CONSENSUS");
  const opposed = brainAgent(analystAgent(snapshot({ analysis: { ...snapshot().analysis, alignedHigherTimeframes: 0 } })));
  assert.equal(opposed.status, "NO_CONSENSUS");
});

test("risk agent fails closed when spread or ATR data is missing", () => {
  const market = snapshot({ liveQuote: { quoteAgeSeconds: 2 }, analysis: { ...snapshot().analysis, atr: null } });
  const result = riskAgent(market, scannerAgent(market));
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some(reason => reason.includes("spread ou ATR")));
});

test("risk agent fails closed when any critical check is missing", () => {
  const market = snapshot({ riskChecks: { spreadOK: true, entryTriggerConfirmed: false, structuralPlanConfirmed: true } });
  const result = riskAgent(market, scannerAgent(market));
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some(reason => reason.includes("Déclencheur")));
  assert.equal(result.liveTrading, false);
});

test("signal engine confirms a buy only when brain and risk both approve", () => {
  const brain = brainAgent(analystAgent(snapshot()));
  const risk = riskAgent(snapshot(), scannerAgent(snapshot()));
  const signal = signalEngineAgent(brain, risk);
  assert.equal(signal.status, "CONFIRMED");
  assert.equal(signal.signal, "ACHAT MAINTENANT");
  assert.equal(signal.execution, "AUCUN ORDRE REEL");
  const blocked = signalEngineAgent(brain, { approved: false, reasons: ["Spread"] });
  assert.equal(blocked.status, "WAIT");
  assert.equal(blocked.signal, null);
});

test("full orchestration produces an auditable trace and never enables live trading", () => {
  const result = runMultiAgentAnalysis(snapshot());
  assert.equal(result.status, "CONFIRMED");
  assert.deepEqual(Object.keys(result.agents), ["scanner", "analyst", "brain", "risk", "signal"]);
  assert.equal(result.liveTrading, false);
  assert.equal(result.execution, "AUCUN ORDRE REEL");
});

test("no signal is produced when upstream market data is not trustworthy", () => {
  const result = runMultiAgentAnalysis(snapshot({
    liveQuote: { quoteAgeSeconds: 300, spread: 0.2 }
  }));
  assert.equal(result.status, "WAIT");
  assert.equal(result.signal, null);
  assert.equal(result.agents.analyst.status, "SKIPPED");
});
