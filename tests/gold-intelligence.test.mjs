import test from "node:test";
import assert from "node:assert/strict";
import { getFallbackGoldCalendar, getGoldNewsIntelligence } from "../src/gold-intelligence.js";

function fakeKV() {
  const values = new Map();
  return { get: async key => values.get(key) || null, put: async (key, value) => values.set(key, value) };
}

test("fallback calendar keeps only high-impact USD and EUR events and marks fresh source", async () => {
  const originalFetch = globalThis.fetch;
  const future = new Date(Date.now() + 45 * 60_000).toISOString();
  globalThis.fetch = async () => new Response(JSON.stringify([
    { title: "US CPI", country: "USD", date: future, impact: "High", forecast: "2.5%" },
    { title: "ECB Rate Decision", country: "EUR", date: future, impact: "High" },
    { title: "Japan CPI", country: "JPY", date: future, impact: "High" },
    { title: "US Housing", country: "USD", date: future, impact: "Low" }
  ]), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const result = await getFallbackGoldCalendar({ TP_STATE: fakeKV() });
    assert.equal(result.status, "OK");
    assert.equal(result.safeToTrade, true);
    assert.equal(result.events.length, 2);
    assert.equal(result.nextEvent.name, "US CPI");
    assert.equal(result.riskLevel, "ELEVE");
  } finally { globalThis.fetch = originalFetch; }
});

test("news intelligence ranks gold-sensitive headlines and reports X as unconfigured", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ articles: [
    { title: "Federal Reserve signals interest rate decision as US Treasury yields rise", url: "https://example.com/fed", domain: "example.com", seendate: "20261217T120000Z" },
    { title: "Local sports result", url: "https://example.com/sport", domain: "example.com", seendate: "20261217T110000Z" }
  ] }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const result = await getGoldNewsIntelligence({ TP_STATE: fakeKV() });
    assert.equal(result.ok, true);
    assert.equal(result.articles.length, 1);
    assert.equal(result.articles[0].priority, "HIGH");
    assert.equal(result.articles[0].direction, "NON_DETERMINE");
    assert.equal(result.sources.find(source => source.name === "X API v2").status, "NOT_CONFIGURED");
  } finally { globalThis.fetch = originalFetch; }
});
