import test from "node:test";
import assert from "node:assert/strict";
import {
  validateMt5Quote, validateMt5Candles, storeMt5BridgePayload,
  readMt5Quote, readMt5Candles, mt5BridgeStatus
} from "../src/mt5-bridge.js";

const now = 1_800_000_000_000;
const frames = { M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400 };
function makePayload() {
  const candles = {};
  for (const [tf, seconds] of Object.entries(frames)) {
    const start = Math.floor((now / 1000 - 300 * seconds) / seconds) * seconds;
    candles[tf] = Array.from({ length: 250 }, (_, i) => {
      const close = 3500 + i * 0.01;
      return { time: start + i * seconds, open: close - 0.1, high: close + 0.2, low: close - 0.2, close };
    });
  }
  return { symbol: "XAUUSD-STD", bid: 3587.09, ask: 3587.31, timestamp: now - 1000, sourceTimestamp: now + 7_199_000, sourceOffsetMs: 7_200_000, candles };
}
function mockDb() {
  const map = new Map();
  return {
    map,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              map.set(args[0], { payload_json: args[1], updated_at_ms: args[2] });
              return { success: true };
            },
            async first() {
              return map.get(args[0]) || null;
            }
          };
        }
      };
    }
  };
}

test("MT5 quote validates and derives spread from Bid/Ask", () => {
  const quote = validateMt5Quote(makePayload(), now);
  assert.ok(Math.abs(quote.spread - 0.22) < 1e-8);
  assert.equal(quote.source, "MT5");
  assert.equal(quote.sourceOffsetMs, 7_200_000);
  assert.throws(() => validateMt5Quote({ ...makePayload(), timestamp: now - 20_000 }, now), /15 s maximum/);
  assert.throws(() => validateMt5Quote({ ...makePayload(), sourceOffsetMs: 0 }, now), /incohérent/);
  assert.throws(() => validateMt5Quote({ ...makePayload(), ask: 1 }, now), /Bid\/Ask/);
});

test("MT5 candle batches validate and preserve real session gaps", () => {
  const payload = makePayload();
  for (let i = 100; i < payload.candles.M1.length; i++) payload.candles.M1[i].time += 120;
  const candles = validateMt5Candles(payload, now);
  assert.equal(candles.M1.length, 250);
  assert.ok(candles.M1[100].time > candles.M1[99].time);
  assert.throws(() => validateMt5Candles({ ...payload, candles: { ...payload.candles, M5: [] } }, now), /Nombre de bougies/);
});

test("MT5 bridge stores and reads quote plus candle data in D1", async () => {
  const env = { DB: mockDb() };
  const result = await storeMt5BridgePayload(env, makePayload(), now);
  assert.deepEqual(result.timeframes.sort(), ["D1", "H1", "H4", "M1", "M15", "M5"]);
  const quote = await readMt5Quote(env, now);
  assert.ok(Math.abs(quote.spread - 0.22) < 1e-8);
  assert.equal(quote.source, "MT5");
  const bars = await readMt5Candles(env, "M1", 200, now);
  assert.equal(bars.length, 200);
  assert.equal(bars.sourceIntegrity.source, "MT5");
  const status = await mt5BridgeStatus(env, now);
  assert.equal(status.connected, true);
});

test("quote-only heartbeat refreshes tick without erasing D1 candle snapshots", async () => {
  const env = { DB: mockDb() };
  const first = makePayload();
  await storeMt5BridgePayload(env, first, now);
  const oldCandles = env.DB.map.get("candle:M1").payload_json;
  const { candles: ignoredCandles, ...heartbeat } = first;
  await storeMt5BridgePayload(env, { ...heartbeat, timestamp: now + 1000, sourceTimestamp: now + 7_201_000 }, now + 1000);
  assert.equal(env.DB.map.get("candle:M1").payload_json, oldCandles);
  assert.equal((await readMt5Quote(env, now + 1000)).quoteAgeSeconds, 0);
});

test("stale bridge data fails closed", async () => {
  const env = { DB: mockDb() };
  await storeMt5BridgePayload(env, makePayload(), now);
  await assert.rejects(() => readMt5Quote(env, now + 16_000), /périmée/);
  await assert.rejects(() => readMt5Candles(env, "M1", 200, now + 31_000), /interrompu/);
});
