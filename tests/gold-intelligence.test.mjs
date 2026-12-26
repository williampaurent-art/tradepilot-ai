import test from "node:test";
import assert from "node:assert/strict";
import { getFallbackGoldCalendar, getGoldNewsIntelligence, parseBlsSchedule, parseBeaSchedule, parseFomcSchedule } from "../src/gold-intelligence.js";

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

test("gold news intelligence aggregates keyless Kitco RSS when other feeds are unavailable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("kitco.com")) {
      return new Response('<?xml version="1.0"?><rss><channel><item><title>Gold prices rise as Treasury yields fall</title><link>https://www.kitco.com/news/gold-yields</link><pubDate>Thu, 17 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>', { status: 200 });
    }
    return new Response("temporarily unavailable", { status: 503 });
  };
  try {
    const result = await getGoldNewsIntelligence({ TP_STATE: fakeKV() }, { forceRefresh: true });
    assert.equal(result.ok, true);
    assert.ok(result.sources.some(source => source.name === "Kitco RSS" && source.status === "OK"));
    assert.ok(result.articles.some(article => article.url === "https://www.kitco.com/news/gold-yields"));
    assert.ok(result.sources.some(source => source.name === "X API v2" && source.status === "NOT_CONFIGURED"));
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
    assert.equal(calls, 3);
  } finally { globalThis.fetch = originalFetch; }
});

test("official calendar remains available when KV writes are quota-limited", async () => {
  const originalFetch = globalThis.fetch;
  const future = utcIcsDate(new Date(Date.now() + 45 * 60_000));
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "SUMMARY:Consumer Price Index", "DTSTART:" + future, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  globalThis.fetch = async () => new Response(ics, { status: 200, headers: { "content-type": "text/calendar" } });
  const env = { TP_STATE: { get: async () => null, put: async () => { throw new Error("KV put() limit exceeded for the day."); } } };
  try {
    const result = await getFallbackGoldCalendar(env, { forceRefresh: true });
    assert.equal(result.status, "PARTIAL_OK");
    assert.match(result.cacheWriteWarning, /KV put/);
  } finally { globalThis.fetch = originalFetch; }
});


test("BLS official monthly schedule parser covers CPI and Employment Situation", () => {
  const html = '<table><tr><td>Friday, December 18, 2026</td><td>08:30 AM</td><td><strong>Employment Situation</strong> for November 2026</td></tr><tr><td>Friday, December 25, 2026</td><td></td><td>Christmas Day</td></tr></table>';
  const now = Date.UTC(2026, 11, 1);
  const events = parseBlsSchedule(html, 2026, now);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, "Employment Situation for November 2026");
  assert.equal(events[0].releaseAt, "2026-12-18T13:30:00.000Z");
  assert.equal(events[0].impact, "HIGH");
  assert.equal(events[0].timeConfidence, "OFFICIAL_PUBLISHED_TIME");
});

test("BEA official schedule parser converts published Eastern release times to UTC", () => {
  const html = '<table><tr><td>December 18</td><td>8:30 AM</td><td>News</td><td>Personal Income and Outlays, November 2026</td></tr></table>';
  const now = Date.UTC(2026, 11, 1);
  const events = parseBeaSchedule(html, 2026, now);
  assert.equal(events.length, 1);
  assert.equal(events[0].country, "US");
  assert.equal(events[0].impact, "HIGH");
  assert.equal(events[0].timeConfidence, "OFFICIAL_PUBLISHED_TIME");
  assert.equal(events[0].releaseAt, "2026-12-18T13:30:00.000Z");
});

test("Fed FOMC parser marks the conventional 14:00 ET decision time as estimated", () => {
  const html = '<h3>2027 FOMC Meetings</h3><p>January</p><p>26-27</p><p>March</p><p>16-17*</p><p>Note: A two-day meeting is scheduled for January 25-26, 2028.</p>';
  const events = parseFomcSchedule(html, 2027, Date.UTC(2026, 11, 17));
  assert.equal(events.length, 2);
  assert.equal(events[0].name, "FOMC rate decision — heure indicative 14:00 ET");
  assert.equal(events[0].releaseAt, "2027-01-27T19:00:00.000Z");
  assert.equal(events[0].timeConfidence, "ESTIMATED_STANDARD_RELEASE");
  assert.equal(events[0].status, "TENTATIVE");
});


test("gold news intelligence aggregates keyless Google News RSS with GDELT", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.includes("news.google.com")) {
      return new Response('<?xml version="1.0"?><rss><channel><item><title>Gold prices rise as US Treasury yields fall</title><link>https://example.com/gold-yields</link><pubDate>Thu, 17 Dec 2026 12:00:00 GMT</pubDate><source>Reuters</source></item></channel></rss>', { status: 200 });
    }
    return new Response(JSON.stringify({ articles: [
      { title: "Federal Reserve interest rate decision", url: "https://example.com/fed-rates", domain: "example.com", seendate: "20261217T120000Z" }
    ] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await getGoldNewsIntelligence({ TP_STATE: fakeKV() }, { forceRefresh: true });
    assert.equal(result.ok, true);
    assert.ok(result.sources.some(source => source.name === "Google News RSS" && source.status === "OK"));
    assert.ok(result.articles.some(article => article.url === "https://example.com/gold-yields" && article.source === "Reuters"));
  } finally { globalThis.fetch = originalFetch; }
});


test("empty news feeds report missing evidence without falsely marking configured Workers AI unavailable", async () => {
  const originalFetch = globalThis.fetch;
  let aiCalls = 0;
  globalThis.fetch = async () => new Response("upstream unavailable", { status: 503 });
  const env = {
    TP_STATE: fakeKV(),
    AI: { run: async () => { aiCalls++; return { response: "should not run without evidence" }; } }
  };
  try {
    const result = await getGoldNewsIntelligence(env, { forceRefresh: true });
    assert.equal(result.ok, false);
    assert.equal(result.status, "UNAVAILABLE");
    assert.equal(result.articleCount, 0);
    assert.equal(result.aiSynthesis.status, "NO_EVIDENCE");
    assert.match(result.aiSynthesis.reason, /aucune actualité exploitable/i);
    assert.equal(aiCalls, 0);
  } finally { globalThis.fetch = originalFetch; }
});
