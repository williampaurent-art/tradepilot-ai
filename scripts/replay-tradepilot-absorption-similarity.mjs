#!/usr/bin/env node
/**
 * Reproducible, fixed-rule replay for the experimental absorption-similarity BUY motif.
 * Input: Dukascopy paired Bid/Ask M1 JSON or JSON.GZ archive.
 * No parameter fitting occurs here. Spread is fixed at $0.20 exactly once.
 */
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, x) => {
  if (v.startsWith("--")) a.push([v.slice(2), x[i + 1]]);
  return a;
}, []));
const input = args.input ?? "data/dukascopy/xauusd-m1-2021-12-28-2026-12-28.json.gz";
const output = args.output ?? "tradepilot-absorption-rolling-replay.json";
const spread = 0.20;
const target = 5;
const stop = 5;
const maxHold = 240;
const rows = JSON.parse((input.endsWith(".gz") ? gunzipSync : (x) => x)(await readFile(input)).toString("utf8"));
if (!Array.isArray(rows) || rows.length < 1000) throw new Error("Historical dataset is missing or too small.");

const n = rows.length;
const ts = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
for (let i = 0; i < n; i++) {
  const r = rows[i];
  if (!Number.isFinite(r.ts) || (i && r.ts - rows[i - 1].ts <= 0) ||
      ![r.o, r.h, r.l, r.c].every(Number.isFinite) ||
      r.h < Math.max(r.o, r.c, r.l) || r.l > Math.min(r.o, r.c, r.h)) {
    throw new Error("Invalid Bid OHLC at row " + i);
  }
  ts[i] = r.ts; o[i] = r.o; h[i] = r.h; l[i] = r.l; c[i] = r.c;
}
const atr14 = new Float64Array(n), atr50 = new Float64Array(n), rsi14 = new Float64Array(n);
atr14.fill(NaN); atr50.fill(NaN); rsi14.fill(NaN);
const segmentStart = new Int32Array(n);
let seg = 0;
for (let i = 0; i < n; i++) {
  if (i && ts[i] - ts[i - 1] !== 60) seg = i;
  segmentStart[i] = seg;
}
function wilder(values, start, end, period, out) {
  if (end - start < period) return;
  let sum = 0;
  for (let j = 0; j < period; j++) sum += values[start + j];
  let current = sum / period;
  out[start + period - 1] = current;
  for (let j = start + period; j < end; j++) {
    current = (current * (period - 1) + values[j]) / period;
    out[j] = current;
  }
}
let start = 0;
while (start < n) {
  let end = start + 1;
  while (end < n && ts[end] - ts[end - 1] === 60) end++;
  const tr = new Float64Array(end - start);
  const gains = new Float64Array(end - start);
  const losses = new Float64Array(end - start);
  tr[0] = h[start] - l[start];
  for (let i = start + 1; i < end; i++) {
    const j = i - start;
    tr[j] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    const delta = c[i] - c[i - 1];
    gains[j] = Math.max(0, delta);
    losses[j] = Math.max(0, -delta);
  }
  // ATR seed uses first period true ranges within this contiguous segment.
  wilder(tr, 0, tr.length, 14, atr14.subarray(start, end));
  wilder(tr, 0, tr.length, 50, atr50.subarray(start, end));
  // RSI uses the first 14 close-to-close changes, so its first valid point is local index 14.
  if (end - start > 14) {
    let gain = 0, loss = 0;
    for (let j = 1; j <= 14; j++) { gain += gains[j]; loss += losses[j]; }
    gain /= 14; loss /= 14;
    const value = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
    rsi14[start + 14] = value;
    for (let j = 15; j < end - start; j++) {
      gain = (gain * 13 + gains[j]) / 14;
      loss = (loss * 13 + losses[j]) / 14;
      rsi14[start + j] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
    }
  }
  start = end;
}

// Signals are evaluated only after a completed M1 candle at a UTC M5 boundary.
// The 15-minute return compares the last close with the close 15 bars earlier.
const signalIndices = [];
for (let i = 199; i < n - 1; i++) {
  if (i - segmentStart[i] < 199 || ts[i] % 300 !== 240) continue;
  const closeHour = new Date((ts[i] + 60) * 1000).getUTCHours();
  if (closeHour < 13 || closeHour >= 21) continue;
  const range = h[i] - l[i];
  if (!(range > 0) || !(atr14[i] > 0) || !(atr50[i] > 0) || !Number.isFinite(rsi14[i])) continue;
  const closeLocation = (c[i] - l[i]) / range;
  const ret15Atr = (c[i] - c[i - 15]) / atr14[i];
  if (atr14[i] / atr50[i] > 1.3 && rsi14[i] > 30 && rsi14[i] <= 45 &&
      closeLocation > 0.4 && closeLocation <= 0.6 && ret15Atr > -3) signalIndices.push(i);
}

const trades = [];
let nextFreeIndex = 0;
for (const i of signalIndices) {
  const entryIndex = i + 1;
  if (entryIndex >= n || entryIndex < nextFreeIndex || ts[entryIndex] !== ts[i] + 60) continue;
  const entry = o[entryIndex] + spread;
  const tp = entry + target, sl = entry - stop;
  const limit = Math.min(n, entryIndex + maxHold);
  let result = "TIMEOUT", exit = c[limit - 1], exitIndex = limit - 1, held = 0, gap = false;
  for (let k = entryIndex; k < limit; k++) {
    if (k > entryIndex && ts[k] - ts[k - 1] !== 60) {
      result = "GAP"; exit = c[k - 1]; exitIndex = k - 1; gap = true; break;
    }
    held++;
    if (l[k] <= sl) { result = "SL"; exit = Math.min(sl, o[k]); exitIndex = k; break; }
    if (h[k] >= tp) { result = "TP"; exit = tp; exitIndex = k; break; }
  }
  trades.push({ entryTs: ts[entryIndex], exitTs: ts[exitIndex], result, pnl: exit - entry, heldM1: held, gap });
  nextFreeIndex = exitIndex + 1;
}
function summarize(list) {
  const tp = list.filter(x => x.result === "TP").length;
  const sl = list.filter(x => x.result === "SL").length;
  const timeout = list.filter(x => x.result === "TIMEOUT").length;
  const gap = list.filter(x => x.result === "GAP").length;
  const grossWin = list.reduce((s, x) => s + Math.max(0, x.pnl), 0);
  const grossLoss = list.reduce((s, x) => s + Math.max(0, -x.pnl), 0);
  return {
    trades: list.length, tp, sl, timeout, gap,
    tpFirstPct: tp + sl ? +(100 * tp / (tp + sl)).toFixed(2) : null,
    meanPnl: list.length ? +(list.reduce((s, x) => s + x.pnl, 0) / list.length).toFixed(3) : null,
    profitFactor: grossLoss ? +(grossWin / grossLoss).toFixed(3) : grossWin ? null : 0,
    net: +list.reduce((s, x) => s + x.pnl, 0).toFixed(2)
  };
}
const group = (keyFn) => {
  const map = new Map();
  for (const trade of trades) {
    const key = keyFn(new Date(trade.entryTs * 1000));
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(trade);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([period, list]) => ({ period, ...summarize(list) }));
};
const report = {
  schema: "TRADEPILOT_ABSORPTION_FIXED_RULE_ROLLING_REPLAY_V1",
  source: "Dukascopy XAUUSD M1 Bid OHLC; paired Ask not used because the requested fixed $0.20 spread is applied exactly once",
  bars: n,
  dateRange: { fromInclusive: "2021-12-28", toExclusive: "2026-12-28" },
  rules: { completedM1Only: true, contiguousLookbackM1: 200, signalBoundary: "UTC M5 close", sessionCloseHourUtc: "13:00–20:59", atr14OverAtr50GreaterThan: 1.3, rsi14: "(30,45]", closeLocation: "(0.40,0.60]", return15AtrGreaterThan: -3, entry: "next contiguous M1 Bid open + $0.20", exit: "Bid", takeProfit: 5, stopLoss: 5, maxHoldContiguousM1: maxHold, onePositionAtATime: true, stopWinsSameBar: true, commission: 0, extraSlippage: 0, extraLatency: 0 },
  signalCount: signalIndices.length,
  overall: summarize(trades),
  byYear: group(d => String(d.getUTCFullYear())),
  byQuarter: group(d => d.getUTCFullYear() + "Q" + (Math.floor(d.getUTCMonth() / 3) + 1)),
  trades
};
await writeFile(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ output, signalCount: report.signalCount, overall: report.overall, byYear: report.byYear, byQuarter: report.byQuarter }, null, 2));
