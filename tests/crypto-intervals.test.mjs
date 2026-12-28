import test from "node:test";
import assert from "node:assert/strict";
import { CRYPTO_INTERVALS } from "../src/crypto-intervals.js";

test("Kraken BTC interval map supports every configured timeframe", () => {
  assert.deepEqual(CRYPTO_INTERVALS, {
    M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440
  });
});

test("M30 is a supported 30-minute Kraken interval", () => {
  assert.equal(CRYPTO_INTERVALS.M30, 30);
});
