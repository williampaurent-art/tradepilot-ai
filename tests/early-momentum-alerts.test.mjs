import test from "node:test";
import assert from "node:assert/strict";
import { detectEarlyMomentum, buildEarlyMomentumMessage, measureLiveQuoteImpulse, isGenuinePrecursorAlert, isTelegramMomentumAlert } from "../src/early-momentum-alerts.js";

function sample(overrides = {}) {
  return {
    ok: true,
    dataQuality: { M1: { ok: true }, M5: { ok: true } },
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

test("breakout without measured live displacement is only a pre-alert", () => {
  const result = detectEarlyMomentum(sample({ alertLevel: "EARLY" }));
  assert.equal(result.level, "PRE_ALERTE");
  assert.equal(result.direction, "ACHAT");
  assert.equal(result.hardImpulseConfirmation, false);
  assert.equal(result.entryAllowed, false);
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

test("uses production anticipation schema and detects a bullish impulse", () => {
  const market = {
    atrM1: 1.9081, trendM1: "HAUSSIER", trendM5: "HAUSSIER", trendM15: "HAUSSIER",
    rsiM1: 65.64, macdM1: { histogram: -0.316 },
    adxM1: { adx: 53.64, plusDI: 26.48, minusDI: 9.03 },
    volatility: "NORMALE", marketPhase: "CASSURE_HAUSSIERE",
    breakoutRetest: { brokeUp: false, brokeDown: false }
  };
  const anticipation = {
    direction: "HAUSSIER", confluenceIndex: 64,
    leadingEvidence: ["M1 pressure", "M5 pressure", "M15 momentum"],
    volatility: { compression: true, pressure: true, impulse: true }
  };
  const result = detectEarlyMomentum({
    ok: true, dataQuality: { M1: { ok: true }, M5: { ok: true } }, instrument: "XAUUSD",
    liveQuote: { mid: 3713.53, spread: 0.14, quoteAgeSeconds: 0 },
    market, advancedIntelligence: { anticipation }
  });
  assert.equal(result.level, "PRE_ALERTE");
  assert.equal(result.direction, "ACHAT");
  assert.equal(result.hardImpulseConfirmation, false);
  assert.equal(result.entryAllowed, false);
});

test("raises a pre-alert from compression and leading pressure before a breakout", () => {
  const market = {
    atrM1: 1, trendM1: "HAUSSIER", trendM5: "NEUTRE", trendM15: "NEUTRE",
    rsiM1: 56, macdM1: { histogram: -0.1 },
    adxM1: { adx: 16, plusDI: 20, minusDI: 12 },
    volatility: "NORMALE", marketPhase: "COMPRESSION",
    breakoutRetest: {}
  };
  const anticipation = {
    direction: "HAUSSIER", confluenceIndex: 60,
    leadingEvidence: ["EMA pressure", "DI pressure", "liquidity pressure"],
    volatility: { compression: true, pressure: true, impulse: false }
  };
  const result = detectEarlyMomentum({
    ok: true, dataQuality: { M1: { ok: true }, M5: { ok: true } }, instrument: "XAUUSD",
    liveQuote: { mid: 3700, spread: 0.1, quoteAgeSeconds: 1 },
    market, advancedIntelligence: { anticipation }
  });
  assert.equal(result.level, "PRE_ALERTE");
  assert.equal(result.direction, "ACHAT");
  assert.equal(result.entryAllowed, false);
});

test("fails closed when M1/M5 candle quality is not validated", () => {
  const result = detectEarlyMomentum(sample({ dataQuality: { M1: { ok: true }, M5: { ok: false } } }));
  assert.equal(result.level, "NONE");
});

test("downgrades an impulse when execution-timeframe evidence conflicts", () => {
  const market = {
    atrM1: 1.9794, trendM1: "NEUTRE", trendM5: "HAUSSIER", trendM15: "HAUSSIER",
    rsiM1: 29.8, macdM1: { histogram: -0.9907 },
    adxM1: { adx: 43.79, plusDI: 10.7, minusDI: 36.14 },
    volatility: "NORMALE", marketPhase: "CASSURE_HAUSSIERE",
    breakoutRetest: { brokeUp: true, brokeDown: false }
  };
  const anticipation = {
    direction: "HAUSSIER", confluenceIndex: 59,
    leadingEvidence: ["M5 EMA", "M15 DI", "H1 pressure"],
    volatility: { compression: false, pressure: true, impulse: true }
  };
  const result = detectEarlyMomentum({
    ok: true, dataQuality: { M1: { ok: true }, M5: { ok: true } },
    liveQuote: { mid: 3703.93, spread: 0.14, quoteAgeSeconds: 1 },
    market, advancedIntelligence: {
      anticipation, alignment: { higherTimeframeBias: "BAISSIER" }
    }
  });
  assert.equal(result.level, "PRE_ALERTE");
  assert.equal(result.direction, "ACHAT");
  assert.ok(result.score < 65);
  assert.ok(result.reasons.some(reason => reason.includes("pression DMI opposée")));
  assert.equal(result.entryAllowed, false);
});

test("does not treat a false bullish breakout phase as a real breakout", () => {
  const market = {
    ...sample().market,
    trendM1: "HAUSSIER", trendM5: "HAUSSIER", trendM15: "NEUTRE",
    rsiM1: 50, macdM1: { histogram: 0 },
    adxM1: { adx: 10, plusDI: 10, minusDI: 10 },
    volatility: "NORMALE", marketPhase: "FAUSSE_CASSURE_HAUSSIERE",
    breakoutRetest: { brokeUp: false, brokeDown: false }
  };
  const result = detectEarlyMomentum(sample({ market }));
  assert.equal(result.level, "NONE");
});

test("does not penalize indeterminate anticipation as an opposing bias", () => {
  const signal = sample({ advancedIntelligence: { anticipation: { direction: "INDETERMINE", confluenceIndex: 49, leadingEvidence: [] } } });
  const result = detectEarlyMomentum(signal);
  assert.equal(result.direction, "ACHAT");
  assert.ok(!result.reasons.some(reason => reason.includes("anticipation multi-indices opposée")));
});

test("measures a fresh intrabar quote displacement against the last closed M1 candle", () => {
  const now = 1_800_000_055_000;
  const impulse = measureLiveQuoteImpulse(
    [{ time: now - 115_000, close: 3700 }],
    { mid: 3701.2, quoteAgeSeconds: 1 },
    1,
    now
  );
  assert.equal(impulse.available, true);
  assert.equal(impulse.direction, "HAUSSIER");
  assert.equal(impulse.status, "IMPULSION_LIVE");
  assert.equal(impulse.atrMultiple, 1.2);
});

test("rejects stale M1 anchors for live quote impulse measurement", () => {
  const now = 1_800_000_300_000;
  const impulse = measureLiveQuoteImpulse(
    [{ time: now - 400_000, close: 3700 }],
    { mid: 3702, quoteAgeSeconds: 1 },
    1,
    now
  );
  assert.equal(impulse.available, false);
});

test("detects a strong live Gold displacement even before candle indicators align", () => {
  const market = {
    ...sample().market,
    trendM1: "NEUTRE", trendM5: "NEUTRE", trendM15: "NEUTRE",
    rsiM1: 50, macdM1: { histogram: 0 },
    adxM1: { adx: 12, plusDI: 12, minusDI: 12 },
    volatility: "NORMALE", marketPhase: "MARCHE_MIXTE", breakoutRetest: {},
    liveImpulse: { available: true, direction: "HAUSSIER", atrMultiple: 1.5 }
  };
  const result = detectEarlyMomentum(sample({
    market,
    advancedIntelligence: { anticipation: {
      direction: "HAUSSIER", confluenceIndex: 55, leadingEvidence: [],
      volatility: { compression: false, pressure: false, impulse: true }
    } }
  }));
  assert.equal(result.level, "IMPULSION");
  assert.equal(result.direction, "ACHAT");
  assert.equal(result.hardImpulseConfirmation, true);
  assert.equal(result.entryAllowed, false);
  assert.ok(result.reasons.some(reason => reason.includes("Déplacement live haussier")));
});


test("Telegram gate accepts a multi-factor compression precursor before displacement", () => {
  const signal = {
    ok: true,
    dataQuality: { M1: { ok: true }, M5: { ok: true } },
    liveQuote: { mid: 4025.4, spread: 0.2, quoteAgeSeconds: 2 },
    market: { atrM1: 1.2, marketPhase: "COMPRESSION", breakoutRetest: {},
      liveImpulse: { available: false } },
    advancedIntelligence: { anticipation: {
      direction: "HAUSSIER", confluenceIndex: 61,
      leadingEvidence: ["EMA pressure", "DI pressure", "liquidity pressure"],
      volatility: { compression: true, pressure: true }
    } }
  };
  assert.equal(isGenuinePrecursorAlert({
    level: "PRE_ALERTE", direction: "ACHAT", score: 58, hardImpulseConfirmation: false
  }, signal), true);
});

test("Telegram gate rejects live impulses, breakouts and non-anticipatory alerts", () => {
  const base = {
    ok: true,
    dataQuality: { M1: { ok: true }, M5: { ok: true } },
    liveQuote: { mid: 4025.4, spread: 0.2, quoteAgeSeconds: 2 },
    market: { atrM1: 1.2, marketPhase: "COMPRESSION", breakoutRetest: {},
      liveImpulse: { available: false } },
    advancedIntelligence: { anticipation: {
      direction: "HAUSSIER", confluenceIndex: 61,
      leadingEvidence: ["EMA pressure", "DI pressure", "liquidity pressure"],
      volatility: { compression: true, pressure: true }
    } }
  };
  const alert = { level: "PRE_ALERTE", direction: "ACHAT", score: 58, hardImpulseConfirmation: false };
  assert.equal(isGenuinePrecursorAlert({ ...alert, level: "IMPULSION" }, base), false);
  assert.equal(isGenuinePrecursorAlert(alert, {
    ...base, market: { ...base.market, liveImpulse: { available: true, direction: "HAUSSIER", atrMultiple: 0.8 } }
  }), false);
  assert.equal(isGenuinePrecursorAlert(alert, {
    ...base, market: { ...base.market, breakoutRetest: { brokeUp: true } }
  }), false);
  assert.equal(isGenuinePrecursorAlert(alert, {
    ...base, advancedIntelligence: { anticipation: { ...base.advancedIntelligence.anticipation, leadingEvidence: ["one"] } }
  }), false);
});

test("Telegram radar sends objectively confirmed live impulses without calling them entries", async () => {
  const signal = {
    ok: true,
    liveQuote: { mid: 4025.4, spread: 0.2, quoteAgeSeconds: 2 },
    dataQuality: { M1: { ok: true }, M5: { ok: true } },
    market: { atrM1: 1.2 }
  };
  const { isTelegramMomentumAlert } = await import("../src/early-momentum-alerts.js");
  assert.equal(isTelegramMomentumAlert({
    level: "IMPULSION", direction: "ACHAT", score: 82, hardImpulseConfirmation: true
  }, { ...signal, market: { ...signal.market, liveImpulse: { available: true, direction: "HAUSSIER", atrMultiple: 0.9 } } }), true);
  assert.equal(isTelegramMomentumAlert({
    level: "IMPULSION", direction: "VENTE", score: 82, hardImpulseConfirmation: true
  }, { ...signal, market: { ...signal.market, liveImpulse: { available: true, direction: "HAUSSIER", atrMultiple: 1.2 } } }), false);
  assert.equal(isTelegramMomentumAlert({
    level: "IMPULSION", direction: "VENTE", score: 82, hardImpulseConfirmation: false
  }, signal), false);
  assert.equal(isTelegramMomentumAlert({
    level: "IMPULSION", direction: "ACHAT", score: 82, hardImpulseConfirmation: true
  }, { ...signal, liveQuote: { quoteAgeSeconds: 120 }, market: { liveImpulse: { available: true, direction: "HAUSSIER", atrMultiple: 1 } } }), false);
});


test("Telegram gate blocks precursor alerts with stale quotes, wide spreads or bad candle quality", () => {
  const signal = {
    ok: true,
    liveQuote: { mid: 4025.4, spread: 0.2, quoteAgeSeconds: 2 },
    dataQuality: { M1: { ok: true }, M5: { ok: true } },
    market: { atrM1: 1.2, marketPhase: "COMPRESSION", breakoutRetest: {}, liveImpulse: { available: false } },
    advancedIntelligence: { anticipation: {
      direction: "HAUSSIER", confluenceIndex: 61,
      leadingEvidence: ["EMA pressure", "DI pressure", "liquidity pressure"],
      volatility: { compression: true, pressure: true }
    } }
  };
  const alert = { level: "PRE_ALERTE", direction: "ACHAT", score: 58, hardImpulseConfirmation: false };
  assert.equal(isTelegramMomentumAlert(alert, signal), true);
  assert.equal(isTelegramMomentumAlert(alert, { ...signal, liveQuote: { ...signal.liveQuote, quoteAgeSeconds: 90 } }), false);
  assert.equal(isTelegramMomentumAlert(alert, { ...signal, liveQuote: { ...signal.liveQuote, spread: 0.5 } }), false);
  assert.equal(isTelegramMomentumAlert(alert, { ...signal, dataQuality: { M1: { ok: true }, M5: { ok: false } } }), false);
});

test("Telegram gate blocks a precursor against the higher-timeframe bias", () => {
  const signal = {
    ok: true,
    liveQuote: { mid: 4025.4, spread: 0.2, quoteAgeSeconds: 2 },
    dataQuality: { M1: { ok: true }, M5: { ok: true } },
    market: { atrM1: 1.2, marketPhase: "COMPRESSION", breakoutRetest: {}, liveImpulse: { available: false } },
    advancedIntelligence: {
      anticipation: {
        direction: "HAUSSIER", confluenceIndex: 61,
        leadingEvidence: ["EMA pressure", "DI pressure", "liquidity pressure"],
        volatility: { compression: true, pressure: true }
      },
      alignment: { higherTimeframeBias: "BAISSIER" }
    }
  };
  assert.equal(isTelegramMomentumAlert({
    level: "PRE_ALERTE", direction: "ACHAT", score: 58, hardImpulseConfirmation: false
  }, signal), false);
});
