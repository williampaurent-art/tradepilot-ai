import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOracleForecastAlert,
  buildOracleForecastTelegramMessage,
  shouldSendOracleForecastAlert
} from "../src/oracle-forecast-telegram-alerts.js";

function forecast(overrides = {}) {
  return {
    instrument: "XAUUSD",
    status: "SCENARIOS_CONDITIONNELS",
    generatedAt: "2026-12-19T10:00:00.000Z",
    reference: { price: 3672.69, anchorTime: 1797674400000 },
    dataCoverage: { quoteAgeSeconds: 4 },
    agentCoverage: { available: 10, total: 12 },
    scenarios: [
      { direction: "BAISSIER", rankScore: 78, alignedAgents: 8, targetPrice: 3658, targetZone: { low: 3656, high: 3660 }, trigger: "Clôture M5 sous 3670", invalidation: "Clôture M5 au-dessus de 3680", horizonMinutes: [5, 15, 60, 240], evidence: ["Perte de momentum acheteur", "Liquidité vendeuse proche"] },
      { direction: "NEUTRE", rankScore: 61, alignedAgents: 2, targetPrice: null, trigger: "Range", invalidation: "Cassure H1" },
      { direction: "HAUSSIER", rankScore: 42, alignedAgents: 3, targetPrice: 3685, trigger: "Cassure", invalidation: "Perte du support" }
    ],
    ...overrides
  };
}

test("Oracle Telegram alert uses a conditional forward scenario, not an impulse description", () => {
  const alert = buildOracleForecastAlert(forecast());
  assert.equal(alert.direction, "BAISSIER");
  assert.equal(alert.referencePrice, 3672.69);
  assert.equal(alert.targetPrice, 3658);
  assert.equal(alert.rankMargin, 17);
  const message = buildOracleForecastTelegramMessage(alert);
  assert.match(message, /SCÉNARIO ANTICIPÉ BAISSIER/);
  assert.match(message, /Zone cible structurelle/);
  assert.match(message, /Déclencheur à surveiller/);
  assert.match(message, /Invalidation du scénario/);
  assert.match(message, /PAS une probabilité/);
  assert.match(message, /ce n'est pas un ordre ni un signal d'entrée/);
});

test("Oracle forecast alert refuses stale, incomplete or weak scenarios", () => {
  assert.equal(buildOracleForecastAlert(forecast({ status: "OBSERVATION_SEULEMENT" })), null);
  assert.equal(buildOracleForecastAlert(forecast({ dataCoverage: { quoteAgeSeconds: 90 } })), null);
  assert.equal(buildOracleForecastAlert(forecast({ dataCoverage: { quoteAgeSeconds: null } })), null);
  assert.equal(buildOracleForecastAlert(forecast({ agentCoverage: { available: 2 } })), null);
  assert.equal(buildOracleForecastAlert(forecast({ scenarios: [
    { direction: "HAUSSIER", rankScore: 66, targetPrice: 3700, trigger: "x", invalidation: "y" },
    { direction: "BAISSIER", rankScore: 60, targetPrice: 3650, trigger: "x", invalidation: "y" }
  ] })), null);
  assert.equal(buildOracleForecastAlert(forecast({ scenarios: [
    { direction: "NEUTRE", rankScore: 90 },
    { direction: "BAISSIER", rankScore: 70, targetPrice: 3650, trigger: "x", invalidation: "y" }
  ] })), null);
});

test("Oracle forecast Telegram alerts are deduplicated by forecast anchor", () => {
  const alert = buildOracleForecastAlert(forecast());
  assert.equal(shouldSendOracleForecastAlert(alert, null), true);
  assert.equal(shouldSendOracleForecastAlert(alert, { forecastId: alert.id }), false);
  assert.equal(shouldSendOracleForecastAlert(alert, { forecastId: "older-anchor" }), true);
});

test("BTC Oracle alerts use the BTC/USD market label", () => {
  const alert = buildOracleForecastAlert(forecast({ instrument: "BTCUSD" }));
  assert.equal(alert.instrument, "BTCUSD");
  assert.match(buildOracleForecastTelegramMessage(alert), /TRADEPILOT ORACLE — BTC\/USD/);
});


test("Oracle Telegram notifications enforce a two-hour per-instrument cooldown", () => {
  const alert = buildOracleForecastAlert(forecast());
  const sentAt = "2026-12-19T10:00:00.000Z";
  assert.equal(shouldSendOracleForecastAlert(alert, { forecastId: "older", sentAt }, {
    now: Date.parse("2026-12-19T11:59:59.000Z")
  }), false);
  assert.equal(shouldSendOracleForecastAlert(alert, { forecastId: "older", sentAt }, {
    now: Date.parse("2026-12-19T12:00:00.000Z")
  }), true);
});

test("Oracle Telegram cooldown blocks direction changes during the quiet period", () => {
  const alert = buildOracleForecastAlert(forecast());
  assert.equal(shouldSendOracleForecastAlert(alert, {
    forecastId: "different-direction",
    sentAt: "2026-12-19T10:00:00.000Z"
  }, { now: Date.parse("2026-12-19T10:45:00.000Z") }), false);
});

test("Oracle Telegram cooldown allows a first alert and legacy records without sentAt", () => {
  const alert = buildOracleForecastAlert(forecast());
  assert.equal(shouldSendOracleForecastAlert(alert, null, { now: 100000 }), true);
  assert.equal(shouldSendOracleForecastAlert(alert, { forecastId: "older" }, { now: 100000 }), true);
});


test("Oracle refuses a bullish scenario with a downside target or too few aligned agents", () => {
  const inverted = forecast({
    scenarios: [
      { direction: "HAUSSIER", rankScore: 82, alignedAgents: 8, targetPrice: 3650, trigger: "Cassure M5", invalidation: "Sous support" },
      { direction: "BAISSIER", rankScore: 60, alignedAgents: 2, targetPrice: 3640, trigger: "Perte M5", invalidation: "Au-dessus résistance" }
    ]
  });
  assert.equal(buildOracleForecastAlert(inverted), null);
  const weakEnsemble = forecast({
    scenarios: [
      { direction: "BAISSIER", rankScore: 82, alignedAgents: 2, targetPrice: 3650, trigger: "Perte M5", invalidation: "Au-dessus résistance" },
      { direction: "NEUTRE", rankScore: 60, alignedAgents: 8, targetPrice: 3670, trigger: "Range", invalidation: "Cassure" }
    ]
  });
  assert.equal(buildOracleForecastAlert(weakEnsemble), null);
});

test("Oracle refuses target zones that contradict the forecast direction", () => {
  const inconsistentZone = forecast({
    scenarios: [
      { direction: "BAISSIER", rankScore: 82, alignedAgents: 8, targetPrice: 3650,
        targetZone: { low: 3680, high: 3690 }, trigger: "Perte M5", invalidation: "Au-dessus résistance" },
      { direction: "NEUTRE", rankScore: 60, alignedAgents: 2, targetPrice: 3670, trigger: "Range", invalidation: "Cassure" }
    ]
  });
  assert.equal(buildOracleForecastAlert(inconsistentZone), null);
});
