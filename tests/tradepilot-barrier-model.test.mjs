import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBarrierFeatures, scoreBarrierModel } from '../src/tradepilot-barrier-model.js';

function bars(count = 80, start = 0) {
  return Array.from({ length: count }, (_, i) => {
    const close = 2300 + i * 0.12 + Math.sin(i / 3) * 0.2;
    return { ts: start + i * 60, o: close - 0.04, h: close + 0.12, l: close - 0.13, c: close };
  });
}

test('builds finite causal features from completed contiguous M1 bars', () => {
  const features = buildBarrierFeatures({ m1: bars(), spread: 0.25 });
  assert.equal(Number.isFinite(features.m1_ema9_gap_atr), true);
  assert.equal(Number.isFinite(features.return_30_atr), true);
  assert.equal(features.spread_over_atr > 0, true);
  assert.equal(features.m5_trend, null);
  assert.equal(features.m15_trend, null);
});

test('rejects quote gaps rather than silently bridging sessions', () => {
  const rows = bars();
  rows[40].ts += 60;
  assert.throws(() => buildBarrierFeatures({ m1: rows }), /contiguous/);
});

test('only accepts fully closed M5 and M15 context', () => {
  const m1 = bars();
  const last = m1.at(-1);
  const m5 = [{ ts: last.ts - 240, close: last.c, emaFast: 2, emaSlow: 1 }];
  const m15 = [{ ts: last.ts - 840, close: last.c, emaFast: 1, emaSlow: 2 }];
  const features = buildBarrierFeatures({ m1, m5, m15 });
  assert.equal(features.m5_trend, 1);
  assert.equal(features.m15_trend, -1);
  const incomplete = buildBarrierFeatures({
    m1,
    m5: [{ ts: last.ts - 180, close: last.c, emaFast: 2, emaSlow: 1 }],
  });
  assert.equal(incomplete.m5_trend, null);
});

test('inference requires an explicit trained model and calibration', () => {
  assert.throws(() => scoreBarrierModel({}, null), /trained model/);
  const features = { x: 0.5 };
  const result = scoreBarrierModel(features, {
    version: 'test',
    features: ['x'],
    buy: { intercept: 0, coefficients: { x: 1 } },
    sell: { intercept: 0, coefficients: { x: -1 } },
    calibration: { buy: 1, sell: 1 },
  });
  assert.equal(result.action, 'WAIT');
  assert.equal(result.buy > result.sell, true);
});
