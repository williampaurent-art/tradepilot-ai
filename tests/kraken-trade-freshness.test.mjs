import test from "node:test";
import assert from "node:assert/strict";
import { getKrakenTradeFreshness } from "../src/kraken-trade-freshness.js";

test("uses the newest Kraken trade timestamp, not the response time", () => {
  const now = 1_800_000_000_000;
  const payload = { result: { XXBTZUSD: [
    ["90000.0", "0.01", (now - 12_000) / 1000, "b", "m", ""],
    ["90001.0", "0.02", (now - 3_000) / 1000, "s", "l", ""]
  ], last: "cursor" } };
  const freshness = getKrakenTradeFreshness(payload, now);
  assert.equal(freshness.lastTradeAgeSeconds, 3);
  assert.equal(Date.parse(freshness.lastTradeTimestamp), now - 3_000);
});

test("returns null when Kraken supplies no valid trade timestamp", () => {
  assert.equal(getKrakenTradeFreshness({ result: { XXBTZUSD: [], last: "cursor" } }, 1_800_000_000_000), null);
  assert.equal(getKrakenTradeFreshness({ result: {} }, 1_800_000_000_000), null);
});

test("rejects a future trade timestamp", () => {
  const now = 1_800_000_000_000;
  const payload = { result: { XXBTZUSD: [["1", "1", (now + 1000) / 1000, "b", "m", ""]] } };
  assert.equal(getKrakenTradeFreshness(payload, now), null);
});

test("rejects a stale trade timestamp beyond the freshness window", () => {
  const now = 1_800_000_000_000;
  const payload = { result: { XXBTZUSD: [
    ["90000.0", "0.01", (now - 61_000) / 1000, "b", "m", ""]
  ], last: "cursor" } };
  assert.equal(getKrakenTradeFreshness(payload, now, 60), null);
});

test("accepts a trade at the exact freshness boundary", () => {
  const now = 1_800_000_000_000;
  const payload = { result: { XXBTZUSD: [
    ["90000.0", "0.01", (now - 60_000) / 1000, "b", "m", ""]
  ], last: "cursor" } };
  assert.equal(getKrakenTradeFreshness(payload, now, 60).lastTradeAgeSeconds, 60);
});
