import fs from "node:fs";
import { parseOHLCVCSV } from "../src/historical-ohlcv.js";
import { buildStandaloneIndicatorCandidates, buildCombinedIndicatorCandidates, buildSwingLevelBreaksCandidates, buildPriceChannelStopCandidates, aggregateClosedTimeframeBars, buildMultiTimeframeIndicatorCandidates } from "../src/indicator-candidate-strategies.mjs";
import { compareSignalSetsWalkForward } from "../signal-backtest.mjs";

const input = process.argv[2] ?? "data/xauusd_ticks_m1.csv";
const output = process.argv[3] ?? "artifacts/xauusd-indicator-walkforward.json";
const csv = fs.readFileSync(input, "utf8");
const { candles, quality } = parseOHLCVCSV(csv);
const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
const headers = lines[0].split(",").map(x => x.trim().toLowerCase());
const spreadColumn = headers.indexOf("spread_price");
if (spreadColumn < 0) throw new Error("Historical spread_price column is required.");
for (let i = 0; i < candles.length; i++) {
  const spreadPrice = Number(lines[i + 1].split(",")[spreadColumn]);
  if (!Number.isFinite(spreadPrice) || spreadPrice < 0) throw new Error("Invalid observed spread at row " + (i + 2));
  candles[i].spreadPrice = spreadPrice;
}
if (candles.length < 1_000_000) throw new Error("Expected at least one million M1 bars; got " + candles.length);
const standalone = buildStandaloneIndicatorCandidates(candles);
const combined = buildCombinedIndicatorCandidates(candles, { maxSwingAge: 30, confluenceBars: 5 });
const swingLevelBreaks = buildSwingLevelBreaksCandidates(candles, { left: 15, right: 15, surgePercent: 20, keep: 3 });
const priceChannelStop = buildPriceChannelStopCandidates(candles, { period: 9, risk: 0.3 });
const baseSignals = [...standalone, ...combined, ...swingLevelBreaks, ...priceChannelStop];
const m5 = aggregateClosedTimeframeBars(candles, 5);
const m15 = aggregateClosedTimeframeBars(candles, 15);
const multiTimeframe = buildMultiTimeframeIndicatorCandidates({ m1: candles, m5, m15, signalSets: baseSignals });
const signals = [...baseSignals, ...multiTimeframe];

// User-defined scalping geometry: fixed $5 XAUUSD price target and stop.
// Apply identical distances to every candidate so comparisons are fair.
const fixedFiveDollarSignals = signals.map(set => ({
  name: set.name,
  signals: set.signals.map(item => ({ ...item, stopDistance: 5, targetDistance: 5 }))
}));
const spreads = candles.map(x => x.spreadPrice).sort((a,b) => a-b);
const percentile = p => spreads[Math.min(spreads.length - 1, Math.floor((spreads.length - 1) * p))];
const prices = candles.filter((_, i) => i % 1000 === 0).map(x => x.close).sort((a,b) => a-b);
const referencePrice = prices[Math.floor(prices.length / 2)];
const scenarios = [
  { label: "gross_no_spread", spreadScale: 0, slippageBpsPerSide: 0, commissionRoundTripBps: 0 },
  { label: "observed_spread_25pct", spreadScale: 0.25, slippageBpsPerSide: 0, commissionRoundTripBps: 0 },
  { label: "observed_spread_50pct", spreadScale: 0.5, slippageBpsPerSide: 0, commissionRoundTripBps: 0 },
  { label: "observed_spread_only", spreadScale: 1, slippageBpsPerSide: 0, commissionRoundTripBps: 0 },
  { label: "observed_spread_plus_moderate_costs", spreadScale: 1, slippageBpsPerSide: 0.5, commissionRoundTripBps: 4 },
  { label: "observed_spread_plus_stress_costs", spreadScale: 1, slippageBpsPerSide: 1, commissionRoundTripBps: 8 }
];
const reports = [];
for (const scenario of scenarios) {
  const backtestCandles = scenario.spreadScale === 1
    ? candles
    : candles.map(candle => ({ ...candle, spreadPrice: candle.spreadPrice * scenario.spreadScale }));
  const result = compareSignalSetsWalkForward(backtestCandles, fixedFiveDollarSignals, {
    initialCapital: 10_000, riskPerTrade: 0.5, maxHoldBars: 12,
    testBars: 30_000, warmupBars: 2_000, spread: 0,
    slippage: referencePrice * scenario.slippageBpsPerSide / 10_000,
    commissionPerUnit: referencePrice * scenario.commissionRoundTripBps / 10_000
  });
  const candidates = fixedFiveDollarSignals.map(set => {
    const rows = result.folds.flatMap(f => f.comparison.filter(x => x.indicator === set.name));
    const valid = rows.filter(x => x.trades > 0);
    return {
      indicator: set.name, folds: valid.length,
      foldsPositiveExpectancy: valid.filter(x => x.expectancy > 0).length,
      totalTrades: valid.reduce((sum, x) => sum + x.trades, 0),
      tpHits: valid.reduce((sum, x) => sum + (x.history?.filter(t => t.exitReason === "take_profit").length ?? 0), 0),
      slHits: valid.reduce((sum, x) => sum + (x.history?.filter(t => ["stop_loss", "stop_and_target_same_bar"].includes(t.exitReason)).length ?? 0), 0),
      timeExits: valid.reduce((sum, x) => sum + (x.history?.filter(t => t.exitReason === "time_exit").length ?? 0), 0),
      meanFoldExpectancy: valid.length ? Number((valid.reduce((sum,x)=>sum+x.expectancy,0)/valid.length).toFixed(6)) : null,
      medianFoldExpectancy: valid.length ? Number([...valid].map(x=>x.expectancy).sort((a,b)=>a-b)[Math.floor(valid.length/2)].toFixed(6)) : null,
      meanProfitFactor: valid.length ? Number((valid.reduce((sum,x)=>sum+x.profitFactor,0)/valid.length).toFixed(4)) : null,
      meanWinRate: valid.length ? Number((valid.reduce((sum,x)=>sum+x.winRate,0)/valid.length).toFixed(3)) : null,
      worstFoldDrawdownPercent: valid.length ? Number(Math.max(...valid.map(x=>x.maxDrawdownPercent)).toFixed(3)) : null
    };
  });
  reports.push({ scenario, candidates, foldCount: result.folds.length, protocol: result.protocol });
}
const report = {
  instrument: "XAUUSD spot gold reconstructed broker feed; not Ultima quote stream",
  source: "CarlosSilva1/xauusd-ticks, 2021-05-24 to 2026-05-24, CC BY 4.0",
  attribution: "Silva, C. (2026). XAU/USD Tick Data (May 2021–May 2026). Hugging Face. https://huggingface.co/datasets/CarlosSilva1/xauusd-ticks",
  aggregation: "UTC M1 midpoint OHLC from bid/ask ticks; mean observed tick spread per minute applied at entry/exit. OHLC intrabar stop/target remains an approximation.",
  tradeGeometry: { takeProfitPriceDistance: 5, stopLossPriceDistance: 5, interpretation: "Fixed $5 XAUUSD price movement from executed entry, symmetric TP/SL for every candidate." },
  sourceBars: candles.length, quality,
  observedSpreadPrice: {
    min: spreads[0], median: percentile(0.5), p90: percentile(0.9),
    p95: percentile(0.95), p99: percentile(0.99), max: spreads[spreads.length - 1]
  },
  candidateGroups: {
    standalone: standalone.map(x => x.name),
    combined: combined.map(x => x.name),
    telegramInspired: [...swingLevelBreaks, ...priceChannelStop].map(x => x.name),
    priceChannelStopMethod: "Public PriceChannel_Stop v1.2 core reimplementation, single timeframe only; period 9, risk 0.30; signal on closed-bar trend flip. Not the Telegram MTF/filled binary.",
    multiTimeframe: multiTimeframe.map(x => x.name),
    multiTimeframeMethod: "M1 trigger with EMA9/21 M5 direction and ADX/DI M15 regime; M5/M15 intervals are complete contiguous UTC bars and admitted only after their close; stale HTF contexts are rejected.",
    fixedTradeGeometry: "All candidate signals are backtested with a fixed $5 XAUUSD price-distance TP and fixed $5 price-distance SL from executed entry.",,
    swingLevelBreaksMethod: "Public-logic reimplementation, not the compiled Telegram binary; 15/15 confirmed swings, 3 live levels per side, 5/10 EMA tick-volume proxy, 20% surge threshold.",
    structureLookbackBars: 30,
    confluenceBars: 5
  },
  referencePriceForAssumedSlippageAndCommission: referencePrice,
  researchOnly: true, productionEligible: false, scenarios: reports
};
fs.mkdirSync(new URL("../artifacts/", import.meta.url), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
