import test from "node:test";
import assert from "node:assert/strict";
import { buildPredatorMultiSetupSignal } from "../src/tradepilot-predator-challenger.js";
import { runPredatorHistoricalBacktest } from "../scripts/predator-historical-backtest.mjs";

function candles(count = 620) {
  const result = [];
  let mid = 2000;
  for (let i = 0; i < count; i += 1) {
    const ts = 1_700_000_040 + i * 60;
    const close = mid + (i % 2 ? 0.02 : -0.02);
    result.push({ ts, o: mid, h: Math.max(mid, close) + 0.1, l: Math.min(mid, close) - 0.1, c: close });
    mid = close;
  }
  return result;
}

test("challenger waits on a flat/no-edge market instead of fabricating entries", () => {
  const signal = buildPredatorMultiSetupSignal(candles());
  assert.equal(signal.action, "WAIT");
  assert.equal(signal.status, "SHADOW_ONLY");
  assert.equal(signal.strategyVersion, "predator-multi-setup-challenger-v1");
  assert.deepEqual(signal.matchedPatterns, []);
});

test("challenger rejects discontinuous M1 data", () => {
  const bars = candles();
  bars[400].ts += 60;
  const signal = buildPredatorMultiSetupSignal(bars);
  assert.equal(signal.action, "WAIT");
  assert.equal(signal.reason, "quote_gap_in_feature_window");
});

test("historical runner can screen challenger independently from legacy absorption", () => {
  const rows = candles().map(bar => ({
    ...bar,
    ao: bar.o + 0.22, ah: bar.h + 0.22, al: bar.l + 0.22, ac: bar.c + 0.22
  }));
  const report = runPredatorHistoricalBacktest(rows, { strategy: "challenger" });
  assert.equal(report.parameters.strategy, "challenger");
  assert.equal(report.all.trades, 0);
  assert.equal(report.liveTrading, false);
});

test("historical runner rejects unknown strategy names", () => {
  const rows = candles().map(bar => ({
    ...bar,
    ao: bar.o + 0.22, ah: bar.h + 0.22, al: bar.l + 0.22, ac: bar.c + 0.22
  }));
  assert.throws(() => runPredatorHistoricalBacktest(rows, { strategy: "magic" }), /Invalid Predator/);
});

test("historical report exposes daily opportunity frequency and setup diagnostics", () => {
  const rows = candles().map(bar => ({
    ...bar,
    ao: bar.o + 0.22, ah: bar.h + 0.22, al: bar.l + 0.22, ac: bar.c + 0.22
  }));
  const report = runPredatorHistoricalBacktest(rows, { strategy: "challenger" });
  assert.equal(report.dailyFrequency.activeUtcDays > 0, true);
  assert.equal(report.dailyFrequency.averageTradesPerActiveDay, 0);
  assert.deepEqual(report.bySetup, {});
  assert.equal(report.tradeLog.length, report.all.trades);
});

test("live challenger accepts 200 M1 bars with independently fetched closed M5 and M15 context", () => {
  const m1 = candles(200);
  const m1End = m1.at(-1).ts + 60;
  const makeHigher = (count, seconds, lastOpen) => {
    const rows = [];
    let price = 2000;
    for (let i = 0; i < count; i += 1) {
      const close = price + (i % 2 ? 0.02 : -0.02);
      rows.push({
        ts: lastOpen - (count - 1 - i) * seconds,
        o: price, h: Math.max(price, close) + 0.1,
        l: Math.min(price, close) - 0.1, c: close
      });
      price = close;
    }
    return rows;
  };
  const m5LastOpen = Math.floor(m1End / 300) * 300 - 300;
  const m15LastOpen = Math.floor(m1End / 900) * 900 - 900;
  const signal = buildPredatorMultiSetupSignal(m1, {
    m5Bars: makeHigher(30, 300, m5LastOpen),
    m15Bars: makeHigher(25, 900, m15LastOpen)
  });
  assert.equal(signal.status, "SHADOW_ONLY");
  assert.notEqual(signal.reason, "at_least_200_m1_bars_required");
  assert.notEqual(signal.reason, "higher_timeframe_warmup_incomplete");
  assert.equal(signal.action, "WAIT");
});
