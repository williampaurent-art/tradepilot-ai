const finite = value => Number.isFinite(Number(value)) && value !== null && value !== undefined;

/**
 * Measures the live quote displacement from the most recent completed M1 close.
 * This is an observation-only intrabar radar; it never replaces candle confirmation.
 */
export function measureLiveQuoteImpulse(candles, quote, atrM1, now = Date.now(), options = {}) {
  const last = Array.isArray(candles) ? candles[candles.length - 1] : null;
  const rawTime = Number(last?.time);
  const openTime = Number.isFinite(rawTime) ? (rawTime < 1e12 ? rawTime * 1000 : rawTime) : NaN;
  const closeTime = openTime + 60_000;
  const anchorAgeSeconds = (now - closeTime) / 1000;
  const maxAnchorAgeSeconds = Number(options.maxAnchorAgeSeconds ?? 120);
  const quoteAgeSeconds = Number(quote?.quoteAgeSeconds);
  const mid = Number(quote?.mid);
  const anchorPrice = Number(last?.close);
  const atr = Number(atrM1);
  if (!last || !Number.isFinite(openTime) || !Number.isFinite(anchorAgeSeconds) ||
      anchorAgeSeconds < 0 || anchorAgeSeconds > maxAnchorAgeSeconds ||
      !finite(quoteAgeSeconds) || quoteAgeSeconds < 0 || quoteAgeSeconds > 60 ||
      !finite(mid) || mid <= 0 || !finite(anchorPrice) || anchorPrice <= 0 ||
      !finite(atr) || atr <= 0) {
    return { available: false, direction: "NEUTRE", status: "DONNEES_INSUFFISANTES" };
  }
  const displacement = mid - anchorPrice;
  const atrMultiple = Math.abs(displacement) / atr;
  const direction = displacement > 0 ? "HAUSSIER" : displacement < 0 ? "BAISSIER" : "NEUTRE";
  return {
    available: true,
    direction,
    status: atrMultiple >= 1 ? "IMPULSION_LIVE" : atrMultiple >= 0.45 ? "PRESSION_LIVE" : "FAIBLE",
    anchorPrice,
    livePrice: mid,
    displacement: Number(displacement.toFixed(5)),
    atrMultiple: Number(atrMultiple.toFixed(3)),
    anchorAgeSeconds: Math.round(anchorAgeSeconds),
    quoteAgeSeconds
  };
}

export function detectEarlyMomentum(signal, options = {}) {
  const market = signal?.market || {};
  const quote = signal?.liveQuote || {};
  const maxQuoteAgeSeconds = Number(options.maxQuoteAgeSeconds ?? 60);
  const maxSpreadToAtr = Number(options.maxSpreadToAtr ?? 0.3);
  const age = Number(quote.quoteAgeSeconds);
  const mid = Number(quote.mid);
  const atr = Number(market.atrM1);
  const spread = Number(quote.spread);
  const quality = signal?.dataQuality || {};
  if (!signal?.ok || quality.M1?.ok !== true || quality.M5?.ok !== true ||
      !finite(age) || age < 0 || age > maxQuoteAgeSeconds ||
      !finite(mid) || mid <= 0 || !finite(atr) || atr <= 0 ||
      !finite(spread) || spread < 0 || spread / atr > maxSpreadToAtr) {
    return { level: "NONE", direction: "NEUTRE", score: 0, reasons: ["Données live trop anciennes ou spread/ATR non exploitable."] };
  }

  const phase = String(market.marketPhase || "");
  const breakout = market.breakoutRetest || {};
  const trends = { M1: market.trendM1, M5: market.trendM5, M15: market.trendM15 };
  const macd = Number(market.macdM1?.histogram);
  const rsi = Number(market.rsiM1);
  const adx = Number(market.adxM1?.adx);
  const plusDI = Number(market.adxM1?.plusDI);
  const minusDI = Number(market.adxM1?.minusDI);
  const volatility = typeof market.volatility === "string" ? market.volatility : String(market.volatility?.status || "");
  const anticipation = signal?.advancedIntelligence?.anticipation || {};
  const leadingEvidence = Array.isArray(anticipation.leadingEvidence) ? anticipation.leadingEvidence : [];
  const anticipationDirection = String(anticipation.direction || "");
  const anticipationScore = Number(anticipation.confluenceIndex);
  const anticipationVolatility = anticipation.volatility || {};
  const liveImpulse = market.liveImpulse || {};
  const liveImpulseMultiple = Number(liveImpulse.atrMultiple);
  const reversalDetails = Array.isArray(signal?.advancedIntelligence?.reversal?.details)
    ? signal.advancedIntelligence.reversal.details : [];
  const activeReversals = reversalDetails.filter(item =>
    ["M1", "M5", "M15"].includes(item.timeframe) &&
    item.active === true && item.invalidated !== true &&
    ["HAUSSIER", "BAISSIER"].includes(item.direction)
  );
  const candidates = [];

  for (const direction of ["HAUSSIER", "BAISSIER"]) {
    const bullish = direction === "HAUSSIER";
    const side = bullish ? "ACHAT" : "VENTE";
    let score = 0;
    const reasons = [];
    const aligned = value => value === direction;
    const matchingReversals = activeReversals.filter(item => item.direction === direction);
    const opposingReversals = activeReversals.filter(item => item.direction !== direction);
    const reversalOverride = matchingReversals.length >= 2 ||
      matchingReversals.some(item => item.stage === "RETOURNEMENT_CONFIRME");
    const reversalStagePoints = {
      PRECURSEUR: 12, REJET_A_SURVEILLER: 16,
      RETOURNEMENT_EN_FORMATION: 28, RETOURNEMENT_CONFIRME: 36
    };
    for (const reversal of matchingReversals) {
      const weight = reversal.timeframe === "M15" ? 1.5 : reversal.timeframe === "M5" ? 1.25 : 1;
      const points = Math.round((reversalStagePoints[reversal.stage] || 0) * weight) +
        (reversal.trendExhaustion === true ? 8 : 0) +
        (reversal.alignedSweep === true ? 8 : 0) +
        (reversal.structureBreakConfirmed === true ? 8 : 0);
      if (points > 0) {
        score += points;
        reasons.push("Précurseur de retournement " + direction.toLowerCase() +
          " sur " + reversal.timeframe + " (" + reversal.stage + ")");
      }
    }
    if (matchingReversals.length >= 2) {
      score += 12;
      reasons.push("Retournement précoce concordant sur plusieurs unités courtes");
    }
    if (opposingReversals.length >= 2) {
      score -= 40;
      reasons.push("Conflit : plusieurs unités courtes signalent un retournement opposé (-40)");
    } else if (opposingReversals.length === 1) {
      score -= 12;
      reasons.push("Conflit : précurseur de retournement opposé (-12)");
    }

    if (aligned(trends.M1) && aligned(trends.M5)) {
      score += 25;
      reasons.push("Tendances M1 et M5 alignées " + direction.toLowerCase());
    } else if (aligned(trends.M1) || aligned(trends.M5)) {
      score += 12;
      reasons.push("Première orientation " + direction.toLowerCase() + " sur M1/M5");
    }
    if (aligned(trends.M15)) {
      score += 10;
      reasons.push("Contexte M15 " + direction.toLowerCase());
    }
    // False or invalidated breakouts are not valid directional breaks.
    const phaseIsFalseBreak = phase.includes("FAUSSE") || phase.includes("INVALID");
    const phaseBreakUp = !phaseIsFalseBreak && phase.includes("HAUSSIERE");
    const phaseBreakDown = !phaseIsFalseBreak && phase.includes("BAISSIERE");
    const breakDirection = bullish
      ? breakout.brokeUp === true || phaseBreakUp
      : breakout.brokeDown === true || phaseBreakDown;
    if (breakDirection) {
      score += 30;
      reasons.push("Cassure ou phase directionnelle détectée");
    }
    if (finite(macd) && (bullish ? macd > 0 : macd < 0)) {
      score += 10;
      reasons.push("Histogramme MACD cohérent");
    }
    if (finite(rsi) && (bullish ? rsi >= 52 && rsi <= 75 : rsi <= 48 && rsi >= 25)) {
      score += 10;
      reasons.push("RSI confirme le momentum sans extension extrême");
    }
    if (finite(adx) && adx >= 18 && finite(plusDI) && finite(minusDI) &&
        (bullish ? plusDI > minusDI : minusDI > plusDI)) {
      score += 15;
      reasons.push("Pression directionnelle DMI avec ADX actif");
    }
    if (volatility === "ACCELERATION" || volatility === "EXTREME" || anticipationVolatility.impulse === true) {
      score += 10;
      reasons.push("Régime de volatilité en accélération");
    }
    if (anticipationDirection === direction && finite(anticipationScore) && anticipationScore >= 55) {
      score += 15;
      reasons.push("Convergence anticipative multi-indices");
    }
    if (anticipationVolatility.compression === true && anticipationVolatility.pressure === true) {
      score += 10;
      reasons.push("Compression avec pression directionnelle : expansion à surveiller");
    }
    if (leadingEvidence.length >= 3 && anticipationDirection === direction) {
      score += 10;
      reasons.push("Plusieurs indices précurseurs concordants");
    }
    // Live quote displacement catches an intrabar surge before the next M1/M5
    // candle closes. It is an observation-only boost, never entry confirmation.
    if (liveImpulse.available === true && liveImpulse.direction === direction && finite(liveImpulseMultiple)) {
      const points = liveImpulseMultiple >= 1.25 ? 60
        : liveImpulseMultiple >= 1 ? 50
        : liveImpulseMultiple >= 0.75 ? 35
        : liveImpulseMultiple >= 0.45 ? 20 : 0;
      if (points > 0) {
        score += points;
        reasons.push("Déplacement live " + (direction === "HAUSSIER" ? "haussier" : "baissier") +
          " de " + liveImpulseMultiple.toFixed(2) + " ATR depuis la dernière clôture M1");
      }
    }

    // Do not mistake a higher-timeframe context for an immediate impulse
    // when the execution timeframe carries strong opposing evidence.
    const penalty = (points, reason) => {
      score -= points;
      reasons.push("Conflit : " + reason + " (-" + points + ")");
    };
    if (trends.M1 && trends.M1 !== "NEUTRE" && !aligned(trends.M1) &&
        !matchingReversals.some(item => item.timeframe === "M1")) penalty(8, "tendance M1 opposée");
    if (trends.M5 && trends.M5 !== "NEUTRE" && !aligned(trends.M5) &&
        !matchingReversals.some(item => item.timeframe === "M5")) penalty(14, "tendance M5 opposée");
    if (trends.M15 && trends.M15 !== "NEUTRE" && !aligned(trends.M15) &&
        !matchingReversals.some(item => item.timeframe === "M15")) penalty(10, "contexte M15 opposé");
    if (!reversalOverride && finite(macd) && (bullish ? macd < 0 : macd > 0)) penalty(8, "MACD opposé");
    if (!reversalOverride && finite(rsi) && (bullish ? rsi <= 48 : rsi >= 52)) penalty(8, "RSI orienté dans le sens contraire");
    if (!reversalOverride && finite(adx) && adx >= 18 && finite(plusDI) && finite(minusDI) &&
        (bullish ? minusDI > plusDI : plusDI > minusDI)) penalty(15, "pression DMI opposée");
    if (!reversalOverride && ["HAUSSIER", "BAISSIER"].includes(anticipationDirection) && anticipationDirection !== direction) {
      penalty(12, "anticipation multi-indices opposée");
    }
    const higherBias = String(signal?.advancedIntelligence?.alignment?.higherTimeframeBias || "");
    if (higherBias && higherBias !== direction && higherBias !== "NEUTRE") penalty(10, "biais des unités supérieures opposé");
    const opposingPhase = bullish ? phase.includes("BAISSIERE") : phase.includes("HAUSSIERE");
    if (opposingPhase) penalty(20, "phase de marché opposée");
    if (liveImpulse.available === true && liveImpulse.direction !== "NEUTRE" &&
        liveImpulse.direction !== direction && finite(liveImpulseMultiple) && liveImpulseMultiple >= 0.45) {
      penalty(25, "déplacement du prix live opposé");
    }

    // A precursor is an early warning, not proof of an impulse. Require an
    // objective live displacement, a directional breakout, or a confirmed
    // structural reversal before allowing the IMPULSION label / high score.
    // "ACCELERATION LIVE CONFIRMEE" must mean the live quote is actually
    // moving in that direction. A breakout or reversal pattern is evidence
    // for a PRE-ALERT, never proof of a current price acceleration.
    const hardImpulseConfirmation =
      liveImpulse.available === true &&
      liveImpulse.direction === direction &&
      finite(liveImpulseMultiple) &&
      liveImpulseMultiple >= 0.75;
    const precursorOnly = matchingReversals.length > 0 &&
      matchingReversals.every(item => item.stage === "PRECURSEUR" || !item.stage);
    if (!hardImpulseConfirmation && (precursorOnly || matchingReversals.length > 0)) {
      score = Math.min(score, 59);
      reasons.push("Plafond de prudence : précurseurs seuls, impulsion non confirmée");
    }

    if (score >= 45) candidates.push({
      level: score >= 65 && hardImpulseConfirmation ? "IMPULSION" : "PRE_ALERTE",
      direction: side, score: Math.min(100, score), reasons,
      confidenceType: "CONFLUENCE_HEURISTIQUE_NON_PROBABILITE",
      hardImpulseConfirmation
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best || (candidates[1] && candidates[1].score >= best.score - 8)) {
    return { level: "NONE", direction: "NEUTRE", score: 0, reasons: ["Pas d'avantage directionnel précoce suffisamment net."] };
  }
  return { ...best, score: Math.min(100, best.score), quoteAgeSeconds: age,
    spreadToAtr: Number((spread / atr).toFixed(3)),
    liveImpulse: liveImpulse.available === true ? liveImpulse : null,
    entryAllowed: false };
}

/**
 * Telegram is reserved for genuinely anticipatory setups. Live accelerations,
 * breakouts and already-confirmed impulses remain visible in the cockpit only.
 * This is a conservative quality gate, not a profitability claim.
 */
export function isGenuinePrecursorAlert(detection, signal) {
  if (!detection || detection.level !== "PRE_ALERTE" ||
      detection.hardImpulseConfirmation === true ||
      !["ACHAT", "VENTE"].includes(detection.direction) ||
      !Number.isFinite(Number(detection.score)) || Number(detection.score) < 55) return false;
  const direction = detection.direction === "ACHAT" ? "HAUSSIER" : "BAISSIER";
  const market = signal?.market || {};
  const anticipation = signal?.advancedIntelligence?.anticipation || {};
  const volatility = anticipation.volatility || {};
  const evidence = Array.isArray(anticipation.leadingEvidence) ? anticipation.leadingEvidence : [];
  const liveImpulse = market.liveImpulse || {};
  const liveMultiple = Number(liveImpulse.atrMultiple);
  const breakout = market.breakoutRetest || {};
  const phase = String(market.marketPhase || "").toUpperCase();
  const directionalBreakout = direction === "HAUSSIER"
    ? breakout.brokeUp === true || phase.includes("CASSURE_HAUSSIERE")
    : breakout.brokeDown === true || phase.includes("CASSURE_BAISSIERE");
  if (anticipation.direction !== direction ||
      !Number.isFinite(Number(anticipation.confluenceIndex)) ||
      Number(anticipation.confluenceIndex) < 55 ||
      volatility.compression !== true || volatility.pressure !== true ||
      evidence.length < 3 || directionalBreakout) return false;
  if (liveImpulse.available === true && Number.isFinite(liveMultiple) && liveMultiple >= 0.45) return false;
  return true;
}

/**
 * Telegram delivery gate for the observation radar.
 * Genuine preformation alerts remain selective; objectively confirmed live
 * impulses are also reported so fast moves are not silently discarded.
 * An impulse notification is observational, never an instruction to chase
 * an already-extended price or an automatic entry.
 */
export function isTelegramMomentumAlert(detection, signal) {
  if (!detection || !["ACHAT", "VENTE"].includes(detection.direction)) return false;

  // Telegram is fail-closed: a plausible pattern is not enough when the
  // quote, spread or execution-timeframe candles cannot be trusted.
  const quote = signal?.liveQuote || {};
  const market = signal?.market || {};
  const quality = signal?.dataQuality || {};
  const quoteAge = Number(quote.quoteAgeSeconds);
  const mid = Number(quote.mid);
  const spread = Number(quote.spread);
  const atr = Number(market.atrM1);
  if (signal?.ok !== true ||
      quality.M1?.ok !== true || quality.M5?.ok !== true ||
      !Number.isFinite(quoteAge) || quoteAge < 0 || quoteAge > 60 ||
      !Number.isFinite(mid) || mid <= 0 ||
      !Number.isFinite(spread) || spread < 0 ||
      !Number.isFinite(atr) || atr <= 0 || spread / atr > 0.3) return false;

  if (detection.level === "PRE_ALERTE") {
    const higherBias = String(signal?.advancedIntelligence?.alignment?.higherTimeframeBias || "");
    const expectedDirection = detection.direction === "ACHAT" ? "HAUSSIER" : "BAISSIER";
    if (["HAUSSIER", "BAISSIER"].includes(higherBias) && higherBias !== expectedDirection) return false;
    return isGenuinePrecursorAlert(detection, signal);
  }
  if (detection.level === "IMPULSION") {
    const quoteAge = Number(signal?.liveQuote?.quoteAgeSeconds);
    const quality = signal?.dataQuality || {};
    const expectedDirection = detection.direction === "ACHAT" ? "HAUSSIER" : "BAISSIER";
    const liveImpulse = signal?.market?.liveImpulse || {};
    return signal?.ok === true &&
      detection.hardImpulseConfirmation === true &&
      liveImpulse.available === true &&
      liveImpulse.direction === expectedDirection &&
      Number.isFinite(Number(liveImpulse.atrMultiple)) && Number(liveImpulse.atrMultiple) >= 0.75 &&
      Number(detection.score) >= 65 &&
      Number.isFinite(quoteAge) && quoteAge >= 0 && quoteAge <= 60 &&
      quality.M1?.ok === true && quality.M5?.ok === true;
  }
  return isGenuinePrecursorAlert(detection, signal);
}

export function buildEarlyMomentumMessage(symbol, detection, quote) {
  const heading = detection.level === "IMPULSION" ? "⚡ ACCÉLÉRATION LIVE CONFIRMÉE" : "👀 PRÉ-ALERTE — MOUVEMENT EN FORMATION";
  const direction = detection.direction === "ACHAT" ? "HAUSSE" : "BAISSE";
  const price = Number.isFinite(Number(quote?.mid)) ? Number(quote.mid).toFixed(2) : "indisponible";
  return [
    "TRADEPILOT — " + (symbol || "XAUUSD"),
    heading + " — " + direction,
    "Score de confluence (pas une probabilité) : " + detection.score + "/100",
    "Prix de référence : " + price,
    ...(detection.reasons || []).slice(0, 4).map(reason => "• " + reason),
    "Surveillance uniquement : ce message n'est PAS un signal d'entrée. Attendre la confirmation TradePilot/MT5."
  ].join("\n");
}
