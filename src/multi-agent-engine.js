/**
 * TradePilot Multi-Agent Engine — isolated foundation.
 *
 * This module consumes already-computed TradePilot market analysis.
 * It deliberately does not fetch prices, calculate indicators, send Telegram
 * messages, place orders, or alter the existing live signal engine.
 */

const DEFAULTS = Object.freeze({
  minimumScore: 75,
  maxQuoteAgeSeconds: 60,
  maxSpreadToAtrRatio: 0.3,
  requiredTimeframes: ["M1", "M5", "M15"]
});

const finite = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function blocked(reason, details = {}) {
  return { approved: false, status: "BLOCKED", reasons: [reason], ...details };
}

/**
 * Agent 1 — Scanner.
 * Checks whether the upstream market snapshot is sufficiently complete/fresh.
 */
export function scannerAgent(snapshot, options = {}) {
  const config = { ...DEFAULTS, ...options };
  if (!snapshot || typeof snapshot !== "object") return blocked("Analyse de marché absente.");
  if (!snapshot.symbol || typeof snapshot.symbol !== "string") return blocked("Instrument non renseigné.");
  if (!snapshot.timeframes || typeof snapshot.timeframes !== "object") return blocked("Données multi-timeframes absentes.");

  const missing = config.requiredTimeframes.filter(tf => {
    const frame = snapshot.timeframes[tf];
    return !frame || frame.ok !== true || frame.dataQuality?.ok === false;
  });
  if (missing.length) return blocked("Timeframes requis absents ou invalides.", { missingTimeframes: missing });

  const quoteAge = Number(snapshot.liveQuote?.quoteAgeSeconds);
  if (!finite(quoteAge) || quoteAge < 0 || quoteAge > config.maxQuoteAgeSeconds) {
    return blocked("Cotations absentes ou trop anciennes.", { quoteAgeSeconds: finite(quoteAge) ? quoteAge : null });
  }

  return { approved: true, status: "READY", reasons: [], symbol: snapshot.symbol };
}

/**
 * Agent 2 — Analyst.
 * Reads the existing engine's scores and directional evidence; it does not
 * recalculate indicators or invent missing evidence.
 */
export function analystAgent(snapshot) {
  const analysis = snapshot?.analysis || {};
  const direction = String(analysis.direction || analysis.signal || "").toUpperCase();
  const normalizedDirection = ["BUY", "ACHAT", "HAUSSIER"].includes(direction) ? "BUY"
    : ["SELL", "VENTE", "BAISSIER"].includes(direction) ? "SELL" : "NEUTRAL";
  const score = finite(analysis.score) ? clamp(Number(analysis.score), 0, 100) : null;
  const coreConfirmed = analysis.alertLevel === "CONFIRMED";
  const aligned = finite(analysis.alignedHigherTimeframes)
    ? Math.max(0, Number(analysis.alignedHigherTimeframes)) : null;
  const evidence = Array.isArray(analysis.evidence) ? analysis.evidence.filter(item => typeof item === "string") : [];

  return {
    status: score === null || normalizedDirection === "NEUTRAL" || !coreConfirmed ? "INSUFFICIENT" : "ANALYZED",
    coreConfirmed,
    direction: normalizedDirection,
    score,
    alignedHigherTimeframes: aligned,
    evidence
  };
}

/**
 * Agent 3 — Brain.
 * Produces an explainable consensus score from upstream, explicit evidence.
 */
export function brainAgent(analysis, options = {}) {
  const minimumScore = Number.isFinite(Number(options.minimumScore))
    ? clamp(Number(options.minimumScore), 0, 100) : DEFAULTS.minimumScore;
  if (!analysis || analysis.status !== "ANALYZED" || analysis.score === null) {
    return { status: "NO_CONSENSUS", direction: "NEUTRAL", consensusScore: 0, reasons: ["Analyse directionnelle insuffisante."] };
  }
  const aligned = analysis.alignedHigherTimeframes;
  const alignmentBonus = aligned === null ? 0 : clamp(aligned, 0, 4) * 2;
  const consensusScore = Math.round(clamp(analysis.score + alignmentBonus, 0, 100));
  const reasons = [];
  if (analysis.score < minimumScore) reasons.push("Score inférieur au seuil de consensus.");
  if (aligned === null) reasons.push("Alignement des timeframes supérieurs non renseigné.");
  else if (aligned < 1) reasons.push("Aucune unité supérieure ne confirme le scénario.");
  return {
    status: reasons.length ? "NO_CONSENSUS" : "CONSENSUS",
    direction: analysis.direction,
    consensusScore,
    reasons,
    evidence: analysis.evidence
  };
}

/**
 * Agent 4 — Risk.
 * Fail-closed gate. No order execution is possible from this module.
 */
export function riskAgent(snapshot, scanner, options = {}) {
  const config = { ...DEFAULTS, ...options };
  const reasons = [];
  if (!scanner?.approved) reasons.push("Scanner non validé.");
  if (snapshot?.riskChecks?.spreadOK !== true) reasons.push("Spread non validé.");
  if (snapshot?.riskChecks?.entryTriggerConfirmed !== true) reasons.push("Déclencheur d'entrée non confirmé.");
  if (snapshot?.riskChecks?.structuralPlanConfirmed !== true) reasons.push("Plan de trade structurel non confirmé.");
  if (snapshot?.tradePlan?.confirmed !== true) reasons.push("Plan de trade non confirmé.");

  const suppliedRatio = snapshot?.riskChecks?.spreadToATR;
  const spread = Number(snapshot?.liveQuote?.spread);
  const atr = Number(snapshot?.analysis?.atr);
  const spreadToAtrRatio = finite(suppliedRatio) ? Number(suppliedRatio)
    : finite(spread) && spread >= 0 && finite(atr) && atr > 0 ? spread / atr : null;
  if (!finite(spreadToAtrRatio) || spreadToAtrRatio < 0) {
    reasons.push("Données de spread ou ATR indisponibles.");
  } else if (spreadToAtrRatio > config.maxSpreadToAtrRatio) {
    reasons.push("Spread excessif par rapport à l'ATR.");
  }

  return {
    approved: reasons.length === 0,
    status: reasons.length === 0 ? "APPROVED" : "BLOCKED",
    reasons,
    execution: "SIGNALS_ONLY",
    liveTrading: false
  };
}

/**
 * Agent 5 — Signal Engine.
 * Emits a signal recommendation only. This function never places orders.
 */
export function signalEngineAgent(brain, risk, options = {}) {
  const minimumScore = Number.isFinite(Number(options.minimumScore))
    ? clamp(Number(options.minimumScore), 0, 100) : DEFAULTS.minimumScore;
  if (!risk?.approved || brain?.status !== "CONSENSUS" || brain.consensusScore < minimumScore) {
    return {
      status: "WAIT",
      signal: null,
      confirmed: false,
      reasons: [...(brain?.reasons || []), ...(risk?.reasons || [])],
      execution: "AUCUN ORDRE REEL",
      liveTrading: false
    };
  }
  const signal = brain.direction === "BUY" ? "ACHAT MAINTENANT"
    : brain.direction === "SELL" ? "VENTE MAINTENANT" : null;
  if (!signal) {
    return { status: "WAIT", signal: null, confirmed: false, reasons: ["Direction non exploitable."], execution: "AUCUN ORDRE REEL", liveTrading: false };
  }
  return {
    status: "CONFIRMED",
    signal,
    confirmed: true,
    score: brain.consensusScore,
    reasons: [],
    execution: "AUCUN ORDRE REEL",
    liveTrading: false
  };
}

/**
 * Runs the five agents in order and returns a trace suitable for audit/UI.
 * This is intentionally not wired into the production Worker yet.
 */
export function runMultiAgentAnalysis(snapshot, options = {}) {
  const scanner = scannerAgent(snapshot, options);
  const analyst = scanner.approved ? analystAgent(snapshot) : {
    status: "SKIPPED", direction: "NEUTRAL", score: null, evidence: []
  };
  const brain = brainAgent(analyst, options);
  const risk = riskAgent(snapshot, scanner, options);
  const signal = signalEngineAgent(brain, risk, options);
  return {
    ok: true,
    symbol: snapshot?.symbol || null,
    agents: { scanner, analyst, brain, risk, signal },
    signal: signal.signal,
    status: signal.status,
    execution: "AUCUN ORDRE REEL",
    liveTrading: false
  };
}
