import test from "node:test";
import assert from "node:assert/strict";
import { buildQuantumScalpingSignal } from "../src/quantum-scalper-engine.js";

const makeFrame = (timeframe, trend, overrides = {}) => ({
  timeframe, ok: true,
  analysis: {
    dataQuality: { ok: true },
    trend: { direction: trend },
    indicators: { atr14: timeframe === "M5" ? 4 : 1.5, rsi14: trend === "HAUSSIER" ? 62 : 38,
      macd: { histogram: trend === "HAUSSIER" ? 1 : -1 }, plusDI: trend === "HAUSSIER" ? 28 : 12, minusDI: trend === "HAUSSIER" ? 12 : 28 },
    structure: { bos: trend === "HAUSSIER" ? "BOS_HAUSSIER" : "BOS_BAISSIER" },
    liquidity: {}, reversalSignals: {},
    candles: Array.from({length: 30}, (_, i) => ({ time: i, open: 100, high: 3680 + i * .01, low: 3677 - i * .01, close: 3679 }))
  , ...overrides }
});
const bullishResults = ["M1", "M5", "M15", "H1"].map(tf => makeFrame(tf, "HAUSSIER"));

test("blocks unsupported symbols", () => {
  const result = buildQuantumScalpingSignal({ instrument: "EURUSD" });
  assert.equal(result.status, "BLOCKED");
  assert.equal(result.liveTrading, false);
});

test("fails closed when quotes or required frames are missing", () => {
  const result = buildQuantumScalpingSignal({ instrument: "XAUUSD", results: bullishResults });
  assert.equal(result.status, "WAIT");
  assert.equal(result.tradePlan, null);
  assert.equal(result.liveTrading, false);
});

test("builds a fixed five-dollar XAUUSD paper candidate without inventing a 98% probability", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD",
    results: bullishResults,
    marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" }
  });
  assert.equal(result.status, "PAPER_ONLY");
  assert.equal(result.direction, "BUY");
  assert.equal(result.tradePlan.entry, 3679.1);
  assert.equal(result.tradePlan.stopLoss, 3674.1);
  assert.equal(result.tradePlan.takeProfit, 3684.1);
  assert.equal(result.tradePlan.stopDistance, 5);
  assert.equal(result.tradePlan.targetDistance, 5);
  assert.equal(result.tradePlan.rewardRisk, 1);
  assert.equal(result.probabilityQualification.status, "NOT_VALIDATED");
  assert.equal(result.probabilityQualification.empiricalWinProbabilityPct, null);
  assert.equal(result.execution, "PAPER_ONLY");
  assert.equal(result.liveTrading, false);
});

test("promotes XAUUSD only with matching cost-adjusted out-of-sample 98% Wilson evidence", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD",
    results: bullishResults,
    marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    options: { calibration: {
      strategyId: "XAUUSD_FIXED_5_TP_SL_V1",
      sampleSize: 5000,
      wilsonLowerBound: 0.981,
      outOfSample: true,
      costAdjusted: true
    } }
  });
  assert.equal(result.status, "CONFIRMED");
  assert.equal(result.probabilityQualification.status, "QUALIFIED");
  assert.equal(result.probabilityQualification.wilsonLowerBoundPct, 98.1);
  assert.equal(result.tradePlan.stopDistance, 5);
  assert.equal(result.tradePlan.targetDistance, 5);
});

test("does not accept in-sample, non-cost-adjusted or undersized calibration", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    options: { calibration: {
      strategyId: "XAUUSD_FIXED_5_TP_SL_V1",
      sampleSize: 99,
      wilsonLowerBound: 0.999,
      outOfSample: false,
      costAdjusted: false
    } }
  });
  assert.equal(result.status, "PAPER_ONLY");
  assert.equal(result.probabilityQualification.status, "NOT_VALIDATED");
});

test("keeps the existing adaptive plan for BTC/USD", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "BTC/USD", results: bullishResults, marketOpen: true,
    quote: { bid: 60000, ask: 60000.1, mid: 60000.05, quoteAgeSeconds: 2, marketState: "open" }
  });
  assert.equal(result.status, "CONFIRMED");
  assert.ok(result.tradePlan.stopDistance !== 5);
  assert.equal(result.probabilityQualification, null);
});

test("blocks stale quotes", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "BTC/USD", results: bullishResults, marketOpen: true,
    quote: { bid: 60000, ask: 60001, mid: 60000.5, quoteAgeSeconds: 120, marketState: "open" }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("trop ancienne")));
});

test("blocks excessive spread relative to ATR", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "BTCUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 60000, ask: 60002, mid: 60001, quoteAgeSeconds: 2, marketState: "open" }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("Spread trop élevé")));
});

test("blocks a current macro event risk window", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    calendar: { riskLevel: "FENETRE_ANNONCE", stale: false }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("macro")));
});


test("requires H1 and M15 to align with the proposed direction", () => {
  const h1Opposed = bullishResults.map(row => row.timeframe === "H1" ? makeFrame("H1", "BAISSIER") : row);
  const h1Result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: h1Opposed, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" }
  });
  assert.equal(h1Result.status, "WAIT");
  assert.ok(h1Result.blockers.some(reason => reason.includes("H1 opposé")));

  const missingH1 = bullishResults.filter(row => row.timeframe !== "H1");
  const missingResult = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: missingH1, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" }
  });
  assert.equal(missingResult.status, "WAIT");
  assert.ok(missingResult.blockers.some(reason => reason.includes("H1 absent")));
});

test("explains payment-required calendar blocks without implying a confirmed event", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    calendar: { configured: true, paymentRequired: true, status: "PAYMENT_REQUIRED", safeToTrade: false }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("accès API payant")));
});

test("blocks entries when a configured economic calendar is stale or unverified", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    calendar: { configured: true, stale: true, safeToTrade: false, riskLevel: "UNKNOWN" }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("macro")));
});


test("blocks a verified high-risk event window within the next hour", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    calendar: { configured: false, stale: false, safeToTrade: false, riskLevel: "ELEVE",
      nextEvent: { name: "US inflation release", minutesUntil: 42 } }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("macro")));
});

test("blocks a stale partial official calendar even when it is not configured as complete", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD", results: bullishResults, marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" },
    calendar: { configured: false, coverage: "PARTIAL_OFFICIAL_US_RELEASES", stale: true,
      safeToTrade: false, riskLevel: "NORMAL" }
  });
  assert.equal(result.status, "WAIT");
  assert.ok(result.blockers.some(reason => reason.includes("macro")));
});
