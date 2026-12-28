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
const bidAskColumns = ["bid_open", "bid_high", "bid_low", "bid_close", "ask_open", "ask_high", "ask_low", "ask_close"];
if (!quality.hasBidAskOHLC || candles.some(candle => bidAskColumns.some(key => !Number.isFinite(candle[key])))) {
  throw new Error("Bid/ask OHLC tick-derived columns are required for this backtest.");
}
const prices = candles.filter((_, i) => i % 1000 === 0).map(x => x.close).sort((a,b) => a-b);
const referencePrice = prices[Math.floor(prices.length / 2)];

function runBidAskFold(inputCandles, inputSignals, { slippagePerSide = 0, commissionPerUnit = 0, maxHoldBars = 12 } = {}) {
  const trades = [];
  let activeUntil = -1;
  for (const signal of inputSignals) {
    if (signal.index <= activeUntil) continue;
    const entryIndex = signal.index + 1;
    const direction = signal.direction === "BUY" ? 1 : -1;
    const entryBar = inputCandles[entryIndex];
    const rawEntry = direction === 1 ? entryBar.ask_open : entryBar.bid_open;
    const entry = rawEntry + direction * slippagePerSide;
    const stop = entry - direction * 5;
    const target = entry + direction * 5;
    const lastIndex = Math.min(inputCandles.length - 1, entryIndex + maxHoldBars - 1);
    let exitIndex = lastIndex, rawExit = direction === 1 ? inputCandles[lastIndex].bid_close : inputCandles[lastIndex].ask_close;
    let exitReason = "time_exit";
    for (let j = entryIndex; j <= lastIndex; j++) {
      const bar = inputCandles[j];
      const stopHit = direction === 1 ? bar.bid_low <= stop : bar.ask_high >= stop;
      const targetHit = direction === 1 ? bar.bid_high >= target : bar.ask_low <= target;
      if (stopHit || targetHit) {
        const chooseStop = stopHit; // conservative when both levels are inside one M1 bar
        const open = direction === 1 ? bar.bid_open : bar.ask_open;
        if (chooseStop) {
          const gapped = direction === 1 ? open < stop : open > stop;
          rawExit = gapped ? open : stop;
          exitReason = stopHit && targetHit ? "stop_and_target_same_bar" : "stop_loss";
        } else {
          const gapped = direction === 1 ? open > target : open < target;
          rawExit = gapped ? open : target;
          exitReason = "take_profit";
        }
        exitIndex = j;
        break;
      }
    }
    const exit = rawExit - direction * slippagePerSide;
    const units = 1; // expectancy and PF are normalized per one XAUUSD price unit
    const grossPnl = (exit - entry) * direction * units;
    const netPnl = grossPnl - commissionPerUnit;
    trades.push({ netPnl, grossPnl, exitReason, entryIndex, exitIndex });
    activeUntil = exitIndex;
  }
  const wins = trades.filter(t => t.netPnl > 0);
  const losses = trades.filter(t => t.netPnl <= 0);
  const profit = wins.reduce((s,t)=>s+t.netPnl,0);
  const loss = Math.abs(losses.reduce((s,t)=>s+t.netPnl,0));
  const net = trades.reduce((s,t)=>s+t.netPnl,0);
  return {
    trades: trades.length, tpHits: trades.filter(t=>t.exitReason==="take_profit").length,
    slHits: trades.filter(t=>["stop_loss","stop_and_target_same_bar"].includes(t.exitReason)).length,
    timeExits: trades.filter(t=>t.exitReason==="time_exit").length,
    expectancy: trades.length ? net/trades.length : 0,
    profitFactor: loss ? profit/loss : profit ? null : 0,
    winRate: trades.length ? wins.length/trades.length*100 : 0
  };
}

const scenarios = [
  { label: "observed_bid_ask_no_extra_cost", slippagePerSide: 0, commissionPerUnit: 0 },
  { label: "observed_bid_ask_plus_moderate_costs", slippagePerSide: referencePrice * 0.5 / 10000, commissionPerUnit: referencePrice * 4 / 10000 },
  { label: "observed_bid_ask_plus_stress_costs", slippagePerSide: referencePrice * 1 / 10000, commissionPerUnit: referencePrice * 8 / 10000 }
];
const reports = [];
for (const scenario of scenarios) {
  const candidates = fixedFiveDollarSignals.map(set => {
    const foldRows = [];
    let testStart = 2000;
    while (testStart + 30000 + 12 <= candles.length) {
      const testEnd = testStart + 30000;
      const evaluationEnd = testEnd + 12;
      const foldCandles = candles.slice(testStart, evaluationEnd);
      const foldSignals = set.signals
        .filter(signal => signal.index >= testStart && signal.index < testEnd)
        .map(signal => ({ ...signal, index: signal.index - testStart }));
      const row = runBidAskFold(foldCandles, foldSignals, { ...scenario, maxHoldBars: 12 });
      if (row.trades > 0) foldRows.push(row);
      testStart = evaluationEnd;
    }
    const mean = key => foldRows.length ? foldRows.reduce((s,x)=>s+x[key],0)/foldRows.length : null;
    const total = key => foldRows.reduce((s,x)=>s+x[key],0);
    return {
      indicator: set.name, folds: foldRows.length,
      foldsPositiveExpectancy: foldRows.filter(x=>x.expectancy>0).length,
      totalTrades: total("trades"), tpHits: total("tpHits"), slHits: total("slHits"), timeExits: total("timeExits"),
      meanFoldExpectancy: mean("expectancy") === null ? null : Number(mean("expectancy").toFixed(6)),
      medianFoldExpectancy: foldRows.length ? Number([...foldRows].map(x=>x.expectancy).sort((a,b)=>a-b)[Math.floor(foldRows.length/2)].toFixed(6)) : null,
      meanProfitFactor: mean("profitFactor") === null ? null : Number(mean("profitFactor").toFixed(4)),
      meanWinRate: mean("winRate") === null ? null : Number(mean("winRate").toFixed(3))
    };
  });
  reports.push({ scenario, candidates, foldCount: 59 });
}
// Holding-period sensitivity: the prior run showed most $5/$5 positions
// timing out after 12 M1 bars. Keep entries and fixed $5/$5 geometry unchanged;
// extend only the maximum holding horizon on the MTF candidates.
const holdingPeriodSensitivity = [];
for (const maxHoldBars of [12, 30, 60, 120, 240]) {
  for (const scenario of [scenarios[0], scenarios[1]]) {
    const candidates = multiTimeframe.map(set => {
      const foldRows = [];
      let testStart = 2000;
      while (testStart + 30000 + maxHoldBars <= candles.length) {
        const testEnd = testStart + 30000;
        const evaluationEnd = testEnd + maxHoldBars;
        const foldCandles = candles.slice(testStart, evaluationEnd);
        const foldSignals = set.signals
          .filter(signal => signal.index >= testStart && signal.index < testEnd)
          .map(signal => ({ ...signal, index: signal.index - testStart }));
        const row = runBidAskFold(foldCandles, foldSignals, { ...scenario, maxHoldBars });
        if (row.trades > 0) foldRows.push(row);
        testStart = evaluationEnd;
      }
      const mean = key => foldRows.length ? foldRows.reduce((sum, row) => sum + row[key], 0) / foldRows.length : null;
      const total = key => foldRows.reduce((sum, row) => sum + row[key], 0);
      return {
        indicator: set.name,
        folds: foldRows.length,
        foldsPositiveExpectancy: foldRows.filter(row => row.expectancy > 0).length,
        totalTrades: total("trades"),
        tpHits: total("tpHits"),
        slHits: total("slHits"),
        timeExits: total("timeExits"),
        meanFoldExpectancy: mean("expectancy") === null ? null : Number(mean("expectancy").toFixed(6)),
        meanProfitFactor: mean("profitFactor") === null ? null : Number(mean("profitFactor").toFixed(4)),
        meanWinRate: mean("winRate") === null ? null : Number(mean("winRate").toFixed(3))
      };
    });
    holdingPeriodSensitivity.push({ maxHoldBars, scenario, candidates });
  }
}

const report = {
  instrument: "XAUUSD spot gold reconstructed broker feed; not Ultima quote stream",
  source: "CarlosSilva1/xauusd-ticks, 2021-05-24 to 2026-05-24, CC BY 4.0",
  attribution: "Silva, C. (2026). XAU/USD Tick Data (May 2021–May 2026). Hugging Face. https://huggingface.co/datasets/CarlosSilva1/xauusd-ticks",
  aggregation: "UTC M1 midpoint OHLC plus separate bid/ask OHLC aggregated from observed ticks. Entry uses next M1 bid/ask open; exits use executable-side bid/ask highs/lows. If TP and SL are both possible in one M1 bar, SL is assumed first. Exact intraminute tick ordering is not reconstructed.",
  tradeGeometry: { takeProfitPriceDistance: 5, stopLossPriceDistance: 5, interpretation: "Fixed $5 XAUUSD price-distance TP and SL from executable-side entry for every candidate." },
  sourceBars: candles.length, quality,
  referencePriceForAssumedSlippageAndCommission: referencePrice,
  costTreatment: "Observed bid/ask spread is embedded in executable-side prices and is not charged again. Commission and slippage are explicit sensitivity assumptions, not verified Ultima fees.",
  candidateGroups: {
    standalone: standalone.map(x => x.name), combined: combined.map(x => x.name),
    telegramInspired: [...swingLevelBreaks, ...priceChannelStop].map(x => x.name),
    multiTimeframe: multiTimeframe.map(x => x.name),
    multiTimeframeMethod: "M1 trigger with EMA9/21 M5 direction and ADX/DI M15 regime; complete contiguous UTC higher-timeframe bars admitted only after close."
  },
  researchOnly: true,
  productionEligible: false,
  scenarios: reports,
  holdingPeriodSensitivity: {
    purpose: "Fixed $5 TP/$5 SL; test whether extending the M1 holding horizon beyond 12 bars improves executable bid/ask outcomes. Entries and candidate definitions remain unchanged.",
    maxHoldBars: [12, 30, 60],
    scenarios: [scenarios[0].label, scenarios[1].label],
    results: holdingPeriodSensitivity
  }
};
fs.mkdirSync(new URL("../artifacts/", import.meta.url), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
