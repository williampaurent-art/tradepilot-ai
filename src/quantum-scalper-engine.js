/**
 * TradePilot Quantum Scalper — deterministic, explainable signal research layer.
 *
 * Consumes validated market-analysis frames. It does not fetch prices, send
 * Telegram messages, place orders, or claim calibrated win probabilities.
 * All prices/ATR values remain in the instrument's quoted price units.
 */
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = value => typeof value === "number" && Number.isFinite(value);
const round = (value, digits = 5) => Number(value.toFixed(digits));
const directionSign = value => /HAUSSIER|BULL|BUY|LONG/i.test(String(value || "")) ? 1
  : /BAISSIER|BEAR|SELL|SHORT/i.test(String(value || "")) ? -1 : 0;

const DEFAULTS = Object.freeze({
  minimumSetupScore: 62,
  maxQuoteAgeSeconds: 60,
  maxSpreadToAtrRatio: 0.2,
  minimumRewardRisk: 1.2,
  maximumRewardRisk: 1.8,
  stopAtrMultiple: 1.1,
  minimumStopAtrMultiple: 0.75,
  maximumStopAtrMultiple: 1.8,
  alertCooldownMinutes: 6,
  fixedXauDistance: 5,
  targetProbabilityPct: 98,
  minimumCalibrationSample: 100,
  requiredTimeframes: ["M1", "M5", "M15", "H1"]
});

function getFrame(results, timeframe) {
  const item = (results || []).find(row => row?.timeframe === timeframe);
  if (item?.ok !== true || item.analysis?.dataQuality?.ok !== true) return null;
  if (!Array.isArray(item.analysis.candles) || item.analysis.candles.length < 20) return null;
  return item.analysis;
}
function frameDirection(frame) {
  return directionSign(frame?.trend?.direction || frame?.trend?.bias);
}
function familyVote(name, score, evidence) {
  return { name, score: clamp(Math.round(score), -100, 100), evidence: evidence.slice(0, 5) };
}
function trendFamily(frames) {
  const rows = [["M15", frames.M15, 1.5], ["H1", frames.H1, 1], ["M5", frames.M5, 1.25]];
  let total = 0, weight = 0;
  const evidence = [];
  for (const [tf, frame, w] of rows) {
    const sign = frameDirection(frame);
    if (!frame || !sign) continue;
    total += sign * w;
    weight += w;
    evidence.push(tf + " trend " + (sign > 0 ? "haussière" : "baissière"));
  }
  return familyVote("TREND_CONTEXT", weight ? total / weight * 100 : 0, evidence);
}
function momentumFamily(frames) {
  let total = 0, weight = 0;
  const evidence = [];
  for (const [tf, w] of [["M1", 1], ["M5", 1.5], ["M15", 1]]) {
    const frame = frames[tf];
    if (!frame) continue;
    const ind = frame.indicators || {};
    let score = 0, available = 0;
    const rsi = ind.rsi14;
    if (finite(rsi)) {
      score += clamp((rsi - 50) / 25, -1, 1) * 35;
      available++;
      if (rsi >= 55) evidence.push(tf + " RSI " + rsi.toFixed(1) + " orienté acheteurs");
      if (rsi <= 45) evidence.push(tf + " RSI " + rsi.toFixed(1) + " orienté vendeurs");
    }
    const hist = ind.macd?.histogram;
    if (finite(hist)) {
      score += (hist > 0 ? 1 : hist < 0 ? -1 : 0) * 30;
      available++;
      if (hist !== 0) evidence.push(tf + " MACD histogramme " + (hist > 0 ? "positif" : "négatif"));
    }
    const plus = ind.plusDI, minus = ind.minusDI;
    if (finite(plus) && finite(minus)) {
      score += clamp((plus - minus) / 20, -1, 1) * 35;
      available++;
      if (Math.abs(plus - minus) >= 5) evidence.push(tf + " pression DMI " + (plus > minus ? "acheteuse" : "vendeuse"));
    }
    if (available) {
      total += (score / available) * w;
      weight += w;
    }
  }
  return familyVote("MOMENTUM", weight ? total / weight : 0, evidence);
}
function structureFamily(frames) {
  let total = 0, weight = 0;
  const evidence = [];
  for (const [tf, w] of [["M1", 1], ["M5", 1.5], ["M15", 1]]) {
    const frame = frames[tf];
    if (!frame) continue;
    const structure = frame.structure || {};
    const liquidity = frame.liquidity || {};
    const reversal = frame.reversalSignals || {};
    let score = 0, available = false;
    const bos = String(structure.bos || "");
    const choch = String(structure.choch || "");
    if (/HAUSSIER/.test(bos) || /HAUSSIER/.test(choch)) {
      score += 55; available = true; evidence.push(tf + " structure haussière BOS/CHOCH");
    }
    if (/BAISSIER/.test(bos) || /BAISSIER/.test(choch)) {
      score -= 55; available = true; evidence.push(tf + " structure baissière BOS/CHOCH");
    }
    const sweep = String(liquidity.sweep || "");
    if (/LOW|BAS|SELL.SIDE/i.test(sweep)) {
      score += 25; available = true; evidence.push(tf + " balayage des plus bas");
    }
    if (/HIGH|HAUT|BUY.SIDE/i.test(sweep)) {
      score -= 25; available = true; evidence.push(tf + " balayage des plus hauts");
    }
    const reversalSign = directionSign(reversal.direction);
    if (reversalSign && /CONFIRM|RETOURNEMENT|REINTEGRATION/i.test(String(reversal.stage || ""))) {
      score += reversalSign * 20; available = true;
      evidence.push(tf + " retournement " + (reversalSign > 0 ? "haussier" : "baissier") + " observé");
    }
    if (available) {
      total += clamp(score, -100, 100) * w;
      weight += w;
    }
  }
  return familyVote("STRUCTURE_LIQUIDITY", weight ? total / weight : 0, evidence);
}
function quoteGuard(quote, marketOpen, m5, options) {
  const reasons = [];
  const age = quote?.quoteAgeSeconds;
  const bid = quote?.bid, ask = quote?.ask, atr = m5?.indicators?.atr14;
  if (marketOpen !== true || quote?.marketState === "closed") reasons.push("Marché non confirmé ouvert.");
  if (!finite(age) || age < 0 || age > options.maxQuoteAgeSeconds) reasons.push("Cotation absente ou trop ancienne.");
  if (!finite(bid) || !finite(ask) || bid <= 0 || ask < bid) reasons.push("Bid/Ask invalides ou indisponibles.");
  if (!finite(atr) || atr <= 0) reasons.push("ATR(14) M5 absent ou invalide.");
  const spread = finite(bid) && finite(ask) && ask >= bid ? ask - bid : null;
  const spreadToAtr = finite(spread) && finite(atr) && atr > 0 ? spread / atr : null;
  if (!finite(spreadToAtr)) reasons.push("Ratio spread/ATR non calculable.");
  else if (spreadToAtr > options.maxSpreadToAtrRatio) reasons.push("Spread trop élevé par rapport à l'ATR.");
  return { ok: reasons.length === 0, reasons, spread, spreadToAtr, atr };
}
function adaptiveTradePlan({ direction, quote, frames, setupScore, options }) {
  const entry = direction === "BUY" ? quote.ask : quote.bid;
  const m1Atr = frames.M1?.indicators?.atr14;
  const m5Atr = frames.M5?.indicators?.atr14;
  if (!finite(entry) || !finite(m5Atr) || m5Atr <= 0) return { ok: false, reasons: ["Prix d'entrée ou ATR indisponible."] };

  // M5 sets the volatility scale; M1 prevents a stop that is too tight for
  // the immediate noise. Structural extremes can widen the stop only within
  // a strict ATR cap; if structure needs more room, the setup is rejected.
  const baseStop = Math.max(m5Atr * options.stopAtrMultiple, finite(m1Atr) && m1Atr > 0 ? m1Atr * 2 : 0);
  const minStop = m5Atr * options.minimumStopAtrMultiple;
  const maxStop = m5Atr * options.maximumStopAtrMultiple;
  let stopDistance = clamp(baseStop, minStop, maxStop);
  const recent = frames.M5.candles.slice(-8);
  const lows = recent.map(c => c.low).filter(finite);
  const highs = recent.map(c => c.high).filter(finite);
  if (!lows.length || !highs.length) return { ok: false, reasons: ["Extrêmes structurels M5 indisponibles."] };
  const structuralStop = direction === "BUY" ? Math.min(...lows) : Math.max(...highs);
  const structuralDistance = direction === "BUY" ? entry - structuralStop : structuralStop - entry;
  if (finite(structuralDistance) && structuralDistance > stopDistance) {
    if (structuralDistance > maxStop) {
      return { ok: false, reasons: ["Invalidation structurelle trop éloignée : ratio risque/volatilité défavorable."] };
    }
    stopDistance = structuralDistance;
  }
  if (stopDistance <= 0 || stopDistance > maxStop) return { ok: false, reasons: ["Distance de stop invalide."] };

  const rewardRisk = options.minimumRewardRisk +
    (clamp(setupScore, options.minimumSetupScore, 100) - options.minimumSetupScore) /
    Math.max(1, 100 - options.minimumSetupScore) *
    (options.maximumRewardRisk - options.minimumRewardRisk);
  const targetDistance = stopDistance * rewardRisk;
  const sign = direction === "BUY" ? 1 : -1;
  const stopLoss = entry - sign * stopDistance;
  const takeProfit = entry + sign * targetDistance;
  return {
    ok: true,
    entry: round(entry),
    stopLoss: round(stopLoss),
    takeProfit: round(takeProfit),
    stopDistance: round(stopDistance),
    targetDistance: round(targetDistance),
    rewardRisk: round(rewardRisk, 2),
    atrM5: round(m5Atr),
    method: "ATR M5 + bruit ATR M1 + invalidation structurelle M5, avec plafond de risque à 1.8 ATR M5.",
    note: "Distances exprimées en unités de prix de l'instrument, pas en euros ni en valeur monétaire du compte."
  };
}

function fixedDistanceTradePlan({ direction, quote, distance }) {
  const entry = direction === "BUY" ? quote?.ask : quote?.bid;
  if (!finite(entry) || entry <= 0 || !finite(distance) || distance <= 0) {
    return { ok: false, reasons: ["Prix d'entrée ou distance fixe invalide."] };
  }
  const sign = direction === "BUY" ? 1 : -1;
  return {
    ok: true,
    entry: round(entry),
    stopLoss: round(entry - sign * distance),
    takeProfit: round(entry + sign * distance),
    stopDistance: distance,
    targetDistance: distance,
    rewardRisk: 1,
    method: "XAUUSD : distance fixe de 5.00 unités de cours au TP et au SL.",
    priceUnit: "USD per troy ounce (XAUUSD quote)",
    note: "Les 5.00 représentent une variation du cours du Gold, pas un montant de gain/perte du compte. Spread, commission et slippage restent à déduire."
  };
}

function qualifyXauCalibration(calibration, options) {
  const sampleSize = calibration?.sampleSize;
  const lowerBound = calibration?.wilsonLowerBound;
  const valid = calibration?.strategyId === "XAUUSD_FIXED_5_TP_SL_V1" &&
    calibration?.outOfSample === true &&
    calibration?.costAdjusted === true &&
    Number.isInteger(sampleSize) && sampleSize >= options.minimumCalibrationSample &&
    finite(lowerBound) && lowerBound >= options.targetProbabilityPct / 100;
  return {
    status: valid ? "QUALIFIED" : "NOT_VALIDATED",
    targetProbabilityPct: options.targetProbabilityPct,
    empiricalWinProbabilityPct: null,
    wilsonLowerBoundPct: finite(lowerBound) ? round(lowerBound * 100, 2) : null,
    sampleSize: Number.isInteger(sampleSize) ? sampleSize : 0,
    requiredSampleSize: options.minimumCalibrationSample,
    strategyId: "XAUUSD_FIXED_5_TP_SL_V1",
    reason: valid ? "Borne basse Wilson hors-échantillon et coûts inclus au seuil requis."
      : "Aucune preuve hors-échantillon suffisante ne démontre encore le seuil de 98 %."
  };
}

/**
 * Builds a candidate alert. "setupScore" is an evidence/confluence index,
 * not a win probability. A candidate is rejected unless data and spread pass.
 */
export function buildQuantumScalpingSignal({
  instrument = "XAUUSD", results = [], quote = null, marketOpen = null,
  calendar = null, now = Date.now(), options = {}
} = {}) {
  const config = { ...DEFAULTS, ...options };
  const symbol = String(instrument).toUpperCase().replace("/", "");
  if (!["XAUUSD", "BTCUSD"].includes(symbol)) {
    return { ok: true, status: "BLOCKED", reasons: ["Instrument non pris en charge : XAUUSD ou BTC/USD uniquement."], liveTrading: false };
  }
  const frames = Object.fromEntries(["M1", "M5", "M15", "H1"].map(tf => [tf, getFrame(results, tf)]));
  const missing = config.requiredTimeframes.filter(tf => !frames[tf]);
  const guard = quoteGuard(quote, marketOpen, frames.M5, config);
  const calendarRisk = String(calendar?.riskLevel || "").toUpperCase();
  const calendarConfigured = calendar?.configured === true;
  const eventBlocked = ["FENETRE_ANNONCE", "HIGH", "CRITICAL", "ELEVE"].includes(calendarRisk) ||
    calendar?.stale === true ||
    (calendarConfigured && calendar?.safeToTrade !== true);
  const blockers = [...missing.map(tf => "Timeframe " + tf + " absent, invalide ou incomplet."), ...guard.reasons];
  const calendarBlockReason = calendar?.paymentRequired === true ||
    String(calendar?.status || "").startsWith("PAYMENT_REQUIRED")
    ? "Calendrier macro indisponible (accès API payant) : nouvelle entrée suspendue par prudence."
    : calendarConfigured && (calendar?.stale === true || calendar?.safeToTrade !== true)
      ? "Calendrier macro non vérifié : nouvelle entrée suspendue par prudence."
      : "Fenêtre de risque macro : nouvelle entrée suspendue.";
  if (eventBlocked) blockers.push(calendarBlockReason);
  if (blockers.length) return {
    ok: true, status: "WAIT", instrument: symbol, direction: "NEUTRAL",
    setupScore: 0, familyVotes: [], blockers, tradePlan: null,
    execution: "SIGNALS_ONLY", liveTrading: false
  };

  const families = [trendFamily(frames), momentumFamily(frames), structureFamily(frames)];
  const active = families.filter(row => Math.abs(row.score) >= 12);
  const bullish = active.filter(row => row.score > 0).length;
  const bearish = active.filter(row => row.score < 0).length;
  const direction = bullish > bearish ? "BUY" : bearish > bullish ? "SELL" : "NEUTRAL";
  const aligned = direction === "BUY" ? bullish : direction === "SELL" ? bearish : 0;
  const opposed = direction === "BUY" ? bearish : direction === "SELL" ? bullish : 0;
  const consensus = active.length ? aligned / active.length : 0;
  const signedMean = families.reduce((sum, row) => sum + row.score, 0) / families.length;
  const setupScore = Math.round(clamp(Math.abs(signedMean) * 0.65 + consensus * 35 - opposed * 8, 0, 100));
  const evidence = families.filter(row => direction === "BUY" ? row.score > 0 : row.score < 0).flatMap(row => row.evidence);
  const reasons = [];
  if (direction === "NEUTRAL") reasons.push("Pas de direction dominante entre les familles indépendantes.");
  if (aligned < 2) reasons.push("Moins de deux familles indépendantes ne confirment la direction.");
  if (setupScore < config.minimumSetupScore) reasons.push("Confluence insuffisante : score inférieur au seuil.");
  const directionValue = direction === "BUY" ? 1 : direction === "SELL" ? -1 : 0;
  if (directionValue && frameDirection(frames.H1) !== directionValue) {
    reasons.push("Contexte H1 opposé ou non aligné : entrée interdite.");
  }
  if (directionValue && frameDirection(frames.M15) !== directionValue) {
    reasons.push("Structure M15 opposée ou non alignée : entrée interdite.");
  }
  const tradePlan = direction !== "NEUTRAL" && !reasons.length
    ? (symbol === "XAUUSD"
      ? fixedDistanceTradePlan({ direction, quote, distance: config.fixedXauDistance })
      : adaptiveTradePlan({ direction, quote, frames, setupScore, options: config }))
    : null;
  if (tradePlan && !tradePlan.ok) reasons.push(...tradePlan.reasons);
  const technicalCandidate = reasons.length === 0 && tradePlan?.ok === true;
  const probabilityQualification = symbol === "XAUUSD"
    ? qualifyXauCalibration(config.calibration, config)
    : null;
  const statisticallyQualified = symbol !== "XAUUSD" || probabilityQualification.status === "QUALIFIED";
  const confirmed = technicalCandidate && statisticallyQualified;
  const paperOnly = technicalCandidate && !statisticallyQualified;
  return {
    ok: true,
    status: confirmed ? "CONFIRMED" : paperOnly ? "PAPER_ONLY" : "WAIT",
    instrument: symbol,
    direction: technicalCandidate ? direction : "NEUTRAL",
    setupScore,
    scoreMeaning: "Indice de confluence heuristique, jamais une probabilité de gain.",
    probabilityQualification,
    familyVotes: families,
    evidence: evidence.slice(0, 12),
    blockers: paperOnly
      ? ["Configuration techniquement candidate, mais probabilité de réussite de 98 % non démontrée : simulation uniquement."]
      : reasons,
    tradePlan: technicalCandidate ? tradePlan : null,
    alertPolicy: { mode: "FREQUENT_SELECTIVE", cooldownMinutes: config.alertCooldownMinutes, emitOnlyOnConfirmedSetup: confirmed },
    execution: paperOnly ? "PAPER_ONLY" : "SIGNALS_ONLY",
    liveTrading: false
  };
}
