import test from "node:test";
import assert from "node:assert/strict";
import { forecastNextM5 } from "../src/m5-forecast-engine.js";

test("forecast remains observation-only when frames or live quote are missing", () => {
  const result = forecastNextM5();
  assert.equal(result.status, "OBSERVATION_SEULEMENT");
  assert.equal(result.direction, "NEUTRE");
  assert.equal(result.agents.length, 12);
  assert.match(result.disclaimer, /pas des probabilités calibrées/i);
});

test("forecast never invents a directional bias without complete M1/M5/M15 and live checks", () => {
  const result = forecastNextM5({
    results: [],
    quote: { quoteAgeSeconds: 1, bid: 2000, ask: 2000.2 },
    marketOpen: true,
    calendar: { riskLevel: "FAIBLE", stale: false }
  });
  assert.equal(result.direction, "NEUTRE");
  assert.equal(result.status, "OBSERVATION_SEULEMENT");
  assert.ok(result.blockers.includes("M5 indisponible"));
});

test("forecast exposes an exact target candle slot and refuses a target without a directional edge", () => {
  const result = forecastNextM5({ now: Date.parse("2026-11-29T12:02:00Z") });
  assert.equal(result.targetCandle.timeframe, "M5");
  assert.equal(result.targetCandle.openTime, null);
  assert.equal(result.targetCandle.closeTime, null);
  assert.equal(result.targetPrice.direction, "NEUTRE");
  assert.equal(result.targetPrice.price, null);
  assert.match(result.targetPrice.basis, /ATR/);
});
