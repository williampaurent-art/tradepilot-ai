import test from "node:test";
import assert from "node:assert/strict";
import { buildIndicatorChallenger } from "../src/indicator-challenger-engine.js";

function flatCandles(count = 22) {
  return Array.from({ length: count }, (_, i) => ({
    time: i * 60_000, open: 100, high: 101, low: 99, close: 100, isOpen: false
  }));
}
function frame(timeframe, candles) {
  return {
    timeframe, ok: true,
    analysis: { dataQuality: { ok: true }, candles, indicators: { atr14: 1 } }
  };
}

test("closed-bar liquidity sweeps form a research candidate only with multi-timeframe agreement", () => {
  const results = ["M1", "M5", "M15"].map(timeframe => {
    const candles = flatCandles();
    candles[21] = { time: 21 * 60_000, open: 99.5, high: 100.5, low: 97.5, close: 99.5, isOpen: false };
    return frame(timeframe, candles);
  });
  const result = buildIndicatorChallenger({ results, instrument: "XAUUSD" });
  assert.equal(result.status, "CANDIDATE", JSON.stringify(result));
  assert.equal(result.direction, "BUY");
  assert.equal(result.productionEligible, false);
  assert.equal(result.researchOnly, true);
});

test("an explicitly open last candle is never used as a confirmed signal", () => {
  const results = ["M1", "M5", "M15"].map(timeframe => {
    const candles = flatCandles();
    candles[21] = { time: 21 * 60_000, open: 99.5, high: 100.5, low: 97.5, close: 99.5, isOpen: true };
    return frame(timeframe, candles);
  });
  const result = buildIndicatorChallenger({ results });
  assert.equal(result.status, "INSUFFICIENT_DATA");
  assert.equal(result.direction, "NEUTRAL");
});

test("a first bullish FVG retest is recorded as evidence", () => {
  const results = ["M1", "M5", "M15"].map(timeframe => {
    const candles = flatCandles();
    candles[18] = { time: 18 * 60_000, open: 100.5, high: 101, low: 100, close: 100.8, isOpen: false };
    candles[20] = { time: 20 * 60_000, open: 102.2, high: 103, low: 102, close: 102.8, isOpen: false };
    candles[21] = { time: 21 * 60_000, open: 102.1, high: 103, low: 101.5, close: 102.6, isOpen: false };
    return frame(timeframe, candles);
  });
  const result = buildIndicatorChallenger({ results });
  assert.ok(result.votes.every(vote => vote.evidence.some(item => item.type === "BULLISH_FVG_FIRST_RETEST")));
});

test("opposing evidence does not produce a candidate", () => {
  const results = ["M1", "M5", "M15"].map((timeframe, index) => {
    const candles = flatCandles();
    candles[21] = index === 0
      ? { time: 21 * 60_000, open: 99.5, high: 100.5, low: 97.5, close: 99.5, isOpen: false }
      : index === 1
        ? { time: 21 * 60_000, open: 100.5, high: 102.5, low: 100, close: 100.5, isOpen: false }
        : { time: 21 * 60_000, open: 100, high: 101, low: 99, close: 100, isOpen: false };
    return frame(timeframe, candles);
  });
  const result = buildIndicatorChallenger({ results });
  assert.notEqual(result.status, "CANDIDATE", JSON.stringify(result));
  assert.equal(result.direction, "NEUTRAL");
});
