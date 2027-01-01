import { resolveEdgeCandleTouch, calculateEdgeR, edgeScoreBucket, buildEdgePerformanceGroup, buildEdgeInstrumentBreakdown } from "../src/edge-outcome.js";
import { consumeWorkspaceRateLimitNative } from "../src/workspace-rate-limit.js";
import { writeKVCoalesced } from "../src/kv-write-coalescer.js";
import { evaluateDualScenarios } from "../src/dual-scenario-engine.js";
import { buildSniperLearningInsights, filterSniperSamplesByInstrument, normalizeInstrumentCode, selectInstrumentShadowState } from "../src/sniper-learning-insights.js";
import { buildQuantumResearchLedger, buildIndependentShadowJournalLedger } from "../src/quantum-research-ledger.js";
import { createMovementStudy, updateMovementStudies, summarizeMovementStudies } from "../src/price-movement-study.js";
import { runMultiAgentAnalysis } from "../src/multi-agent-engine.js";
import { evaluateEconomicCalendarGate } from "../src/economic-calendar-gate.js";
import { forecastNextM5 } from "../src/m5-forecast-engine.js";
import { buildDailyMarketVision } from "../src/daily-market-vision.js";
import { updateForecastMemory, readForecastPerformance, readForecastLearningProfile } from "../src/forecast-memory.js";
import { buildOracleForecast, recordOracleSnapshot, readLatestOracleForecast } from "../src/oracle-engine.js";
import { buildLiquidityMap } from "../src/liquidity-engine.js";
import { buildOracleFutureRadar } from "../src/oracle-future-radar.js";
import { buildOracleIntelligence } from "../src/oracle-intelligence.js";
import { buildQuantumScalpingSignal } from "../src/quantum-scalper-engine.js";
import { getGoldNewsIntelligence, getFallbackGoldCalendar } from "../src/gold-intelligence.js";
import { fetchXausMarketReference } from "../src/xaus-market-data.js";
import { inspectMarketDataQuality, inspectSourceCandleSequence } from "../src/market-data-quality.js";
import { updateRegimeTransitionMemory, readRegimeTransitionPerformance } from "../src/regime-transition-memory.js";
import { buildOracleForecastAlert, shouldSendOracleForecastAlert } from "../src/oracle-forecast-telegram-alerts.js";
import { updateIndependentShadowStrategies } from "../src/independent-shadow-strategies.js";
import { getFalseBreakoutEntryBlock } from "../src/market-phase-entry-gate.js";
import { getReversalConflictBlock } from "../src/reversal-conflict-gate.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workerSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const factorySource = workerSource
  .replace('import { runMultiAgentAnalysis } from "./multi-agent-engine.js";', "")
  .replace('import { evaluateEconomicCalendarGate } from "./economic-calendar-gate.js";', "")
  .replace('import { forecastNextM5 } from "./m5-forecast-engine.js";', "")
  .replace('import { buildDailyMarketVision } from "./daily-market-vision.js";', "")
  .replace('import { updateForecastMemory, readForecastPerformance, readForecastLearningProfile } from "./forecast-memory.js";', "")
  .replace('import { buildOracleForecast, recordOracleSnapshot, readLatestOracleForecast } from "./oracle-engine.js";', "")
  .replace('import { buildLiquidityMap } from "./liquidity-engine.js";', "")
  .replace('import { buildOracleFutureRadar } from "./oracle-future-radar.js";', "")
  .replace('import { buildOracleIntelligence } from "./oracle-intelligence.js";', "")
  .replace('import { buildQuantumScalpingSignal } from "./quantum-scalper-engine.js";', "")
  .replace('import { evaluateDualScenarios } from "./dual-scenario-engine.js";', "")
  .replace('import { buildSniperLearningInsights, filterSniperSamplesByInstrument, normalizeInstrumentCode, selectInstrumentShadowState } from "./sniper-learning-insights.js";', "")
  .replace('import { buildQuantumResearchLedger, buildIndependentShadowJournalLedger } from "./quantum-research-ledger.js";', "")
  .replace('import { updateIndependentShadowStrategies } from "./independent-shadow-strategies.js";', "")
  .replace('import { createMovementStudy, updateMovementStudies, summarizeMovementStudies } from "./price-movement-study.js";', "")
  .replace('import { consumeWorkspaceRateLimitNative } from "./workspace-rate-limit.js";', "")
  .replace('import { writeKVCoalesced } from "./kv-write-coalescer.js";', "")
  .replace('import { CRYPTO_INTERVALS } from "./crypto-intervals.js";', "")
  .replace('import { getFalseBreakoutEntryBlock } from "./market-phase-entry-gate.js";', "")
  .replace('import { getReversalConflictBlock } from "./reversal-conflict-gate.js";', "")
  .replace('import { advancePredatorShadowJournal, convertMidCandlesToSyntheticBid } from "./tradepilot-predator-shadow-journal.js";', "")
  .replace('import { advancePredatorPullbackReclaimJournal } from "./tradepilot-predator-reclaim-forward.js";', "")
  .replace('import { getGoldNewsIntelligence, getFallbackGoldCalendar } from "./gold-intelligence.js";', "")
  .replace('import { fetchXausMarketReference } from "./xaus-market-data.js";', "")
  .replace('import { inspectMarketDataQuality, inspectSourceCandleSequence } from "./market-data-quality.js";', "")
  .replace('import { detectEarlyMomentum, buildEarlyMomentumMessage, measureLiveQuoteImpulse, isGenuinePrecursorAlert, isTelegramMomentumAlert } from "./early-momentum-alerts.js";', "")
  .replace('import { updateRegimeTransitionMemory, readRegimeTransitionPerformance } from "./regime-transition-memory.js";', "")
  .replace('import { resolveEdgeCandleTouch, edgeScoreBucket, buildEdgePerformanceGroup, buildEdgeInstrumentBreakdown } from "./edge-outcome.js";', "")
  .replace('import { buildOracleForecastAlert, shouldSendOracleForecastAlert, buildOracleForecastTelegramMessage } from "./oracle-forecast-telegram-alerts.js";', "")
  .replace('import { writeKVCoalesced } from "./kv-write-coalescer.js";', "")
  .replace('import { storeMt5BridgePayload, readMt5Quote, readMt5Candles, mt5BridgeStatus } from "./mt5-bridge.js";', "")
  .replace("export default {", "const __worker = {");
const engine = new Function("writeKVCoalesced", "updateIndependentShadowStrategies", "createMovementStudy", "updateMovementStudies", "summarizeMovementStudies", "buildSniperLearningInsights", "filterSniperSamplesByInstrument", "normalizeInstrumentCode", "selectInstrumentShadowState", "buildQuantumResearchLedger", "buildIndependentShadowJournalLedger", "evaluateDualScenarios", "resolveEdgeCandleTouch", "calculateEdgeR", "edgeScoreBucket", "buildEdgePerformanceGroup", "buildEdgeInstrumentBreakdown", "runMultiAgentAnalysis", "evaluateEconomicCalendarGate", "forecastNextM5", "buildDailyMarketVision", "updateForecastMemory", "readForecastPerformance", "readForecastLearningProfile", "buildOracleForecast", "recordOracleSnapshot", "readLatestOracleForecast", "buildLiquidityMap", "buildOracleFutureRadar", "buildOracleIntelligence", "buildQuantumScalpingSignal", "getGoldNewsIntelligence", "getFallbackGoldCalendar", "fetchXausMarketReference", "inspectMarketDataQuality", "inspectSourceCandleSequence", "updateRegimeTransitionMemory", "readRegimeTransitionPerformance", "getFalseBreakoutEntryBlock", "getReversalConflictBlock", "advancePredatorPullbackReclaimJournal", factorySource + "; return { evaluateConfiguredBot, validateBotConfig, x10StopPrice, isX10StopTriggered };")(writeKVCoalesced, updateIndependentShadowStrategies, createMovementStudy, updateMovementStudies, summarizeMovementStudies, buildSniperLearningInsights, filterSniperSamplesByInstrument, normalizeInstrumentCode, selectInstrumentShadowState, buildQuantumResearchLedger, buildIndependentShadowJournalLedger, evaluateDualScenarios, resolveEdgeCandleTouch, calculateEdgeR, edgeScoreBucket, buildEdgePerformanceGroup, buildEdgeInstrumentBreakdown, runMultiAgentAnalysis, evaluateEconomicCalendarGate, forecastNextM5, buildDailyMarketVision, updateForecastMemory, readForecastPerformance, readForecastLearningProfile, buildOracleForecast, recordOracleSnapshot, readLatestOracleForecast, buildLiquidityMap, buildOracleFutureRadar, buildOracleIntelligence, buildQuantumScalpingSignal, getGoldNewsIntelligence, getFallbackGoldCalendar, fetchXausMarketReference, inspectMarketDataQuality, inspectSourceCandleSequence, updateRegimeTransitionMemory, readRegimeTransitionPerformance, getFalseBreakoutEntryBlock, getReversalConflictBlock, () => ({ ok: true, state: { strategyVersion: "test", records: [] }, created: 0, open: 0, total: 0, stats: {}, lastEvaluation: null }));

function config(overrides = {}) {
  return engine.validateBotConfig({
    name: "Test Gold",
    symbol: "XAUUSD",
    style: "scalping",
    timeframe: "M5",
    capital: 1000,
    riskPercent: 0.5,
    dailyLossPercent: 2,
    maxPositions: 1,
    indicators: ["EMA 9/21", "MACD", "Structure / liquidité", "ATR 14"],
    direction: "Achats et ventes",
    ...overrides
  });
}

function candles(direction = "up") {
  const now = Date.now();
  const interval = 300000;
  const end = Math.floor(now / interval) * interval;
  const rows = [];
  for (let i = 0; i < 240; i++) {
    const drift = direction === "up" ? i * 0.12 : direction === "down" ? -i * 0.12 : 0;
    const close = 4000 + drift;
    const open = close - (direction === "down" ? -0.04 : 0.04);
    rows.push({
      time: end - (240 - i) * interval,
      open,
      high: Math.max(open, close) + 0.16,
      low: Math.min(open, close) - 0.12,
      close,
      isOpen: false
    });
  }
  if (direction === "up") {
    rows.at(-1).close += 1.2;
    rows.at(-1).high = rows.at(-1).close + 0.1;
  }
  if (direction === "down") {
    rows.at(-1).close -= 1.2;
    rows.at(-1).low = rows.at(-1).close - 0.1;
  }
  return rows;
}

const quote = {
  bid: 4000,
  ask: 4000.2,
  mid: 4000.1,
  spread: 0.2,
  timestamp: new Date().toISOString(),
  quoteAgeSeconds: 1,
  source: "test"
};

test("health exposes D1 and native workspace rate-limit readiness separately from KV", () => {
  const health = workerSource.slice(workerSource.indexOf("async function handleHealth"), workerSource.indexOf("// Diagnostic des bougies"));
  assert.match(health, /d1Configured:\s*Boolean\(env\.DB\)/);
  assert.match(health, /workspaceRateLimitConfigured:\s*Boolean\(env\.UPSTREAM_API_LIMITER/);
  assert.match(health, /workspaceRateLimitMode:\s*"CLOUDFLARE_NATIVE_30_PER_60_SECONDS_PER_WORKSPACE_ROUTE"/);
});

test("cron records its configured confirmation threshold after a Telegram alert", () => {
  const cron = workerSource.slice(workerSource.indexOf("async function scheduledCheck"), workerSource.indexOf("function findSwingPoints"));
  assert.match(cron, /adaptiveMinScore:\s*settings\.minScore/);
  assert.doesNotMatch(cron, /^\s*adaptiveMinScore\s*,/m);
});

test("rejects a strategy with fewer than two directional indicators", () => {
  assert.throws(() => config({ indicators: ["EMA 9/21", "ATR 14"] }), /deux indicateurs directionnels/);
});

test("produces a buy setup from aligned bullish indicators", () => {
  const result = engine.evaluateConfiguredBot(config(), candles("up"), quote);
  assert.equal(result.signal, "ACHAT");
  assert.ok(result.score >= result.threshold);
  assert.ok(result.stopLoss < result.entry);
  assert.ok(result.takeProfit > result.entry);
  assert.equal(result.riskReward, 1.8);
  assert.match(result.execution, /AUCUN ORDRE REEL/);
});

test("produces a sell setup from aligned bearish indicators", () => {
  const result = engine.evaluateConfiguredBot(config(), candles("down"), quote);
  assert.equal(result.signal, "VENTE");
  assert.ok(result.score >= result.threshold);
  assert.ok(Array.isArray(result.indicatorDiagnostics));
  assert.deepEqual(result.indicatorDiagnostics.map(x => x.name), config().indicators);
  assert.ok(result.indicatorDiagnostics.every(x => x.status && x.explanation && x.value));
  assert.ok(result.stopLoss > result.entry);
  assert.ok(result.takeProfit < result.entry);
});

test("ATR only blocks entries when the user selected it as a filter", () => {
  const noAtrFilter = config({
    indicators: ["EMA 9/21", "MACD", "Structure / liquidité"]
  });
  const extremeVolatilityQuote = { ...quote, mid: 1 };
  const withoutAtr = engine.evaluateConfiguredBot(noAtrFilter, candles("up"), extremeVolatilityQuote);
  assert.equal(withoutAtr.signal, "ACHAT");

  const withAtrFilter = engine.evaluateConfiguredBot(config(), candles("up"), extremeVolatilityQuote);
  assert.equal(withAtrFilter.signal, "ATTENDRE");
  assert.equal(withAtrFilter.candidateScores.buy, 0);
});

test("respects a buy-only strategy", () => {
  const result = engine.evaluateConfiguredBot(
    config({ direction: "Achats uniquement" }),
    candles("down"),
    quote
  );
  assert.notEqual(result.signal, "VENTE");
  assert.equal(result.side, null);
});

test("does not invent a direction in a flat market", () => {
  const result = engine.evaluateConfiguredBot(config(), candles("flat"), quote);
  assert.equal(result.signal, "ATTENDRE");
  assert.equal(result.stopLoss, null);
  assert.equal(result.takeProfit, null);
});


test("customer bot pages contain syntactically valid browser scripts", async () => {
  for (const path of ["../public/index.html", "../public/bots.html", "../public/builder.html"]) {
    const html = await readFile(new URL(path, import.meta.url), "utf8");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length > 0, `${path} should contain an inline application script`);
    for (const match of scripts) {
      assert.doesNotThrow(() => new Function(match[1]), `${path} inline script should parse`);
    }
  }
  const sessionSource = await readFile(new URL("../public/session.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new Function(sessionSource), "shared session helper should parse");
});

test("cloud bot lifecycle endpoints are workspace-scoped and read-only for execution", () => {
  assert.match(workerSource, /handleUpdateBot/);
  assert.match(workerSource, /handleSetBotStatus/);
  assert.match(workerSource, /handleDeleteBot/);
  assert.match(workerSource, /handleAnalyzeStoredBot/);
  assert.match(workerSource, /processActiveCustomerBots/);
  assert.match(workerSource, /customerBotsBackground = processActiveCustomerBots/);
  assert.match(workerSource, /last_evaluated_at/);
  assert.match(workerSource, /LIMIT 20/);
  assert.match(workerSource, /WHERE id = \? AND workspace_id = \?/);
  assert.match(workerSource, /liveTrading:\s*false/);
  assert.match(workerSource, /AUCUN ORDRE RÉEL|AUCUN ORDRE REEL/);
});


const security = new Function("consumeWorkspaceRateLimitNative", factorySource + "; return { allowedCorsOrigin, withCors, consumeWorkspaceRateLimit, readBoundedJson };")(consumeWorkspaceRateLimitNative);
test("CORS allows same-origin and explicitly configured origins only", () => {
  const same = new Request("https://tradepilot.example/api/bots", { headers: { Origin: "https://tradepilot.example" } });
  const foreign = new Request("https://tradepilot.example/api/bots", { headers: { Origin: "https://attacker.example" } });
  assert.equal(security.allowedCorsOrigin(same, {}), "https://tradepilot.example");
  assert.equal(security.allowedCorsOrigin(foreign, {}), null);
  const configured = new Request("https://tradepilot.example/api/bots", { headers: { Origin: "https://app.tradepilot.example" } });
  assert.equal(security.allowedCorsOrigin(configured, { CORS_ALLOWED_ORIGINS: "https://app.tradepilot.example" }), "https://app.tradepilot.example");
  assert.equal(security.withCors(new Response("ok"), same, {}).headers.get("access-control-allow-origin"), "https://tradepilot.example");
  assert.equal(security.withCors(new Response("ok"), foreign, {}).headers.get("access-control-allow-origin"), null);
});
test("workspace rate limits use Cloudflare native binding, isolate tenants and fail closed", async () => {
  const counts = new Map();
  const env = { UPSTREAM_API_LIMITER: { async limit({ key }) {
    const count = counts.get(key) || 0;
    counts.set(key, count + 1);
    return { success: count < 2 };
  }}};
  assert.equal((await security.consumeWorkspaceRateLimit(env, "workspace-a", "assistant", 2, 600)).ok, true);
  assert.equal((await security.consumeWorkspaceRateLimit(env, "workspace-a", "assistant", 2, 600)).ok, true);
  const blocked = await security.consumeWorkspaceRateLimit(env, "workspace-a", "assistant", 2, 600);
  assert.equal(blocked.ok, false); assert.equal(blocked.status, 429);
  assert.equal((await security.consumeWorkspaceRateLimit(env, "workspace-b", "assistant", 2, 600)).ok, true);
  assert.equal((await security.consumeWorkspaceRateLimit(env, "workspace-a", "bot_create", 2, 600)).ok, true);
  const unavailable = await security.consumeWorkspaceRateLimit({}, "workspace-a", "assistant", 2, 600);
  assert.equal(unavailable.ok, false); assert.equal(unavailable.status, 503);
  const broken = await security.consumeWorkspaceRateLimit({ UPSTREAM_API_LIMITER: { async limit() { throw new Error("offline"); } } }, "workspace-a", "assistant", 2, 600);
  assert.equal(broken.ok, false); assert.equal(broken.status, 503);
});
test("AI chat and standalone bot analysis require an authenticated workspace", () => {
  const assistant = workerSource.slice(workerSource.indexOf("async function handleAssistantChat"), workerSource.indexOf("async function handleTelegramTest"));
  const botAnalyze = workerSource.slice(workerSource.indexOf("async function handleBotAnalyze"), workerSource.indexOf("async function handleBotMarket"));
  assert.match(assistant, /getAuthenticatedWorkspace\(request, env\)/);
  assert.match(assistant, /consumeWorkspaceRateLimit\(env, access\.workspace\.id/);
  assert.match(botAnalyze, /getAuthenticatedWorkspace\(request, env\)/);
  assert.match(botAnalyze, /consumeWorkspaceRateLimit\(env, access\.workspace\.id/);
});

test("Worker does not emit wildcard CORS", () => {
  assert.doesNotMatch(workerSource, /access-control-allow-origin["']?\s*:\s*["']\\*["']/i);
});

test("customer bot write and stored-analysis endpoints use workspace-scoped limits", () => {
  const names = [
    "handleCreateBot", "handleUpdateBot", "handleSetBotStatus",
    "handleDeleteBot", "handleAnalyzeStoredBot"
  ];
  for (const name of names) {
    const start = workerSource.indexOf("async function " + name);
    assert.notEqual(start, -1, name + " should exist");
    const next = workerSource.indexOf("\nasync function ", start + 1);
    const block = workerSource.slice(start, next < 0 ? workerSource.length : next);
    assert.match(block, /getAuthenticatedWorkspace\(request, env\)/, name + " should authenticate");
    assert.match(block, /workspaceRateLimitResponse\(env, access\.workspace\.id/, name + " should rate-limit its workspace");
  }
});
test("assistant API rejects non-POST requests and bounds request bytes", () => {
  const start = workerSource.indexOf("async function handleAssistantChat");
  const end = workerSource.indexOf("async function handleTelegramTest", start);
  const block = workerSource.slice(start, end);
  assert.match(block, /request\.method !== "POST"/);
  assert.match(block, /MAX_ASSISTANT_REQUEST_BYTES = 256_000/);
});

test("customer bot APIs reject oversized and malformed JSON bodies", async () => {
  const tooLarge = await security.readBoundedJson(new Request("https://tradepilot.example", { method: "POST", body: JSON.stringify({ value: "x".repeat(100) }) }), 20);
  assert.equal(tooLarge.ok, false); assert.equal(tooLarge.status, 413);
  const malformed = await security.readBoundedJson(new Request("https://tradepilot.example", { method: "POST", body: "not-json" }), 100);
  assert.equal(malformed.ok, false); assert.equal(malformed.status, 400);
  const valid = await security.readBoundedJson(new Request("https://tradepilot.example", { method: "POST", body: JSON.stringify({ name: "Test" }) }), 100);
  assert.equal(valid.ok, true); assert.equal(valid.value.name, "Test");
});


const ultra = new Function(factorySource + "; return { applyUltraPrecisionPolicy, ULTRA_PRECISION_POLICY };")();
function ultraCandidate(overrides = {}) {
  return {
    ok: true, signal: "ACHAT", alertLevel: "CONFIRMED", score: 92,
    dataQuality: { M1: { ok: true }, M5: { ok: true }, M15: { ok: true } },
    liveQuote: { quoteAgeSeconds: 2, spread: 0.2 },
    riskChecks: { spreadOK: true, entryTriggerConfirmed: true, structuralPlanConfirmed: true },
    entryQuality: { confirmed: true }, tradePlan: { confirmed: true },
    advancedIntelligence: {
      availableTimeframes: ["M1", "M5", "M15", "H1", "H4", "D1"],
      anticipation: { direction: "HAUSSIER", confluenceIndex: 82, alignedHigherTimeframes: 2 },
      confluence: { status: "CONFLUENCE_FORTE_A_VALIDER", bullish: { score: 84 } }
    },
    reversalGuard: { blockConfirmedAlert: false },
    statisticalValidation: {
      status: "QUALIFIED_HISTORICALLY", resolved: 60, winRate: 75,
      confidence95: { lower: 63.2, upper: 84.1 }
    },
    ...overrides
  };
}

test("Ultra Precision approves only a fully validated, statistically qualified setup", () => {
  const result = ultra.applyUltraPrecisionPolicy(ultraCandidate());
  assert.equal(result.ultraPrecision.approved, true);
  assert.equal(result.alertLevel, "CONFIRMED");
  assert.deepEqual(result.ultraPrecision.blockers, []);
});

test("Ultra Precision blocks a setup without a mature historical sample", () => {
  const result = ultra.applyUltraPrecisionPolicy(ultraCandidate({
    statisticalValidation: { status: "WAITING_FOR_SAMPLE", resolved: 8, confidence95: { lower: null } }
  }));
  assert.equal(result.ultraPrecision.approved, false);
  assert.equal(result.alertLevel, "CONFIRMED");
  assert.equal(result.entryAlertEligible, true);
  assert.ok(result.ultraPrecision.blockers.some(x => x.includes("résultats résolus")));
});

test("Ultra Precision blocks missing higher-timeframe data and opposing confluence", () => {
  const result = ultra.applyUltraPrecisionPolicy(ultraCandidate({
    advancedIntelligence: {
      availableTimeframes: ["M1", "M5", "M15", "H1"],
      anticipation: { direction: "BAISSIER", confluenceIndex: 55, alignedHigherTimeframes: 0 },
      confluence: { status: "CONFLUENCE_FAIBLE", bullish: { score: 30 } }
    }
  }));
  assert.equal(result.ultraPrecision.approved, false);
  assert.ok(result.ultraPrecision.blockers.length >= 5);
});

test("Ultra Precision blocks stale quotes and unconfirmed risk checks", () => {
  const result = ultra.applyUltraPrecisionPolicy(ultraCandidate({
    liveQuote: { quoteAgeSeconds: 180, spread: 0.2 },
    riskChecks: { spreadOK: false, entryTriggerConfirmed: false, structuralPlanConfirmed: false }
  }));
  assert.equal(result.ultraPrecision.approved, false);
  assert.ok(result.ultraPrecision.blockers.some(x => x.includes("trop ancienne")));
  assert.ok(result.ultraPrecision.blockers.some(x => x.includes("Spread non validé")));
});



test("partner webhook validates its secret, payload size and signature before persistence", () => {
  const start = workerSource.indexOf("async function handlePartnerWebhook");
  const end = workerSource.indexOf("\\nasync function handlePartnerDashboard", start);
  const block = workerSource.slice(start, end);
  assert.notEqual(start, -1, "partner webhook handler should exist");
  assert.ok(block.includes("env.VT_PARTNER_WEBHOOK_SECRET"));
  assert.ok(block.includes("rawBytes.byteLength > 8000"));
  assert.ok(block.includes('request.headers.get("x-vt-signature")'));
  assert.ok(block.indexOf("if (!valid)") < block.indexOf("JSON.parse(rawBody)"));
  assert.ok(block.indexOf("if (!valid)") < block.indexOf("INSERT OR IGNORE"));
});

test("partner dashboard requires its server key and performs a full character comparison", () => {
  const start = workerSource.indexOf("async function handlePartnerDashboard");
  const end = workerSource.indexOf("\nasync function ", start + 1);
  const block = workerSource.slice(start, end);
  assert.notEqual(start, -1, "partner dashboard handler should exist");
  assert.ok(block.includes("env.PARTNER_DASHBOARD_KEY"));
  assert.ok(block.includes("x-partner-dashboard-key"));
  assert.ok(block.includes("if (supplied.length !== secret.length)"));
  assert.ok(block.includes("for (let i=0;i<secret.length;i++) mismatch |= secret.charCodeAt(i) ^ supplied.charCodeAt(i)"));
});

test("partner webhook and dashboard routes are explicitly registered on the Worker", () => {
  assert.ok(workerSource.includes('path === "/api/partner/webhook" && request.method === "POST"'));
  assert.ok(workerSource.includes('path === "/api/partner/dashboard" && request.method === "GET"'));
});


const authSecurity = new Function(factorySource + "; return { verifySupabaseAccessToken };" )();
function base64url(value) {
  return Buffer.from(value).toString("base64url");
}
async function makeJwt(privateKey, claims, header = { alg: "RS256", kid: "tradepilot-test-key", typ: "JWT" }) {
  const head = base64url(JSON.stringify(header));
  const body = base64url(JSON.stringify(claims));
  const signingInput = head + "." + body;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(signingInput)
  );
  return signingInput + "." + Buffer.from(signature).toString("base64url");
}

test("Supabase JWT verification accepts a valid signed token and rejects invalid claims", async () => {
  const pair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256"
  }, true, ["sign", "verify"]);
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  publicJwk.kid = "tradepilot-test-key";
  publicJwk.alg = "RS256";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [publicJwk] }), {
    status: 200, headers: { "content-type": "application/json" }
  });
  try {
    const env = { SUPABASE_URL: "https://project.example" };
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: "https://project.example/auth/v1",
      aud: "authenticated",
      sub: "user-a",
      exp: now + 300,
      email: "a@example.test",
      email_confirmed_at: new Date().toISOString()
    };
    const validToken = await makeJwt(pair.privateKey, claims);
    const valid = await authSecurity.verifySupabaseAccessToken(
      new Request("https://tradepilot.example/api/bots", {
        headers: { authorization: "Bearer " + validToken }
      }), env
    );
    assert.equal(valid.ok, true);
    assert.equal(valid.user.subject, "user-a");
    assert.equal(valid.user.emailVerified, true);

    const expiredToken = await makeJwt(pair.privateKey, { ...claims, exp: now - 1 });
    const expired = await authSecurity.verifySupabaseAccessToken(
      new Request("https://tradepilot.example/api/bots", {
        headers: { authorization: "Bearer " + expiredToken }
      }), env
    );
    assert.equal(expired.ok, false);
    assert.equal(expired.status, 401);

    const wrongIssuerToken = await makeJwt(pair.privateKey, { ...claims, iss: "https://attacker.example/auth/v1" });
    const wrongIssuer = await authSecurity.verifySupabaseAccessToken(
      new Request("https://tradepilot.example/api/bots", {
        headers: { authorization: "Bearer " + wrongIssuerToken }
      }), env
    );
    assert.equal(wrongIssuer.ok, false);
    assert.equal(wrongIssuer.status, 401);

    const wrongAudienceToken = await makeJwt(pair.privateKey, { ...claims, aud: "anon" });
    const wrongAudience = await authSecurity.verifySupabaseAccessToken(
      new Request("https://tradepilot.example/api/bots", {
        headers: { authorization: "Bearer " + wrongAudienceToken }
      }), env
    );
    assert.equal(wrongAudience.ok, false);
    assert.equal(wrongAudience.status, 401);

    const unknownKeyToken = await makeJwt(pair.privateKey, claims, {
      alg: "RS256", kid: "attacker-key", typ: "JWT"
    });
    const unknownKey = await authSecurity.verifySupabaseAccessToken(
      new Request("https://tradepilot.example/api/bots", {
        headers: { authorization: "Bearer " + unknownKeyToken }
      }), env
    );
    assert.equal(unknownKey.ok, false);
    assert.equal(unknownKey.status, 401);

    const missingBearer = await authSecurity.verifySupabaseAccessToken(
      new Request("https://tradepilot.example/api/bots"), env
    );
    assert.equal(missingBearer.ok, false);
    assert.equal(missingBearer.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("every customer bot read and mutation is scoped by workspace_id", () => {
  const handlers = [
    ["handleListBots", "workspace_id = ?"],
    ["handleCreateBot", "workspace_id"],
    ["handleUpdateBot", "id = ? AND workspace_id = ?"],
    ["handleSetBotStatus", "id = ? AND workspace_id = ?"],
    ["handleDeleteBot", "id = ? AND workspace_id = ?"],
    ["handleAnalyzeStoredBot", "id = ? AND workspace_id = ?"]
  ];
  for (const [name, requiredScope] of handlers) {
    const start = workerSource.indexOf("async function " + name);
    assert.notEqual(start, -1, name + " must exist");
    const next = workerSource.indexOf("\\nasync function ", start + 1);
    const block = workerSource.slice(start, next < 0 ? workerSource.length : next);
    assert.match(block, /getAuthenticatedWorkspace\(request, env\)/, name + " must authenticate");
    assert.ok(block.includes(requiredScope), name + " must include a workspace predicate/column");
    assert.match(block, /access\.workspace\.id/, name + " must bind the authenticated workspace");
  }
});


test("anonymous public endpoints use Cloudflare-native rate-limit bindings", () => {
  assert.match(workerSource, /async function enforcePublicRateLimit\(request, env, route, tier = "standard"\)/);
  assert.match(workerSource, /env\.PUBLIC_API_LIMITER/);
  assert.match(workerSource, /env\.UPSTREAM_API_LIMITER/);
  assert.match(workerSource, /"RATE_LIMITED"/);
  assert.match(workerSource, /"RATE_LIMIT_UNAVAILABLE"/);
  for (const route of ["/api/bot-market", "/gold", "/calendar", "/analyze", "/scalp", "/api/public-config", "/signal-history"]) {
    assert.ok(workerSource.includes('"' + route + '"'), route + " must be covered by an edge rate limit");
  }
  assert.match(workerSource, /cf-connecting-ip/);
});

test("scheduled cron persists early momentum state even when no alert qualifies", () => {
  const start = workerSource.indexOf("const earlyMomentum = detectEarlyMomentum(signal)");
  const end = workerSource.indexOf("const historyState", start);
  const block = workerSource.slice(start, end);
  assert.ok(block.includes("signal.earlyMomentum = earlyMomentum"));
  assert.ok(block.includes("if (isTelegramMomentumAlert(earlyMomentum, signal))"));
  assert.equal(block.split('await writeKV(env, "last_signal"').length - 1, 1);
  assert.ok(block.lastIndexOf('await writeKV(env, "last_signal"') > block.indexOf("if (isTelegramMomentumAlert(earlyMomentum, signal))"));
});

test("health exposes a runtime fingerprint for the live quote impulse detector", () => {
  const health = workerSource.slice(workerSource.indexOf("async function handleHealth"), workerSource.indexOf("// Diagnostic des bougies"));
  assert.match(health, /id: "telegram-momentum-radar-v2"/);
  assert.match(health, /confirmedImpulseTelegram: true/);
  assert.match(health, /precursorOnlyTelegram: false/);
  assert.match(health, /oracleTelegramCooldownMs: 7200000/);
  assert.match(health, /realOrderExecution: false/);
});

import { detectEarlyMomentum, measureLiveQuoteImpulse } from "../src/early-momentum-alerts.js";

function btcEarlySignal(overrides = {}) {
  return {
    ok: true, instrument: "BTCUSD",
    market: {
      atrM1: 100, trendM1: "BAISSIER", trendM5: "BAISSIER", trendM15: "BAISSIER",
      macdM1: { histogram: -12 }, rsiM1: 39,
      adxM1: { adx: 27, plusDI: 9, minusDI: 31 },
      volatility: "ACCELERATION",
      liveImpulse: { available: true, direction: "BAISSIER", atrMultiple: 1.1 }
    },
    liveQuote: { mid: 64000, spread: 2, quoteAgeSeconds: 2 },
    dataQuality: { M1: { ok: true }, M5: { ok: true }, M15: { ok: true } },
    advancedIntelligence: { anticipation: { direction: "BAISSIER", confluenceIndex: 65 } },
    ...overrides
  };
}

test("BTC bearish early radar detects aligned pressure without authorizing entry", () => {
  const result = detectEarlyMomentum(btcEarlySignal());
  assert.equal(result.direction, "VENTE");
  assert.ok(["PRE_ALERTE", "IMPULSION"].includes(result.level));
  assert.equal(result.entryAllowed, false);
  assert.ok(result.score >= 45);
});

test("early radar fails closed when BTC quote is stale or data quality is invalid", () => {
  const stale = detectEarlyMomentum(btcEarlySignal({
    liveQuote: { mid: 64000, spread: 2, quoteAgeSeconds: 90 }
  }));
  assert.equal(stale.level, "NONE");
  const invalid = detectEarlyMomentum(btcEarlySignal({
    dataQuality: { M1: { ok: false }, M5: { ok: true } }
  }));
  assert.equal(invalid.level, "NONE");
});

test("live impulse uses a fresh completed M1 anchor and ATR normalization", () => {
  const now = Date.now();
  const impulse = measureLiveQuoteImpulse(
    [{ time: now - 60_000, close: 64000 }],
    { mid: 64120, quoteAgeSeconds: 2 }, 100, now
  );
  assert.equal(impulse.available, true);
  assert.equal(impulse.direction, "HAUSSIER");
  assert.equal(impulse.atrMultiple, 1.2);
  const staleAnchor = measureLiveQuoteImpulse(
    [{ time: now - 300_000, close: 64000 }],
    { mid: 64120, quoteAgeSeconds: 2 }, 100, now
  );
  assert.equal(staleAnchor.available, false);
});

test("scheduled cron runs a separate BTC radar and isolates its Telegram cooldown", () => {
  assert.match(workerSource, /async function runCryptoEarlyMomentumRadar\(env\)/);
  assert.match(workerSource, /runCryptoEarlyMomentumRadar\(env\)/);
  assert.match(workerSource, /early_momentum_BTCUSD_/);
  assert.match(workerSource, /buildEarlyMomentumMessage\("BTC\/USD"/);
  assert.match(workerSource, /entryAllowed: false/);
  assert.match(workerSource, /execution: "AUCUN ORDRE REEL"/);
});


test("multi-timeframe reversal precursors can warn before the dominant trend fully flips", () => {
  const result = detectEarlyMomentum(btcEarlySignal({
    market: {
      atrM1: 100, trendM1: "HAUSSIER", trendM5: "HAUSSIER", trendM15: "HAUSSIER",
      macdM1: { histogram: 12 }, rsiM1: 62,
      adxM1: { adx: 27, plusDI: 31, minusDI: 9 },
      volatility: "STABLE",
      liveImpulse: { available: false, direction: "NEUTRE" }
    },
    advancedIntelligence: {
      anticipation: { direction: "HAUSSIER", confluenceIndex: 65 },
      reversal: { details: [
        { timeframe: "M1", active: true, invalidated: false, direction: "BAISSIER",
          stage: "RETOURNEMENT_EN_FORMATION", trendExhaustion: true },
        { timeframe: "M5", active: true, invalidated: false, direction: "BAISSIER",
          stage: "RETOURNEMENT_EN_FORMATION", trendExhaustion: true }
      ] }
    }
  }));
  assert.equal(result.direction, "VENTE");
  assert.equal(result.entryAllowed, false);
  assert.ok(result.score >= 45);
  assert.ok(result.reasons.some(reason => reason.includes("Précurseur de retournement")));
});


test("health and status expose the deployed BTC early-radar build and runtime state", () => {
  assert.match(workerSource, /id: "telegram-momentum-radar-v2"/);
  assert.match(workerSource, /btcEarlyMomentum: true/);
  assert.match(workerSource, /precursorOnlyTelegram: false/);
  assert.match(workerSource, /oracleTelegramCooldownMs: 7200000/);
  assert.match(workerSource, /const btcEarlyMomentumRaw = await readKV\(env, "btc_early_momentum_state"\)/);
  assert.match(workerSource, /btcEarlyMomentumCronRaw/);
  assert.match(workerSource, /btcEarlyMomentum,/);
  assert.match(workerSource, /btcEarlyMomentumCron,/);
  assert.match(workerSource, /realOrderExecution: false/);
});


test("Gold and BTC market analysis start independently in the same cron cycle", () => {
  const cronStart = workerSource.indexOf("async function scheduledCheck(env, ctx)");
  const cronEnd = workerSource.indexOf("\n\nfunction findSwingPoints", cronStart);
  const cron = workerSource.slice(cronStart, cronEnd > cronStart ? cronEnd : undefined);
  const btcStart = cron.indexOf("const btcEarlyMomentumPromise = runCryptoEarlyMomentumRadar(env)");
  const goldStart = cron.indexOf("const goldSignalPromise = getSignal(settings, env, true)");
  assert.ok(btcStart >= 0 && goldStart >= 0);
  assert.ok(Math.abs(btcStart - goldStart) < 1200,
    "BTC and Gold analyses should both be started near the beginning of the cron");
  assert.match(cron, /const goldAnalysis = await goldSignalPromise/);
  assert.match(cron, /goldAnalysisDurationMs/);
});

test("Telegram delivery telemetry records API acceptance and request latency", () => {
  assert.ok(workerSource.includes("const requestStartedAt = Date.now()"));
  assert.ok(workerSource.includes("requestDurationMs: responseReceivedAt - requestStartedAt"));
  assert.ok(workerSource.includes("telegramMessageId: result.result?.message_id"));
  assert.ok(workerSource.includes("Alerte Telegram acceptee par l'API"));
  assert.ok(workerSource.includes("AbortSignal.timeout(10_000)"));
});


test("learning diagnostics API exposes per-instrument adaptation and out-of-sample validation", () => {
  assert.ok(workerSource.includes('/api/market-vision/learning'));
  assert.ok(workerSource.includes('readForecastLearningProfile(env, symbol)'));
  assert.ok(workerSource.includes('readForecastPerformance(env, symbol)'));
  assert.ok(workerSource.includes('eligibleAgents: active.length'));
  assert.ok(workerSource.includes('outOfSample: performance.outOfSample || null'));
  assert.ok(workerSource.includes('liveTrading: false'));
});


test("precursor-only reversal evidence cannot produce a 100/100 impulse alert", () => {
  const result = detectEarlyMomentum(btcEarlySignal({
    market: {
      atrM1: 100, trendM1: "BAISSIER", trendM5: "BAISSIER", trendM15: "BAISSIER",
      macdM1: { histogram: -12 }, rsiM1: 39,
      adxM1: { adx: 27, plusDI: 9, minusDI: 31 },
      volatility: "ACCELERATION",
      liveImpulse: { available: false, direction: "NEUTRE" }
    },
    advancedIntelligence: {
      anticipation: { direction: "BAISSIER", confluenceIndex: 65, leadingEvidence: ["a","b","c"] },
      reversal: { details: [
        { timeframe: "M1", active: true, invalidated: false, direction: "BAISSIER", stage: "PRECURSEUR" },
        { timeframe: "M15", active: true, invalidated: false, direction: "BAISSIER", stage: "PRECURSEUR" }
      ] }
    }
  }));
  assert.equal(result.direction, "VENTE");
  assert.equal(result.level, "PRE_ALERTE");
  assert.ok(result.score <= 59);
  assert.equal(result.hardImpulseConfirmation, false);
  assert.equal(result.confidenceType, "CONFLUENCE_HEURISTIQUE_NON_PROBABILITE");
  assert.ok(result.reasons.some(reason => reason.includes("Plafond de prudence")));
  assert.equal(result.entryAllowed, false);
});

test("early momentum Telegram copy labels its score as heuristic confluence, not probability", async () => {
  const { buildEarlyMomentumMessage } = await import("../src/early-momentum-alerts.js");
  const message = buildEarlyMomentumMessage("XAUUSD", {
    level: "PRE_ALERTE", direction: "VENTE", score: 59, reasons: []
  }, { mid: 3672.69 });
  assert.match(message, /Score de confluence \(pas une probabilité\) : 59\/100/);
});

test("scheduled BTC radar runs Oracle forecasts and deduplicated forecast-first Telegram alerts", () => {
  assert.match(workerSource, /async function runCryptoEarlyMomentumRadar/);
  assert.match(workerSource, /const timeframes = Object\.keys\(TIMEFRAMES\);/);
  assert.match(workerSource, /const forecastAlert = buildOracleForecastAlert\(oracleForecast\);/);
  assert.match(workerSource, /oracle_forecast_telegram_BTCUSD/);
  assert.match(workerSource, /updateForecastMemory\(env, dailyMarketVision, results, "BTCUSD", nextM5Forecast\)/);
});

test("scheduled entry threshold stays at the base technical score while Ultra Precision remains a quality tier", () => {
  const cron = workerSource.slice(workerSource.indexOf("async function scheduledCheck"), workerSource.indexOf("function findSwingPoints"));
  assert.match(cron, /minScore: CONFIG\.MIN_SCORE/);
  assert.match(cron, /minimumScore: settings\.minScore/);
  assert.doesNotMatch(cron, /minScore: ULTRA_PRECISION_POLICY\.minimumScore/);
});


test("X10 virtual BUY stop triggers at five executable price units", () => {
  const position = { direction: "BUY", entryPrice: 3590.25 };
  assert.equal(engine.x10StopPrice(position), 3585.25);
  assert.equal(engine.isX10StopTriggered(position, 3585.26), false);
  assert.equal(engine.isX10StopTriggered(position, 3585.25), true);
});

test("X10 virtual SELL stop triggers at five executable price units", () => {
  const position = { direction: "SELL", entryPrice: 3585.14 };
  assert.equal(engine.x10StopPrice(position), 3590.14);
  assert.equal(engine.isX10StopTriggered(position, 3590.13), false);
  assert.equal(engine.isX10StopTriggered(position, 3590.14), true);
  assert.equal(engine.isX10StopTriggered(position, 3590.19), true);
});

test("X10 virtual stop rejects invalid side or prices", () => {
  assert.equal(engine.x10StopPrice({ direction: "FLAT", entryPrice: 100 }), null);
  assert.equal(engine.isX10StopTriggered({ direction: "FLAT", entryPrice: 100 }, 200), false);
  assert.equal(engine.isX10StopTriggered({ direction: "BUY", entryPrice: 100 }, NaN), false);
});


test("M1 reversal conflict gate ignores a single weak opposing cue", () => {
  assert.equal(getReversalConflictBlock("ACHAT", { bearishScore: 18, sweptHigh: true }, "HAUSSIER"), null);
});

test("M1 reversal conflict gate blocks a multi-cue bearish cluster before EMA trend turns", () => {
  assert.match(getReversalConflictBlock("ACHAT", { bearishScore: 26 }, "HAUSSIER"), /baissier/);
});

test("M1 reversal conflict gate blocks a strong bearish cluster against BUY", () => {
  const reason = getReversalConflictBlock("ACHAT", {
    bearishScore: 31,
    sweptHigh: true,
    bearishEngulfing: true
  }, "BAISSIER");
  assert.match(reason, /baissier/);
});

test("M1 reversal conflict gate blocks a strong bullish cluster against SELL", () => {
  const reason = getReversalConflictBlock("VENTE", {
    bullishScore: 31,
    sweptLow: true,
    bullishEngulfing: true
  }, "HAUSSIER");
  assert.match(reason, /haussier/);
});

test("M1 reversal conflict gate never reverses direction and ignores WAIT", () => {
  assert.equal(getReversalConflictBlock("ATTENDRE", { bearishScore: 50 }, "BAISSIER"), null);
  assert.match(getReversalConflictBlock("ACHAT", { bearishScore: 26 }, "HAUSSIER"), /baissier/);
  assert.match(getReversalConflictBlock("VENTE", { bullishScore: 26 }, "BAISSIER"), /haussier/);
});
