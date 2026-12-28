import fs from "node:fs";
import { parseOHLCVCSV } from "../src/historical-ohlcv.js";
import { buildStandaloneIndicatorCandidates, buildCombinedIndicatorCandidates, buildSwingLevelBreaksCandidates, buildPriceChannelStopCandidates, aggregateClosedTimeframeBars, buildMultiTimeframeIndicatorCandidates } from "../src/indicator-candidate-strategies.mjs";
import { compareSignalSetsWalkForward } from "../signal-backtest.mjs";

// Re-run after cost-aware risk sizing was added to the shared backtest engine.
const input = process.argv[2] ?? "data/btcusdt_1min_2021_2025.csv";
const output = process.argv[3] ?? "artifacts/btcusdt-indicator-walkforward.json";
const csv = fs.readFileSync(input, "utf8");
const { candles, quality } = parseOHLCVCSV(csv);
if (candles.length !== 2_629_440) {
  throw new Error(`Expected 2,629,440 source bars; received ${candles.length}`);
}
const standalone = buildStandaloneIndicatorCandidates(candles);
const combined = buildCombinedIndicatorCandidates(candles, { maxSwingAge: 30, confluenceBars: 5 });
const swingLevelBreaks = buildSwingLevelBreaksCandidates(candles, { left: 15, right: 15, surgePercent: 20, keep: 3 });
const priceChannelStop = buildPriceChannelStopCandidates(candles, { period: 9, risk: 0.3 });
const baseSignals = [...standalone, ...combined, ...swingLevelBreaks, ...priceChannelStop];
const m5 = aggregateClosedTimeframeBars(candles, 5);
const m15 = aggregateClosedTimeframeBars(candles, 15);
const multiTimeframe = buildMultiTimeframeIndicatorCandidates({ m1: candles, m5, m15, signalSets: baseSignals });
const signals = [...baseSignals, ...multiTimeframe];
const samplePrices = candles.filter((_, i) => i % 1000 === 0).map(x => x.close).sort((a,b) => a-b);
const referencePrice = samplePrices[Math.floor(samplePrices.length / 2)];
const scenarios = [
  { label: "gross_no_cost", spreadBps: 0, slippageBpsPerSide: 0, commissionRoundTripBps: 0 },
  { label: "very_low_cost", spreadBps: 0.1, slippageBpsPerSide: 0.05, commissionRoundTripBps: 0.5 },
  { label: "low_cost", spreadBps: 0.25, slippageBpsPerSide: 0.125, commissionRoundTripBps: 1 },
  { label: "moderate_cost", spreadBps: 1, slippageBpsPerSide: 0.5, commissionRoundTripBps: 4 },
  { label: "stress_cost", spreadBps: 2, slippageBpsPerSide: 1, commissionRoundTripBps: 8 }
];
const reports = [];
for (const scenario of scenarios) {
  const result = compareSignalSetsWalkForward(candles, signals, {
    initialCapital: 10_000,
    riskPerTrade: 0.5,
    maxHoldBars: 12,
    testBars: 30_000,
    warmupBars: 2_000,
    spread: referencePrice * scenario.spreadBps / 10_000,
    slippage: referencePrice * scenario.slippageBpsPerSide / 10_000,
    commissionPerUnit: referencePrice * scenario.commissionRoundTripBps / 10_000
  });
  const names = signals.map(x => x.name);
  const candidates = names.map(name => {
    const rows = result.folds.flatMap(f => f.comparison.filter(x => x.indicator === name));
    const valid = rows.filter(x => x.trades > 0);
    return {
      indicator: name,
      folds: valid.length,
      foldsPositiveExpectancy: valid.filter(x => x.expectancy > 0).length,
      totalTrades: valid.reduce((sum, x) => sum + x.trades, 0),
      meanFoldExpectancy: valid.length ? Number((valid.reduce((sum, x) => sum + x.expectancy, 0) / valid.length).toFixed(6)) : null,
      medianFoldExpectancy: valid.length ? Number([...valid].map(x => x.expectancy).sort((a,b)=>a-b)[Math.floor(valid.length/2)].toFixed(6)) : null,
      meanProfitFactor: valid.length ? Number((valid.reduce((sum, x) => sum + x.profitFactor, 0) / valid.length).toFixed(4)) : null,
      meanWinRate: valid.length ? Number((valid.reduce((sum, x) => sum + x.winRate, 0) / valid.length).toFixed(3)) : null,
      worstFoldDrawdownPercent: valid.length ? Number(Math.max(...valid.map(x => x.maxDrawdownPercent)).toFixed(3)) : null
    };
  });
  reports.push({ scenario, candidates, foldCount: result.folds.length, protocol: result.protocol });
}

/*
 * Pre-registered exit sensitivity: retain the four M1/M5/M15 candidate
 * definitions and vary only ATR stop width / reward-to-risk. Costs remain
 * fixed per scenario; this is a robustness comparison, not an optimizer.
 */
const exitProfiles = [
  { label: "baseline_1.2ATR_1.5R", stopScale: 1, rewardRisk: 1.5 },
  { label: "tight_0.8ATR_2R", stopScale: 0.8 / 1.2, rewardRisk: 2 },
  { label: "wide_1.5ATR_2R", stopScale: 1.5 / 1.2, rewardRisk: 2 }
];
const exitCostScenarios = scenarios.filter(x =>
  ["very_low_cost", "low_cost", "moderate_cost"].includes(x.label)
);
const exitSensitivity = [];
for (const profile of exitProfiles) {
  const profiledSignals = multiTimeframe.map(set => ({
    name: set.name + " | " + profile.label,
    signals: set.signals.map(event => {
      const stopDistance = event.stopDistance * profile.stopScale;
      return {
        ...event,
        stopDistance,
        targetDistance: stopDistance * profile.rewardRisk
      };
    })
  }));
  for (const scenario of exitCostScenarios) {
    const result = compareSignalSetsWalkForward(candles, profiledSignals, {
      initialCapital: 10_000,
      riskPerTrade: 0.5,
      maxHoldBars: 12,
      testBars: 30_000,
      warmupBars: 2_000,
      spread: referencePrice * scenario.spreadBps / 10_000,
      slippage: referencePrice * scenario.slippageBpsPerSide / 10_000,
      commissionPerUnit: referencePrice * scenario.commissionRoundTripBps / 10_000
    });
    const candidates = profiledSignals.map(set => {
      const rows = result.folds.flatMap(f => f.comparison.filter(x => x.indicator === set.name));
      const valid = rows.filter(x => x.trades > 0);
      return {
        indicator: set.name,
        folds: valid.length,
        foldsPositiveExpectancy: valid.filter(x => x.expectancy > 0).length,
        totalTrades: valid.reduce((sum, x) => sum + x.trades, 0),
        meanFoldExpectancy: valid.length
          ? Number((valid.reduce((sum, x) => sum + x.expectancy, 0) / valid.length).toFixed(6))
          : null,
        medianFoldExpectancy: valid.length
          ? Number([...valid].map(x => x.expectancy).sort((a,b) => a-b)[Math.floor(valid.length / 2)].toFixed(6))
          : null,
        meanProfitFactor: valid.length
          ? Number((valid.reduce((sum, x) => sum + x.profitFactor, 0) / valid.length).toFixed(4))
          : null,
        worstFoldDrawdownPercent: valid.length
          ? Number(Math.max(...valid.map(x => x.maxDrawdownPercent)).toFixed(3))
          : null
      };
    });
    exitSensitivity.push({
      exitProfile: profile,
      costScenario: scenario,
      candidates,
      foldCount: result.folds.length,
      protocol: result.protocol
    });
  }
}
const report = {
  instrument: "BTCUSDT Binance USD-M perpetual futures",
  source: "ResearchRL/diffquant-data, 2021-01-01 to 2025-12-31 UTC",
  sourceBars: candles.length,
  quality,
  execution: "Signal at completed M1 close; next M1 open entry; OHLC stop/target with stop-first same-bar rule; no funding-rate data available.",
  candidateGroups: {
    standalone: standalone.map(x => x.name),
    combined: combined.map(x => x.name),
    telegramInspired: [...swingLevelBreaks, ...priceChannelStop].map(x => x.name),
    priceChannelStopMethod: "Public PriceChannel_Stop v1.2 core reimplementation, single timeframe only; period 9, risk 0.30; signal on closed-bar trend flip. Not the Telegram MTF/filled binary.",
    multiTimeframe: multiTimeframe.map(x => x.name),
    multiTimeframeMethod: "M1 trigger with EMA9/21 M5 direction and ADX/DI M15 regime; M5/M15 intervals are complete contiguous UTC bars and admitted only after their close; stale HTF contexts are rejected.",
    swingLevelBreaksMethod: "Public-logic reimplementation, not the compiled Telegram binary; 15/15 confirmed swings, 3 live levels per side, 5/10 EMA volume, 20% surge threshold."
  },
  referencePriceForCostScaling: referencePrice,
  researchOnly: true,
  productionEligible: false,
  scenarios: reports,
  exitSensitivity: {
    purpose: "Compare a small predeclared ATR stop / reward-to-risk grid on M1/M5/M15 candidates; no parameter selection or production promotion.",
    fixedMaxHoldBars: 12,
    profiles: exitProfiles,
    costScenarios: exitCostScenarios.map(x => x.label),
    results: exitSensitivity
  }
};
fs.mkdirSync(new URL("../artifacts/", import.meta.url), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
