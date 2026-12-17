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

test("produces a directional adaptive plan only with complete fresh market data", () => {
  const result = buildQuantumScalpingSignal({
    instrument: "XAUUSD",
    results: bullishResults,
    marketOpen: true,
    quote: { bid: 3678.9, ask: 3679.1, mid: 3679, quoteAgeSeconds: 2, marketState: "open" }
  });
  assert.equal(result.status, "CONFIRMED");
  assert.equal(result.direction, "BUY");
  assert.ok(result.tradePlan.stopLoss < result.tradePlan.entry);
  assert.ok(result.tradePlan.takeProfit > result.tradePlan.entry);
  assert.ok(result.tradePlan.rewardRisk >= 1.2 && result.tradePlan.rewardRisk <= 1.8);
  assert.equal(result.execution, "SIGNALS_ONLY");
  assert.equal(result.liveTrading, false);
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
