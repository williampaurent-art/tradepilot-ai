import test from "node:test";
import assert from "node:assert/strict";
import { detectEarlyMomentum, buildEarlyMomentumMessage } from "../src/early-momentum-alerts.js";

function sample(overrides = {}) {
  return {
    ok: true,
    instrument: "XAUUSD",
    liveQuote: { mid: 4025.4, spread: 0.2, quoteAgeSeconds: 2 },
    market: {
      atrM1: 1.2,
      trendM1: "HAUSSIER",
      trendM5: "HAUSSIER",
      trendM15: "NEUTRE",
      rsiM1: 61,
      macdM1: { histogram: 0.4 },
      adxM1: { adx: 24, plusDI: 28, minusDI: 12 },
      volatility: { status: "ACCELERATION" },
      marketPhase: "CASSURE_EN_ATTENTE",
      breakoutRetest: { brokeUp: true, brokeDown: false }
    },
    ...overrides
  };
}

test("detects bullish impulse independently from confirmed entry", () => {
  const result = detectEarlyMomentum(sample({ alertLevel: "EARLY" }));
  assert.equal(result.level, "IMPULSION");
  assert.equal(result.direction, "ACHAT");
  assert.equal(result.entryAllowed, false);
  assert.ok(result.score >= 65);
});

test("rejects stale quotes and excessive spread", () => {
  assert.equal(detectEarlyMomentum(sample({ liveQuote: { mid: 4000, spread: 0.2, quoteAgeSeconds: 90 } })).level, "NONE");
  assert.equal(detectEarlyMomentum(sample({ liveQuote: { mid: 4000, spread: 1, quoteAgeSeconds: 2 } })).level, "NONE");
});

test("does not emit a directional alert when both sides are ambiguous", () => {
  const market = { ...sample().market, trendM1: "NEUTRE", trendM5: "NEUTRE", trendM15: "NEUTRE", rsiM1: 50, macdM1: { histogram: 0 }, adxM1: { adx: 12, plusDI: 12, minusDI: 12 }, volatility: { status: "NORMAL" }, marketPhase: "MARCHE_MIXTE", breakoutRetest: {} };
  assert.equal(detectEarlyMomentum(sample({ market })).level, "NONE");
});

test("early message explicitly forbids treating it as an entry signal", () => {
  const message = buildEarlyMomentumMessage("XAUUSD", { level: "PRE_ALERTE", direction: "ACHAT", score: 55, reasons: ["Pression acheteuse"] }, { mid: 4025.4 });
  assert.match(message, /PRÉ-ALERTE/);
  assert.match(message, /PAS un signal d'entrée/);
});
