import test from "node:test";
import assert from "node:assert/strict";
import { getFallbackGoldCalendar, getGoldNewsIntelligence } from "../src/gold-intelligence.js";

function fakeKV() {
  const values = new Map();
  return { get: async key => values.get(key) || null, put: async (key, value) => values.set(key, value) };
}
function utcIcsDate(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

test("official BLS ICS fallback parses relevant releases and remains explicitly partial", async () => {
  const originalFetch = globalThis.fetch;
  const future = utcIcsDate(new Date(Date.now() + 45 * 60_000));
  const ics = [
    "BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Consumer Price Index",
    "DTSTART:" + future, "END:VEVENT", "BEGIN:VEVENT",
    "SUMMARY:College Enrollment", "DTSTART:" + future, "END:VEVENT", "END:VCALENDAR"
  ].join("\r\n");
  globalThis.fetch = async () => new Response(ics, { status: 200, headers: { "content-type": "text/calendar" } });
  try {
    const result = await getFallbackGoldCalendar({ TP_STATE: fakeKV() });
    assert.equal(result.status, "PARTIAL_OK");
    assert.equal(result.configured, false);
    assert.equal(result.safeToTrade, false);
    assert.equal(result.events.length, 1);
    assert.equal(result.nextEvent.name, "Consumer Price Index");
    assert.equal(result.coverage, "PARTIAL_OFFICIAL_US_RELEASES");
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

test("news collection survives KV write quota and reuses isolate memory cache", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ articles: [
      { title: "Gold and Federal Reserve rate decision", url: "https://example.com/gold-fed", domain: "example.com", seendate: "20261217T120000Z" }
    ] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const env = { TP_STATE: { get: async () => null, put: async () => { throw new Error("KV put() limit exceeded for the day."); } } };
  try {
    const first = await getGoldNewsIntelligence(env, { forceRefresh: true });
    assert.equal(first.ok, true);
    assert.match(first.cacheWriteWarning, /KV put/);
    const second = await getGoldNewsIntelligence(env);
    assert.equal(second.cache, "MEMORY");
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("official calendar remains available when KV writes are quota-limited", async () => {
  const originalFetch = globalThis.fetch;
  const future = utcIcsDate(new Date(Date.now() + 45 * 60_000));
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Consumer Price Index", "DTSTART:" + future, "END:VEVENT", "END:VCALENDAR"].join("\\r\\n");
  globalThis.fetch = async () => new Response(ics, { status: 200, headers: { "content-type": "text/calendar" } });
  const env = { TP_STATE: { get: async () => null, put: async () => { throw new Error("KV put() limit exceeded for the day."); } } };
  try {
    const result = await getFallbackGoldCalendar(env, { forceRefresh: true });
    assert.equal(result.status, "PARTIAL_OK");
    assert.match(result.cacheWriteWarning, /KV put/);
  } finally { globalThis.fetch = originalFetch; }
});
