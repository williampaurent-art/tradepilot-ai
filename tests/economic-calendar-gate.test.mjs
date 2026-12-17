import test from "node:test";
import assert from "node:assert/strict";
import { evaluateEconomicCalendarGate } from "../src/economic-calendar-gate.js";

test("calendar remains advisory unless explicitly required", () => {
  const result = evaluateEconomicCalendarGate({ safeToTrade: false, status: "API_KEY_MISSING" });
  assert.equal(result.blocked, false);
  assert.equal(result.status, "ADVISORY_ONLY");
});

test("required calendar fails closed when key or provider is unavailable", () => {
  const missing = evaluateEconomicCalendarGate({ safeToTrade: false, status: "API_KEY_MISSING" }, true);
  assert.equal(missing.blocked, true);
  assert.equal(missing.providerStatus, "API_KEY_MISSING");
  const absent = evaluateEconomicCalendarGate(null, true);
  assert.equal(absent.blocked, true);
  assert.equal(absent.providerStatus, "UNAVAILABLE");
});

test("required calendar blocks stale or unverified context", () => {
  const stale = evaluateEconomicCalendarGate({ safeToTrade: false, status: "API_ERROR_USING_STALE_CACHE" }, true);
  assert.equal(stale.blocked, true);
});

test("required calendar blocks active high-impact blackout", () => {
  const active = evaluateEconomicCalendarGate({ safeToTrade: true, blackout: true, status: "BLACKOUT" }, true);
  assert.equal(active.blocked, true);
  assert.equal(active.status, "ECONOMIC_BLACKOUT");
});

test("required calendar allows only verified non-blackout context", () => {
  const clear = evaluateEconomicCalendarGate({ safeToTrade: true, blackout: false, status: "OK" }, true);
  assert.equal(clear.blocked, false);
  assert.equal(clear.status, "CLEAR");
});
