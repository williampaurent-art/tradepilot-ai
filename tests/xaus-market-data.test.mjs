import test from "node:test";
import assert from "node:assert/strict";
import { fetchXausMarketReference, normalizeChartPoints, resampleBars } from "../src/xaus-market-data.js";

const now = Date.parse("2026-12-17T12:00:00.000Z");

function chartPayload(intervalMs, count, end = now - intervalMs) {
  const points = [];
  const start = end - (count - 1) * intervalMs;
  for (let i = 0; i < count; i++) {
    const price = 4000 + i;
    points.push({
      t: Math.floor((start + i * intervalMs) / 1000),
      o: price, h: price + 2, l: price - 2, c: price + 1, v: 10
    });
  }
  return { points, data_state: { status: "fresh", age_seconds: 10 }, updated_at: new Date(now - 5_000).toISOString() };
}

test("normalizes XAUS chart points and excludes the still-open candle", () => {
  const payload = chartPayload(60_000, 3, now);
  const bars = normalizeChartPoints(payload, 60_000, now);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].open, 4000);
  assert.equal(bars[0].isOpen, false);
});

test("resamples complete M5 candles into M15 and ignores incomplete buckets", () => {
  const bars = Array.from({ length: 6 }, (_, i) => ({
    time: Math.floor((now - 6 * 300_000) / 900_000) * 900_000 + i * 300_000,
    open: 100 + i, high: 105 + i, low: 95 + i, close: 101 + i, isOpen: false
  }));
  const result = resampleBars(bars, 900_000, 300_000);
  assert.equal(result.length, 2);
  assert.equal(result[0].open, 100);
  assert.equal(result[0].close, 103);
  assert.equal(result[0].high, 107);
  assert.equal(result[0].low, 95);
});

test("fetches no-key XAUS spot and chart data while marking quote as non-tradable", async () => {
  const calls = [];
  const fetchImpl = async url => {
    const parsed = new URL(url);
    calls.push(parsed);
    if (parsed.pathname.endsWith("/spot")) {
      return new Response(JSON.stringify({
        spot_usd_oz: 4025.5,
        price_as_of: new Date(now - 10_000).toISOString(),
        updated_at: new Date(now - 5_000).toISOString(),
        data_state: { status: "fresh", age_seconds: 10, as_of: new Date(now - 10_000).toISOString() },
        stale: false
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    const interval = parsed.searchParams.get("interval");
    const duration = interval === "1m" ? 60_000 : interval === "5m" ? 300_000 : interval === "1h" ? 3_600_000 : 86_400_000;
    const count = interval === "1m" ? 100 : interval === "5m" ? 300 : interval === "1h" ? 400 : 100;
    return new Response(JSON.stringify(chartPayload(duration, count)), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await fetchXausMarketReference({ fetchImpl, now: () => now });
  assert.equal(result.quote.mid, 4025.5);
  assert.equal(result.quote.bid, null);
  assert.equal(result.quote.ask, null);
  assert.equal(result.quote.spread, null);
  assert.equal(result.quote.tradable, false);
  assert.equal(result.liveTrading, false);
  assert.equal(calls.length, 5);
  assert.ok(result.timeframes.M5.ok, "M5 candles unavailable: " + result.timeframes.M5.count + " " + result.timeframes.M5.error);
  assert.ok(result.timeframes.M15.count >= 30, "M15 count=" + result.timeframes.M15.count + " M5 count=" + result.timeframes.M5.count);
  assert.ok(result.availableTimeframes.includes("M15"));
  assert.ok(result.availableTimeframes.includes("H4"));
});

test("rejects stale spot quotes without fabricating a price", async () => {
  const fetchImpl = async url => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/spot")) {
      return new Response(JSON.stringify({
        spot_usd_oz: 4025.5,
        updated_at: new Date(now - 400_000).toISOString(),
        data_state: { status: "stale", age_seconds: 400, as_of: new Date(now - 400_000).toISOString() },
        stale: true
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify(chartPayload(60_000, 100)), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await fetchXausMarketReference({ fetchImpl, now: () => now });
  assert.equal(result.quote, null);
  assert.match(result.quoteError, /trop ancienne/);
});

test("handles chart provider errors independently", async () => {
  const fetchImpl = async url => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/spot")) {
      return new Response(JSON.stringify({
        spot_usd_oz: 4025.5,
        updated_at: new Date(now - 5_000).toISOString(),
        data_state: { status: "fresh", age_seconds: 5, as_of: new Date(now - 5_000).toISOString() },
        stale: false
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (parsed.searchParams.get("interval") === "1h") return new Response("down", { status: 503 });
    return new Response(JSON.stringify(chartPayload(60_000, 100)), { status: 200, headers: { "content-type": "application/json" } });
  };
  const result = await fetchXausMarketReference({ fetchImpl, now: () => now });
  assert.equal(result.timeframes.H1.ok, false);
  assert.match(result.timeframes.H1.error, /HTTP 503/);
});
