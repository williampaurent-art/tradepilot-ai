const DIRECTIONS = new Set(["ACHAT", "VENTE"]);

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

export function scannerAgent(market = {}, limits = {}) {
  const blockers = [];
  const maxQuoteAgeSeconds = finite(limits.maxQuoteAgeSeconds) ? limits.maxQuoteAgeSeconds : 60;
  const quoteAgeSeconds = market.quoteAgeSeconds;
  if (market.dataAvailable !== true) blockers.push("MARKET_DATA_UNAVAILABLE");
  if (!finite(market.candleCount) || market.candleCount < 1) blockers.push("NO_CLOSED_CANDLES");
  if (!finite(quoteAgeSeconds) || quoteAgeSeconds < 0 || quoteAgeSeconds > maxQuoteAgeSeconds) {
    blockers.push("STALE_OR_UNKNOWN_QUOTE");
  }
  if (market.marketOpen === false) blockers.push("MARKET_CLOSED");
  return {
    agent: "SCANNER",
    status: blockers.length ? "BLOCKED" : "READY",
    symbol: typeof market.symbol === "string" ? market.symbol : "UNKNOWN",
    timeframes: Array.isArray(market.timeframes) ? market.timeframes : [],
    quoteAgeSeconds: finite(quoteAgeSeconds) ? quoteAgeSeconds : null,
    blockers
  };
}

export function analystAgent(analysis = {}) {
  const blockers = [];
  const direction = DIRECTIONS.has(analysis.signal) ? analysis.signal : null;
  if (!direction) blockers.push("NO_ACTIONABLE_DIRECTION");
  if (analysis.alertLevel !== "CONFIRMED") blockers.push("CORE_ENGINE_NOT_CONFIRMED");
  if (!finite(analysis.score)) blockers.push("SCORE_UNAVAILABLE");
  const sourceBlockers = Array.isArray(analysis.confirmationBlockers) ? analysis.confirmationBlockers : [];
  if (sourceBlockers.length) blockers.push("CORE_ENGINE_HAS_CONFIRMATION_BLOCKERS");
  return {
    agent: "ANALYST",
    status: blockers.length ? "BLOCKED" : "READY",
    direction,
    score: finite(analysis.score) ? analysis.score : null,
    regime: analysis.riskChecks?.marketRegime || analysis.marketRegime || "UNKNOWN",
    evidence: {
      alertLevel: analysis.alertLevel || "UNKNOWN",
      entryTriggerConfirmed: analysis.riskChecks?.entryTriggerConfirmed === true,
      structuralPlanConfirmed: analysis.riskChecks?.structuralPlanConfirmed === true
    },
    sourceBlockers,
    blockers
  };
}

export function brainAgent(scanner, analyst) {
  const blockers = [];
  if (scanner?.status !== "READY") blockers.push("SCANNER_NOT_READY");
  if (analyst?.status !== "READY") blockers.push("ANALYST_NOT_READY");
  if (!analyst?.direction) blockers.push("DIRECTION_NOT_ESTABLISHED");
  return {
    agent: "BRAIN",
    status: blockers.length ? "BLOCKED" : "READY",
    consensus: blockers.length === 0,
    direction: blockers.length === 0 ? analyst.direction : null,
    participatingAgents: ["SCANNER", "ANALYST"],
    blockers
  };
}

export function riskAgent({ market = {}, analysis = {}, scanner, analyst, brain } = {}, limits = {}) {
  const blockers = [];
  const spreadToAtr = analysis.riskChecks?.spreadToATR;
  const maxSpreadToAtr = finite(limits.maxSpreadToATR) ? limits.maxSpreadToATR : 0.30;
  if (scanner?.status !== "READY") blockers.push("MARKET_DATA_CHECK_FAILED");
  if (analyst?.status !== "READY" || brain?.consensus !== true) blockers.push("ANALYSIS_CONSENSUS_MISSING");
  if (!finite(spreadToAtr) || spreadToAtr > maxSpreadToAtr) blockers.push("SPREAD_TO_ATR_LIMIT_FAILED");
  if (analysis.riskChecks?.spreadOK !== true) blockers.push("CORE_SPREAD_CHECK_FAILED");
  if (analysis.riskChecks?.entryTriggerConfirmed !== true) blockers.push("ENTRY_TRIGGER_NOT_CONFIRMED");
  if (analysis.riskChecks?.structuralPlanConfirmed !== true) blockers.push("STRUCTURAL_PLAN_NOT_CONFIRMED");
  if (Array.isArray(analysis.confirmationBlockers) && analysis.confirmationBlockers.length) {
    blockers.push("CORE_CONFIRMATION_BLOCKERS_PRESENT");
  }
  if (market.liveTrading === true) blockers.push("LIVE_TRADING_MUST_REMAIN_DISABLED");
  return {
    agent: "RISK",
    status: blockers.length ? "BLOCKED" : "READY",
    liveTradingAllowed: false,
    orderExecutionAllowed: false,
    spreadToAtr: finite(spreadToAtr) ? spreadToAtr : null,
    maxSpreadToAtr,
    blockers: unique(blockers)
  };
}

export function signalEngineAgent({ scanner, analyst, brain, risk } = {}) {
  const approved = scanner?.status === "READY" &&
    analyst?.status === "READY" &&
    brain?.consensus === true &&
    risk?.status === "READY";
  return {
    agent: "SIGNAL_ENGINE",
    status: approved ? "READY_FOR_MANUAL_REVIEW" : "NO_SIGNAL",
    signal: approved ? analyst.direction : "ATTENDRE",
    score: approved ? analyst.score : null,
    execution: "MANUAL_ONLY",
    orderSent: false,
    liveTrading: false,
    blockers: unique([
      ...(scanner?.blockers || []),
      ...(analyst?.blockers || []),
      ...(brain?.blockers || []),
      ...(risk?.blockers || [])
    ])
  };
}

export function runMultiAgentAssessment(input = {}, limits = {}) {
  const scanner = scannerAgent(input.market, limits);
  const analyst = analystAgent(input.analysis);
  const brain = brainAgent(scanner, analyst);
  const risk = riskAgent({ ...input, scanner, analyst, brain }, limits);
  const signalEngine = signalEngineAgent({ scanner, analyst, brain, risk });
  return {
    version: "multi-agent-foundation-v1",
    mode: "ADVISORY_ONLY",
    agents: { scanner, analyst, brain, risk, signalEngine },
    final: signalEngine
  };
}
