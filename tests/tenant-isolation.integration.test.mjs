import { resolveEdgeCandleTouch, calculateEdgeR, edgeScoreBucket, buildEdgePerformanceGroup, buildEdgeInstrumentBreakdown } from "../src/edge-outcome.js";
import { evaluateDualScenarios } from "../src/dual-scenario-engine.js";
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
import { isGenuinePrecursorAlert } from "../src/early-momentum-alerts.js";
import { buildSniperLearningInsights, filterSniperSamplesByInstrument, normalizeInstrumentCode, selectInstrumentShadowState } from "../src/sniper-learning-insights.js";
import { buildQuantumResearchLedger, buildIndependentShadowJournalLedger } from "../src/quantum-research-ledger.js";
import { createMovementStudy, updateMovementStudies, summarizeMovementStudies } from "../src/price-movement-study.js";
import { consumeWorkspaceRateLimitNative } from "../src/workspace-rate-limit.js";
import { writeKVCoalesced } from "../src/kv-write-coalescer.js";
import { updateIndependentShadowStrategies } from "../src/independent-shadow-strategies.js";
import { getFalseBreakoutEntryBlock } from "../src/market-phase-entry-gate.js";
import { getReversalConflictBlock } from "../src/reversal-conflict-gate.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const workerSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const workerFactorySource = workerSource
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
  .replace('import { getGoldNewsIntelligence, getFallbackGoldCalendar } from "./gold-intelligence.js";', "")
  .replace('import { fetchXausMarketReference } from "./xaus-market-data.js";', "")
  .replace('import { inspectMarketDataQuality, inspectSourceCandleSequence } from "./market-data-quality.js";', "")
  .replace('import { detectEarlyMomentum, buildEarlyMomentumMessage, measureLiveQuoteImpulse, isGenuinePrecursorAlert, isTelegramMomentumAlert } from "./early-momentum-alerts.js";', "")
  .replace('import { updateRegimeTransitionMemory, readRegimeTransitionPerformance } from "./regime-transition-memory.js";', "")
  .replace('import { resolveEdgeCandleTouch, edgeScoreBucket, buildEdgePerformanceGroup, buildEdgeInstrumentBreakdown } from "./edge-outcome.js";', "")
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
  .replace('import { buildOracleForecastAlert, shouldSendOracleForecastAlert, buildOracleForecastTelegramMessage } from "./oracle-forecast-telegram-alerts.js";', "")
  .replace('import { writeKVCoalesced } from "./kv-write-coalescer.js";', "")
  .replace('import { storeMt5BridgePayload, readMt5Quote, readMt5Candles, mt5BridgeStatus } from "./mt5-bridge.js";', "")
  .replace("export default {", "const __worker = {");
const worker = new Function("writeKVCoalesced", "consumeWorkspaceRateLimitNative", "updateIndependentShadowStrategies", "evaluateDualScenarios", "resolveEdgeCandleTouch", "calculateEdgeR", "edgeScoreBucket", "buildEdgePerformanceGroup", "buildEdgeInstrumentBreakdown", "isGenuinePrecursorAlert", "runMultiAgentAnalysis", "evaluateEconomicCalendarGate", "forecastNextM5", "buildDailyMarketVision", "updateForecastMemory", "readForecastPerformance", "readForecastLearningProfile", "buildOracleForecast", "recordOracleSnapshot", "readLatestOracleForecast", "buildLiquidityMap", "buildOracleFutureRadar", "buildOracleIntelligence", "buildQuantumScalpingSignal", "getGoldNewsIntelligence", "getFallbackGoldCalendar", "fetchXausMarketReference", "inspectMarketDataQuality", "inspectSourceCandleSequence", "updateRegimeTransitionMemory", "readRegimeTransitionPerformance", "buildSniperLearningInsights", "filterSniperSamplesByInstrument", "normalizeInstrumentCode", "selectInstrumentShadowState", "buildQuantumResearchLedger", "buildIndependentShadowJournalLedger", "createMovementStudy", "updateMovementStudies", "summarizeMovementStudies", "getFalseBreakoutEntryBlock", "getReversalConflictBlock", "advancePredatorPullbackReclaimJournal", workerFactorySource + "; return __worker;")(writeKVCoalesced, consumeWorkspaceRateLimitNative, updateIndependentShadowStrategies, evaluateDualScenarios, resolveEdgeCandleTouch, calculateEdgeR, edgeScoreBucket, buildEdgePerformanceGroup, buildEdgeInstrumentBreakdown, isGenuinePrecursorAlert, runMultiAgentAnalysis, evaluateEconomicCalendarGate, forecastNextM5, buildDailyMarketVision, updateForecastMemory, readForecastPerformance, readForecastLearningProfile, buildOracleForecast, recordOracleSnapshot, readLatestOracleForecast, buildLiquidityMap, buildOracleFutureRadar, buildOracleIntelligence, buildQuantumScalpingSignal, getGoldNewsIntelligence, getFallbackGoldCalendar, fetchXausMarketReference, inspectMarketDataQuality, inspectSourceCandleSequence, updateRegimeTransitionMemory, readRegimeTransitionPerformance, buildSniperLearningInsights, filterSniperSamplesByInstrument, normalizeInstrumentCode, selectInstrumentShadowState, buildQuantumResearchLedger, buildIndependentShadowJournalLedger, createMovementStudy, updateMovementStudies, summarizeMovementStudies, getFalseBreakoutEntryBlock, getReversalConflictBlock, () => ({ ok: true, state: { strategyVersion: "test", records: [] }, created: 0, open: 0, total: 0, stats: {}, lastEvaluation: null }));

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

async function makeJwt(privateKey, subject, now) {
  const header = base64url(JSON.stringify({ alg: "RS256", kid: "tenant-isolation-test", typ: "JWT" }));
  const claims = base64url(JSON.stringify({
    iss: "https://tradepilot-test.supabase.co/auth/v1",
    aud: "authenticated",
    sub: subject,
    exp: now + 300,
    email: subject + "@example.test",
    email_confirmed_at: new Date().toISOString()
  }));
  const signingInput = header + "." + claims;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(signingInput)
  );
  return signingInput + "." + Buffer.from(signature).toString("base64url");
}

function d1FromSqlite(db) {
  return {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() {
          return db.prepare(sql).get(...values) ?? null;
        },
        async all() {
          return { results: db.prepare(sql).all(...values) };
        },
        async run() {
          const result = db.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid || 0) } };
        }
      };
    }
  };
}

test("D1 migrations apply and authenticated customers cannot read or mutate another workspace", async () => {
  const db = new DatabaseSync(":memory:");
  const originalFetch = globalThis.fetch;
  const keyPair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256"
  }, true, ["sign", "verify"]);
  const publicJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  publicJwk.kid = "tenant-isolation-test";
  publicJwk.alg = "RS256";

  try {
    for (const name of [
      "0001_saas_core.sql",
      "0002_customer_bots.sql",
      "0003_bot_cron_rotation.sql",
      "0004_client_portal.sql",
      "0005_broker_promotions.sql",
      "0006_partner_conversions.sql",
      "0007_market_vision_memory.sql",
      "0008_forecast_horizons.sql",
      "0009_agent_performance.sql",
      "0010_oracle_24h_horizon.sql",
      "0010_oracle_snapshots.sql",
      "0011_forecast_expiration_lifecycle.sql",
    ]) {
      const sql = await readFile(new URL("../migrations/" + name, import.meta.url), "utf8");
      db.exec(sql);
    }

    // Keep the tenant-isolation integration test aligned with the complete production schema.
    for (const table of [
      "market_vision_horizon_outcomes_v2",
      "market_vision_agent_outcomes_v2",
      "oracle_forecast_snapshots",
      "market_vision_forecast_expirations",
    ]) {
      const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      assert.ok(row, "Expected latest D1 migration to create " + table);
    }

    globalThis.fetch = async () => new Response(JSON.stringify({ keys: [publicJwk] }), {
      status: 200, headers: { "content-type": "application/json" }
    });

    const values = new Map();
    const env = {
      SUPABASE_URL: "https://tradepilot-test.supabase.co",
      DB: d1FromSqlite(db),
      UPSTREAM_API_LIMITER: { async limit() { return { success: true }; } },
      TP_STATE: {
        async get(key) { return values.get(key) ?? null; },
        async put(key, value) { values.set(key, value); }
      }
    };
    const now = Math.floor(Date.now() / 1000);
    const tokenA = await makeJwt(keyPair.privateKey, "tenant-a", now);
    const tokenB = await makeJwt(keyPair.privateKey, "tenant-b", now);

    async function request(path, token, method = "GET", body) {
      const headers = { authorization: "Bearer " + token };
      if (body !== undefined) headers["content-type"] = "application/json";
      return worker.fetch(new Request("https://tradepilot.test" + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body)
      }), env);
    }

    const accountAResponse = await request("/api/bots", tokenA);
    const accountBResponse = await request("/api/bots", tokenB);
    assert.equal(accountAResponse.status, 200);
    assert.equal(accountBResponse.status, 200);
    const accountA = await accountAResponse.json();
    const accountB = await accountBResponse.json();
    assert.notEqual(accountA.workspace.id, accountB.workspace.id);

    const userA = db.prepare("SELECT id FROM users WHERE auth_subject = ?").get("tenant-a");
    const userB = db.prepare("SELECT id FROM users WHERE auth_subject = ?").get("tenant-b");
    db.prepare("INSERT INTO trading_bots (id,workspace_id,created_by_user_id,name,instrument,timeframe,style,status,strategy_json) VALUES (?,?,?,?,?,?,?,?,?)")
      .run("bot-tenant-a", accountA.workspace.id, userA.id, "Bot A", "XAUUSD", "M5", "scalping", "active", JSON.stringify({ name: "Bot A" }));
    db.prepare("INSERT INTO trading_bots (id,workspace_id,created_by_user_id,name,instrument,timeframe,style,status,strategy_json) VALUES (?,?,?,?,?,?,?,?,?)")
      .run("bot-tenant-b", accountB.workspace.id, userB.id, "Bot B", "XAUUSD", "M5", "scalping", "active", JSON.stringify({ name: "Bot B" }));
    db.prepare("INSERT INTO bot_signal_events (id,bot_id,workspace_id,instrument,side,timeframe,entry,market_timestamp) VALUES (?,?,?,?,?,?,?,?)")
      .run("signal-tenant-b", "bot-tenant-b", accountB.workspace.id, "XAUUSD", "ACHAT", "M5", 4000, new Date().toISOString());

    const listA = await (await request("/api/bots", tokenA)).json();
    const listB = await (await request("/api/bots", tokenB)).json();
    assert.deepEqual(listA.bots.map(bot => bot.id), ["bot-tenant-a"]);
    assert.deepEqual(listB.bots.map(bot => bot.id), ["bot-tenant-b"]);

    const foreignSignals = await request("/api/bots/bot-tenant-b/signals", tokenA);
    assert.equal(foreignSignals.status, 404);
    const ownSignals = await request("/api/bots/bot-tenant-b/signals", tokenB);
    assert.equal(ownSignals.status, 200);
    assert.equal((await ownSignals.json()).signals.length, 1);

    const foreignStatus = await request("/api/bots/bot-tenant-b/status", tokenA, "POST", { status: "paused" });
    assert.equal(foreignStatus.status, 404);
    assert.equal(db.prepare("SELECT status FROM trading_bots WHERE id = ?").get("bot-tenant-b").status, "active");

    const foreignDelete = await request("/api/bots/bot-tenant-b/delete", tokenA, "POST");
    assert.equal(foreignDelete.status, 404);
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM trading_bots WHERE id = ?").get("bot-tenant-b").total, 1);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});
