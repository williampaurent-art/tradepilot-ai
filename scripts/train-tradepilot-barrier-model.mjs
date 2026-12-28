#!/usr/bin/env node
/**
 * Offline research trainer for TradePilot Barrier Model.
 *
 * Input: Dukascopy-style JSON or JSON.GZ array with
 * {ts,o,h,l,c,ao,ah,al,ac}. ts is Unix seconds, bars are M1.
 * This is intentionally a first, transparent baseline (L2-regularized logistic
 * regression), not a claim of profitability. No network, broker or order access.
 *
 * Usage:
 *   node scripts/train-tradepilot-barrier-model.mjs <bars.json[.gz]> [report.json]
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildBarrierFeatures } from '../src/tradepilot-barrier-model.js';

const input = process.argv[2];
const output = process.argv[3] ?? 'research/tradepilot-barrier-model-training.json';
if (!input) throw new Error('Usage: node scripts/train-tradepilot-barrier-model.mjs <bars.json[.gz]> [report.json]');

const bytes = fs.readFileSync(input);
const raw = input.endsWith('.gz') ? zlib.gunzipSync(bytes).toString('utf8') : bytes.toString('utf8');
const parsed = JSON.parse(raw);
const bars = Array.isArray(parsed) ? parsed : parsed.bars;
if (!Array.isArray(bars)) throw new TypeError('Input must be a JSON array or { bars: [] }');

const FEATURE_NAMES = [
  'm1_ema9_gap_atr','m1_ema21_gap_atr','m1_ema50_gap_atr','ema9_21_gap_atr',
  'ema21_50_gap_atr','atr14_over_atr50','candle_body_atr','candle_range_atr',
  'close_location','upper_wick_ratio','lower_wick_ratio','return_5_atr',
  'return_15_atr','return_30_atr','realized_volatility_30',
  'distance_to_high20_atr','distance_to_low20_atr','previous_bar_return_atr',
];
const HORIZON = 240;
const BARRIER = 5;
const STEP = 5;
const rows = [];
let gapCount = 0;
let lastSignalTs = null;

function labelSide(i, side) {
  const entryBar = bars[i + 1];
  if (!entryBar || entryBar.ts - bars[i].ts !== 60) return null;
  const entry = side === 'BUY' ? entryBar.ao : entryBar.o;
  if (!Number.isFinite(entry)) return null;
  const tp = entry + (side === 'BUY' ? BARRIER : -BARRIER);
  const sl = entry + (side === 'BUY' ? -BARRIER : BARRIER);
  let prevTs = entryBar.ts;
  const end = Math.min(bars.length - 1, i + 1 + HORIZON);
  for (let j = i + 1; j <= end; j += 1) {
    const b = bars[j];
    if (j > i + 1 && b.ts - prevTs !== 60) return { y: 0, outcome: 'GAP', exitIndex: j - 1 };
    prevTs = b.ts;
    // BUY exits are executable at Bid; SELL exits are executable at Ask.
    const hi = side === 'BUY' ? b.h : b.ah;
    const lo = side === 'BUY' ? b.l : b.al;
    if (![hi,lo].every(Number.isFinite)) return null;
    const hitTp = side === 'BUY' ? hi >= tp : lo <= tp;
    const hitSl = side === 'BUY' ? lo <= sl : hi >= sl;
    if (hitSl) return { y: 0, outcome: 'SL', exitIndex: j }; // conservative collision rule
    if (hitTp) return { y: 1, outcome: 'TP', exitIndex: j };
  }
  return { y: 0, outcome: 'TIMEOUT', exitIndex: end };
}

for (let i = 80; i < bars.length - 1; i += STEP) {
  if (bars[i].ts - bars[i - 1].ts !== 60) { gapCount += 1; continue; }
  const suffix = bars.slice(i - 79, i + 1);
  if (suffix.some((b, k) => k && b.ts - suffix[k - 1].ts !== 60)) { gapCount += 1; continue; }
  let features;
  try { features = buildBarrierFeatures({ m1: suffix }); } catch { continue; }
  const x = FEATURE_NAMES.map((name) => features[name]);
  if (!x.every(Number.isFinite)) continue;
  for (const side of ['BUY','SELL']) {
    const label = labelSide(i, side);
    if (!label) continue;
    rows.push({ ts: bars[i].ts, side, x, y: label.y, outcome: label.outcome, exitTs: bars[label.exitIndex].ts });
  }
}

if (rows.length < 500) throw new Error(`Insufficient labelled events: ${rows.length}; need at least 500`);
rows.sort((a,b) => a.ts - b.ts);
const trainEnd = rows[Math.floor(rows.length * 0.6)].ts;
const valEnd = rows[Math.floor(rows.length * 0.8)].ts;
// Purge events whose outcome crosses either split boundary.
const train = rows.filter(r => r.ts < trainEnd && r.exitTs < trainEnd);
const validation = rows.filter(r => r.ts >= trainEnd && r.ts < valEnd && r.exitTs < valEnd);
const test = rows.filter(r => r.ts >= valEnd);
if (train.length < 200 || validation.length < 100 || test.length < 100) {
  throw new Error('Insufficient samples after chronological split and outcome-window purge');
}

function fit(side) {
  const tr = train.filter(r => r.side === side);
  const va = validation.filter(r => r.side === side);
  const te = test.filter(r => r.side === side);
  const means = FEATURE_NAMES.map((_,j) => tr.reduce((s,r)=>s+r.x[j],0)/tr.length);
  const scales = FEATURE_NAMES.map((_,j) => {
    const v = tr.reduce((s,r)=>s+(r.x[j]-means[j])**2,0)/tr.length;
    return Math.sqrt(v) || 1;
  });
  const transform = r => r.x.map((v,j)=>(v-means[j])/scales[j]);
  const weights = Array(FEATURE_NAMES.length).fill(0);
  let bias = 0;
  const sigmoid = z => 1/(1+Math.exp(-Math.max(-30,Math.min(30,z))));
  const lambda = 0.02, lr = 0.08, epochs = 500;
  for (let epoch=0; epoch<epochs; epoch++) {
    const grad = Array(weights.length).fill(0);
    let gb = 0;
    for (const r of tr) {
      const x = transform(r);
      const p = sigmoid(bias + x.reduce((s,v,j)=>s+v*weights[j],0));
      const e = p-r.y; gb += e;
      for(let j=0;j<weights.length;j++) grad[j] += e*x[j];
    }
    const n = tr.length;
    bias -= lr*gb/n;
    for(let j=0;j<weights.length;j++) weights[j] -= lr*(grad[j]/n + lambda*weights[j]);
  }
  const evaluate = sample => {
    if (!sample.length) return { n:0, tpRate:null, brier:null, logLoss:null };
    let correct = 0, brier = 0, logLoss = 0, positives = 0;
    for(const r of sample) {
      const x=transform(r), p=sigmoid(bias+x.reduce((s,v,j)=>s+v*weights[j],0));
      positives += r.y;
      brier += (p-r.y)**2;
      logLoss -= r.y*Math.log(Math.max(p,1e-12))+(1-r.y)*Math.log(Math.max(1-p,1e-12));
      if ((p>=0.5) === Boolean(r.y)) correct++;
    }
    return { n:sample.length, tpRate:positives/sample.length, accuracy:correct/sample.length,
      brier:brier/sample.length, logLoss:logLoss/sample.length };
  };
  return {
    side, featureNames:FEATURE_NAMES, means, scales, intercept:bias,
    coefficients:Object.fromEntries(FEATURE_NAMES.map((n,j)=>[n,weights[j]])),
    train:evaluate(tr), validation:evaluate(va), test:evaluate(te),
  };
}
const models = ['BUY','SELL'].map(fit);
const report = {
  schemaVersion:1, model:'L2 logistic regression baseline',
  createdAt:new Date().toISOString(), inputFile:input,
  objective:'TP +5 before SL -5 using executable Bid/Ask; timeout/gap labelled 0',
  assumptions:{ horizonMinutes:HORIZON, samplingEveryMinutes:STEP, barrierPriceUnits:BARRIER,
    sameBarCollision:'SL first', spread:'embedded in Bid/Ask OHLC', extraCommissionSlippageLatency:'not included',
    gapHandling:'terminate at prior bar; do not bridge gaps', splits:'chronological 60/20/20 with exit-window purge',
    calibration:'not performed; raw logistic scores are not approved probabilities' },
  counts:{bars:bars.length,events:rows.length,skippedGapSignals:gapCount,
    train:train.length,validation:validation.length,test:test.length},
  models,
  decision:'RESEARCH_ONLY: no promotion without walk-forward stability, cost stress, calibration, broker-feed verification and untouched test review',
};
fs.mkdirSync('research',{recursive:true});
fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({output,counts:report.counts,models:models.map(m=>({side:m.side,train:m.train,validation:m.validation,test:m.test}))},null,2));
