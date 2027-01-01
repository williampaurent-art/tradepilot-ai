#!/usr/bin/env node
/**
 * Historical XAUUSD M1 backtest for the frozen Predator absorption candidate.
 * Uses aligned historical Bid/Ask OHLC; no synthetic signals or live execution.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { buildAbsorptionSimilaritySignal } from "../src/tradepilot-absorption-similarity.js";
import { buildPredatorMultiSetupSignal } from "../src/tradepilot-predator-challenger.js";
import { validateDukascopyEvRows } from "../src/dukascopy-history.js";

const DEFAULTS = Object.freeze({ tp: 5, sl: 5, maxHoldBars: 240, referenceSpread: 0.22, trainFraction: 0.7, strategy: "absorption" });

export function runPredatorHistoricalBacktest(rows, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  validateDukascopyEvRows(rows);
  if (!(cfg.tp > 0 && cfg.sl > 0) || !Number.isInteger(cfg.maxHoldBars) || cfg.maxHoldBars < 1 ||
      !(cfg.trainFraction > 0.5 && cfg.trainFraction < 1) || !["absorption", "challenger"].includes(cfg.strategy)) throw new Error("Invalid Predator backtest parameters.");
  const trades = [];
  let activeUntil = -1;
  let gapWindows = 0;
  const minimumBars = cfg.strategy === "challenger" ? 360 : 200;
  for (let i = minimumBars - 1; i < rows.length - 1; i++) {
    if (i <= activeUntil || (cfg.strategy === "absorption" && rows[i].ts % 300 !== 240)) continue;
    const window = rows.slice(i - minimumBars + 1, i + 1);
    // Do not allow the classifier to bridge missing minutes.
    if (window.some((bar, k) => k > 0 && bar.ts !== window[k - 1].ts + 60)) { gapWindows++; continue; }
    const bidBars = window.map(r => ({ ts:r.ts, o:r.o, h:r.h, l:r.l, c:r.c }));
    const signal = cfg.strategy === "challenger"
      ? buildPredatorMultiSetupSignal(bidBars)
      : buildAbsorptionSimilaritySignal(bidBars);
    if (!["BUY", "SELL"].includes(signal.action) || signal.status !== "SHADOW_ONLY") continue;
    const direction = signal.action;
    const entryIndex = i + 1;
    const entryBar = rows[entryIndex];
    if (entryBar.ts !== rows[i].ts + 60) { gapWindows++; continue; }
    const entry = direction === "BUY" ? entryBar.ao : entryBar.o;
    const tp = entry + (direction === "BUY" ? cfg.tp : -cfg.tp);
    const sl = entry + (direction === "BUY" ? -cfg.sl : cfg.sl);
    const lastIndex = Math.min(rows.length - 1, entryIndex + cfg.maxHoldBars - 1);
    let outcome = "TIMEOUT", exitIndex = lastIndex;
    let exit = direction === "BUY" ? rows[lastIndex].c : rows[lastIndex].ac;
    let previousTs = null;
    for (let j = entryIndex; j <= lastIndex; j++) {
      const bar = rows[j];
      if (previousTs !== null && bar.ts !== previousTs + 60) {
        outcome = "GAP";
        exitIndex = j - 1;
        exit = direction === "BUY" ? rows[exitIndex].c : rows[exitIndex].ac;
        break;
      }
      const hitTp = direction === "BUY" ? bar.h >= tp : bar.al <= tp;
      const hitSl = direction === "BUY" ? bar.l <= sl : bar.ah >= sl;
      if (hitSl || hitTp) {
        // Conservative OHLC rule: if both levels are touched, count SL first.
        if (hitSl) { outcome = "SL"; exit = sl; }
        else { outcome = "TP"; exit = tp; }
        exitIndex = j;
        break;
      }
      previousTs = bar.ts;
    }
    const pnl = direction === "BUY" ? exit - entry : entry - exit;
    trades.push({
      strategyVersion: signal.strategyVersion ?? "absorption-bidirectional-v2",
      direction, signalTs: rows[i].ts, entryTs: entryBar.ts,
      entry, tp, sl, exitTs: rows[exitIndex].ts, exit,
      outcome, pnl: Number(pnl.toFixed(5)),
      spreadAtEntry: Number((entryBar.ao - entryBar.o).toFixed(5)),
      barsHeld: Math.max(1, exitIndex - entryIndex + 1),
      matchedPatterns: Array.isArray(signal.matchedPatterns) && signal.matchedPatterns.length ? [...signal.matchedPatterns] : ["ABSORPTION_SIMILARITY"],
      utcDate: new Date(rows[i].ts * 1000).toISOString().slice(0,10),
      utcMonth: new Date(rows[i].ts * 1000).toISOString().slice(0,7)
    });
    activeUntil = exitIndex;
  }

  const splitTs = rows[Math.floor(rows.length * cfg.trainFraction)].ts;
  const summarize = sample => {
    const tpCount = sample.filter(t => t.outcome === "TP").length;
    const slCount = sample.filter(t => t.outcome === "SL").length;
    const wins = sample.filter(t => t.pnl > 0);
    const losses = sample.filter(t => t.pnl <= 0);
    const grossWin = wins.reduce((s,t)=>s+t.pnl,0);
    const grossLoss = Math.abs(losses.reduce((s,t)=>s+t.pnl,0));
    const net = sample.reduce((s,t)=>s+t.pnl,0);
    let equity = 0, peak = 0, maxDrawdown = 0;
    for (const t of sample) { equity += t.pnl; peak = Math.max(peak,equity); maxDrawdown = Math.max(maxDrawdown,peak-equity); }
    return {
      trades: sample.length, tp: tpCount, sl: slCount,
      timeout: sample.filter(t=>t.outcome==="TIMEOUT").length,
      gaps: sample.filter(t=>t.outcome==="GAP").length,
      tpRateOfAllTrades: sample.length ? Number((tpCount/sample.length*100).toFixed(2)) : null,
      tpRateOfResolvedTpSl: tpCount+slCount ? Number((tpCount/(tpCount+slCount)*100).toFixed(2)) : null,
      netPriceUnitsPerOunce: Number(net.toFixed(5)),
      expectancyPerTrade: sample.length ? Number((net/sample.length).toFixed(5)) : null,
      profitFactor: grossLoss ? Number((grossWin/grossLoss).toFixed(3)) : grossWin ? null : 0,
      maxDrawdownPriceUnits: Number(maxDrawdown.toFixed(5)),
      averageSpreadAtEntry: sample.length ? Number((sample.reduce((s,t)=>s+t.spreadAtEntry,0)/sample.length).toFixed(5)) : null,
      averageHoldMinutes: sample.length ? Number((sample.reduce((s,t)=>s+t.barsHeld,0)/sample.length).toFixed(2)) : null
    };
  };
  const monthly = {};
  const dailyTrades = {};
  const activeDates = new Set(rows.map(row => new Date(row.ts * 1000).toISOString().slice(0,10)));
  const setupTrades = {};
  for (const t of trades) {
    (monthly[t.utcMonth] ??= []).push(t);
    (dailyTrades[t.utcDate] ??= []).push(t);
    for (const pattern of t.matchedPatterns) (setupTrades[pattern] ??= []).push(t);
  }
  const dailyCounts = [...activeDates].sort().map(date => dailyTrades[date]?.length ?? 0);
  const sortedDailyCounts = [...dailyCounts].sort((a,b)=>a-b);
  const medianDailyTrades = sortedDailyCounts.length
    ? (sortedDailyCounts.length % 2
      ? sortedDailyCounts[(sortedDailyCounts.length-1)/2]
      : (sortedDailyCounts[sortedDailyCounts.length/2-1] + sortedDailyCounts[sortedDailyCounts.length/2]) / 2)
    : null;
  return {
    schema: "TRADEPILOT_PREDATOR_HISTORICAL_BACKTEST_V1",
    instrument: "XAUUSD", timeframe: "M1", source: "Dukascopy aligned Bid/Ask historical candles",
    parameters: cfg,
    data: {
      bars: rows.length, firstUtc: new Date(rows[0].ts*1000).toISOString(),
      lastUtc: new Date(rows.at(-1).ts*1000).toISOString(),
      trainThroughUtc: new Date(splitTs*1000).toISOString(), gapWindowsSkipped: gapWindows
    },
    all: summarize(trades),
    train: summarize(trades.filter(t=>t.signalTs < splitTs)),
    outOfSample: summarize(trades.filter(t=>t.signalTs >= splitTs)),
    byDirection: {
      BUY: summarize(trades.filter(t=>t.direction==="BUY")),
      SELL: summarize(trades.filter(t=>t.direction==="SELL"))
    },
    monthly: Object.fromEntries(Object.entries(monthly).map(([month,items])=>[month,summarize(items)])),
    bySetup: Object.fromEntries(Object.entries(setupTrades).map(([setup,items])=>[setup,summarize(items)])),
    dailyFrequency: {
      activeUtcDays: activeDates.size,
      daysWithTrades: dailyCounts.filter(count=>count>0).length,
      averageTradesPerActiveDay: activeDates.size ? Number((trades.length/activeDates.size).toFixed(3)) : null,
      medianTradesPerActiveDay: medianDailyTrades,
      maxTradesInOneDay: dailyCounts.length ? Math.max(...dailyCounts) : 0,
      daysMeetingEightTradeTarget: dailyCounts.filter(count=>count>=8).length,
      percentActiveDaysMeetingEightTradeTarget: activeDates.size ? Number((dailyCounts.filter(count=>count>=8).length/activeDates.size*100).toFixed(2)) : null,
      tradesByUtcDate: Object.fromEntries([...activeDates].sort().map(date=>[date,dailyTrades[date]?.length ?? 0]))
    },
    tradeLog: trades,
    limitations: [
      "Historical Dukascopy Bid/Ask is not the user's broker execution feed.",
      "The 0.22 USD spread is a reference assumption; this test uses observed historical Bid/Ask spread at entry.",
      "No commission or extra slippage is included because broker-specific values were not supplied.",
      "M1 OHLC cannot reveal intrabar path; simultaneous TP/SL is conservatively counted as SL.",
      "SELL remains an experimental mirrored hypothesis, not a validated strategy.",
      "This is a fixed-rule test; the chronological final 30% is untouched out-of-sample data."
    ],
    liveTrading: false
  };
}

async function main() {
  const input = process.argv[2];
  const output = process.argv[3] || "artifacts/predator-backtest.json";
  const strategy = process.argv[4] || "absorption";
  if (!input) throw new Error("Usage: node scripts/predator-historical-backtest.mjs <xauusd-m1.json.gz> [report.json]");
  const compressed = await readFile(input);
  const rows = JSON.parse(gunzipSync(compressed).toString("utf8"));
  const report = runPredatorHistoricalBacktest(rows, { strategy });
  await mkdir(output.slice(0, output.lastIndexOf("/")) || ".", { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ output, data: report.data, all: report.all, train: report.train, outOfSample: report.outOfSample, byDirection: report.byDirection }, null, 2));
}
if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) await main();
