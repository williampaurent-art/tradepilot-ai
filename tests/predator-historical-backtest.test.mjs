import test from "node:test";
import assert from "node:assert/strict";
import { runPredatorHistoricalBacktest } from "../scripts/predator-historical-backtest.mjs";

function rows(count = 620) {
  const result = [];
  let mid = 2000;
  for (let i = 0; i < count; i++) {
    const ts = 1_700_000_040 + i * 60;
    const o = mid, c = mid + (i % 2 ? 0.02 : -0.02);
    const h = Math.max(o,c) + 0.1, l = Math.min(o,c) - 0.1;
    result.push({ ts, o, h, l, c, ao:o+0.22, ah:h+0.22, al:l+0.22, ac:c+0.22 });
    mid = c;
  }
  return result;
}

test("runs a deterministic no-signal historical dataset without inventing trades", () => {
  const report = runPredatorHistoricalBacktest(rows());
  assert.equal(report.schema, "TRADEPILOT_PREDATOR_HISTORICAL_BACKTEST_V1");
  assert.equal(report.data.bars, 620);
  assert.equal(report.all.trades, 0);
  assert.equal(report.outOfSample.trades, 0);
  assert.equal(report.parameters.referenceSpread, 0.22);
  assert.equal(report.liveTrading, false);
});

test("rejects malformed or unordered historical Bid/Ask candles", () => {
  const bad = rows();
  bad[100].ao = bad[100].o - 0.1;
  assert.throws(() => runPredatorHistoricalBacktest(bad), /Invalid historical/);
});

test("rejects invalid TP/SL and split parameters", () => {
  assert.throws(() => runPredatorHistoricalBacktest(rows(), { tp: 0 }), /Invalid Predator/);
  assert.throws(() => runPredatorHistoricalBacktest(rows(), { trainFraction: 1 }), /Invalid Predator/);
});
