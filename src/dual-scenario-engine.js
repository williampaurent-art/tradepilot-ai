/**
 * Dual Scenario Decision Engine.
 *
 * Replays BUY and SELL virtual trades on identical chronological M1 windows.
 * Candidate TP/SL scales are selected on an older calibration segment, then
 * must pass a newer untouched validation segment. Intrabar double touches are
 * excluded. Results are historical diagnostics, never calibrated probabilities.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function replayDirection(candles, start, direction, stopDistance, targetDistance, horizon) {
  const entry = candles[start]?.close;
  if (!finite(entry) || entry <= 0) return "INVALID";
  const sign = direction === "BUY" ? 1 : -1;
  const tp = entry + sign * targetDistance;
  const sl = entry - sign * stopDistance;
  for (let i = start + 1; i <= Math.min(start + horizon, candles.length - 1); i++) {
    const candle = candles[i];
    if (!finite(candle?.high) || !finite(candle?.low)) return "INVALID";
    const hitTp = direction === "BUY" ? candle.high >= tp : candle.low <= tp;
    const hitSl = direction === "BUY" ? candle.low <= sl : candle.high >= sl;
    if (hitTp && hitSl) return "AMBIGUOUS";
    if (hitTp) return "WIN";
    if (hitSl) return "LOSS";
  }
  return "UNRESOLVED";
}

function summarize(outcomes) {
  const wins = outcomes.filter(x => x === "WIN").length;
  const losses = outcomes.filter(x => x === "LOSS").length;
  const resolved = wins + losses;
  return {
    wins, losses,
    ambiguous: outcomes.filter(x => x === "AMBIGUOUS").length,
    unresolved: outcomes.filter(x => x === "UNRESOLVED").length,
    samples: resolved,
    historicalWinRate: resolved ? Number((wins / resolved * 100).toFixed(1)) : null
  };
}

function evaluateWindowSet(candles, first, last, stop, target, horizon) {
  const buyOutcomes = [], sellOutcomes = [];
  for (let i = first; i < last; i++) {
    buyOutcomes.push(replayDirection(candles, i, "BUY", stop, target, horizon));
    sellOutcomes.push(replayDirection(candles, i, "SELL", stop, target, horizon));
  }
  const buy = summarize(buyOutcomes), sell = summarize(sellOutcomes);
  const edgePoints = finite(buy.historicalWinRate) && finite(sell.historicalWinRate)
    ? Number(Math.abs(buy.historicalWinRate - sell.historicalWinRate).toFixed(1)) : 0;
  const direction = buy.historicalWinRate > sell.historicalWinRate ? "BUY"
    : sell.historicalWinRate > buy.historicalWinRate ? "SELL" : "NONE";
  return { buy, sell, edgePoints, direction };
}

function inspectCurrentContext(candles, lookback = 12) {
  const recent = candles.slice(-lookback);
  if (recent.length < Math.min(lookback, 8)) {
    return { status: "INSUFFICIENT_CONTEXT", direction: "NONE", impulseAtr: null, efficiency: null, shockRatio: null };
  }
  const changes = [];
  const ranges = recent.map(c => c.high - c.low).filter(x => finite(x) && x > 0);
  for (let i = 1; i < recent.length; i++) changes.push(recent[i].close - recent[i - 1].close);
  const netChange = recent[recent.length - 1].close - recent[0].close;
  const pathLength = changes.reduce((sum, value) => sum + Math.abs(value), 0);
  const meanRange = ranges.reduce((sum, value) => sum + value, 0) / Math.max(1, ranges.length);
  const efficiency = pathLength > 0 ? Math.abs(netChange) / pathLength : 0;
  const impulseAtr = meanRange > 0 ? Math.abs(netChange) / meanRange : 0;
  const direction = netChange > 0 ? "BUY" : netChange < 0 ? "SELL" : "NONE";
  const priorRanges = candles.slice(-21, -1).map(c => c.high - c.low).filter(x => finite(x) && x > 0).sort((a,b) => a-b);
  const medianPriorRange = priorRanges.length
    ? priorRanges[Math.floor(priorRanges.length / 2)] : null;
  const latestRange = recent[recent.length - 1].high - recent[recent.length - 1].low;
  const shockRatio = finite(medianPriorRange) && medianPriorRange > 0
    ? Number((latestRange / medianPriorRange).toFixed(2)) : null;
  return {
    status: "ASSESSED",
    direction,
    netChange: Number(netChange.toFixed(4)),
    meanRange: Number(meanRange.toFixed(4)),
    impulseAtr: Number(impulseAtr.toFixed(2)),
    efficiency: Number(efficiency.toFixed(2)),
    shockRatio
  };
}

/**
 * stopDistance/targetDistance are the structurally approved base plan.
 * Candidate scales only reduce those distances (never widen the approved plan).
 */
export function evaluateDualScenarios({
  candles = [], stopDistance, targetDistance, horizon = 20,
  minimumSamples = 20, minimumWinRate = 55, minimumEdgePoints = 8,
  maxWindows = 180, candidateScales = [0.6, 0.8, 1]
} = {}) {
  const valid = Array.isArray(candles) ? candles.filter(c =>
    finite(c?.open) && finite(c?.high) && finite(c?.low) && finite(c?.close) &&
    c.high >= c.low && c.high >= Math.max(c.open, c.close) &&
    c.low <= Math.min(c.open, c.close)
  ) : [];
  const baseStop = Number(stopDistance), baseTarget = Number(targetDistance);
  const lookahead = Math.floor(clamp(Number(horizon) || 20, 1, 120));
  const scales = [...new Set((Array.isArray(candidateScales) ? candidateScales : [])
    .map(Number).filter(x => finite(x) && x > 0 && x <= 1))].sort((a,b) => a-b);
  if (!finite(baseStop) || !finite(baseTarget) || baseStop <= 0 || baseTarget <= 0 ||
      !scales.length || valid.length < lookahead + 42) {
    return {
      status: "INSUFFICIENT_DATA", selected: "NONE", selectedScale: null,
      buy: summarize([]), sell: summarize([]), candidates: [],
      reasons: ["Historique M1 insuffisant pour calibrer puis valider les scénarios."]
    };
  }

  const first = Math.max(0, valid.length - lookahead - Math.max(1, Math.floor(maxWindows)));
  const last = valid.length - lookahead;
  const windowCount = last - first;
  const split = first + Math.floor(windowCount * 0.7);

  // Purge one full lookahead horizon between calibration and validation.
  // The final calibration replay must finish before the first validation
  // entry candle, otherwise the two datasets share future price information.
  const calibrationEnd = split - lookahead;
  const validationStart = split;
  const minimumCalibrationWindows = Math.max(1, Math.ceil(Number(minimumSamples) || 1));
  const minimumValidationWindows = Math.max(8, Math.floor((Number(minimumSamples) || 1) * 0.4));
  if (calibrationEnd - first < minimumCalibrationWindows ||
      last - validationStart < minimumValidationWindows) {
    return {
      status: "INSUFFICIENT_DATA", selected: "NONE", selectedScale: null,
      buy: summarize([]), sell: summarize([]), candidates: [],
      calibrationWindows: Math.max(0, calibrationEnd - first),
      validationWindows: Math.max(0, last - validationStart),
      reasons: ["Historique M1 insuffisant après séparation indépendante des périodes de calibration et de validation."]
    };
  }

  const calibration = [], validations = [];
  for (const scale of scales) {
    const stop = Number((baseStop * scale).toFixed(4));
    const target = Number((baseTarget * scale).toFixed(4));
    const train = evaluateWindowSet(valid, first, calibrationEnd, stop, target, lookahead);
    const test = evaluateWindowSet(valid, validationStart, last, stop, target, lookahead);
    const trainBestRate = train.direction === "BUY" ? train.buy.historicalWinRate
      : train.direction === "SELL" ? train.sell.historicalWinRate : null;
    const trainSamplesOK = train.buy.samples >= minimumSamples && train.sell.samples >= minimumSamples;
    const trainEligible = trainSamplesOK && train.edgePoints >= minimumEdgePoints &&
      finite(trainBestRate) && trainBestRate >= minimumWinRate;
    const testSamplesOK = test.buy.samples >= Math.max(8, Math.floor(minimumSamples * 0.4)) &&
      test.sell.samples >= Math.max(8, Math.floor(minimumSamples * 0.4));
    const testBestRate = train.direction === "BUY" ? test.buy.historicalWinRate
      : train.direction === "SELL" ? test.sell.historicalWinRate : null;
    const validated = trainEligible && testSamplesOK &&
      test.direction === train.direction && test.edgePoints >= minimumEdgePoints &&
      finite(testBestRate) && testBestRate >= minimumWinRate;
    const row = {
      scale, stopDistance: stop, targetDistance: target,
      calibration: train, validation: test,
      calibrationEligible: trainEligible, validated,
      selectedDirection: validated ? train.direction : "NONE"
    };
    calibration.push(row);
    if (trainEligible) validations.push(row);
  }

  // Selection is made on calibration data only; validation can reject it but
  // never promote a different candidate, avoiding tuning on the test segment.
  validations.sort((a,b) => {
    const ar = a.calibration.direction === "BUY" ? a.calibration.buy.historicalWinRate : a.calibration.sell.historicalWinRate;
    const br = b.calibration.direction === "BUY" ? b.calibration.buy.historicalWinRate : b.calibration.sell.historicalWinRate;
    return (br + b.calibration.edgePoints * 0.25) - (ar + a.calibration.edgePoints * 0.25);
  });
  const chosen = validations[0] || null;
  let selected = chosen?.validated ? chosen.selectedDirection : "NONE";
  const currentContext = inspectCurrentContext(valid);
  const reasons = [];
  if (!chosen) reasons.push("Aucun réglage ne présente un avantage historique suffisant sur la période de calibration.");
  else if (!chosen.validated) reasons.push("Le meilleur réglage de calibration n'est pas confirmé sur la période de validation indépendante.");

  // The newest M1 candles are deliberately outside the historical replay
  // horizon. Use them as a live-context veto, never as a way to promote a side.
  if (selected !== "NONE" && currentContext.shockRatio !== null && currentContext.shockRatio >= 2.5) {
    selected = "NONE";
    reasons.push("Choc de volatilité M1 détecté : nouvelle entrée suspendue jusqu'à stabilisation.");
  } else if (selected !== "NONE" && currentContext.impulseAtr >= 1.25 &&
      currentContext.efficiency >= 0.55 && currentContext.direction !== selected) {
    selected = "NONE";
    reasons.push("Impulsion M1 récente fortement opposée au scénario historique : entrée suspendue.");
  }
  const outputCandidate = chosen || calibration.sort((a,b) => b.calibration.edgePoints - a.calibration.edgePoints)[0] || null;
  const buy = outputCandidate?.validation.buy || summarize([]);
  const sell = outputCandidate?.validation.sell || summarize([]);
  return {
    status: selected === "NONE" ? "NO_EDGE" : "EDGE_FOUND",
    selected,
    selectedScale: selected === "NONE" ? null : chosen.scale,
    stopDistance: selected === "NONE" ? null : chosen.stopDistance,
    targetDistance: selected === "NONE" ? null : chosen.targetDistance,
    buy, sell,
    currentContext,
    edgePoints: outputCandidate?.validation.edgePoints ?? 0,
    horizonCandles: lookahead,
    calibrationWindows: calibrationEnd - first,
    validationWindows: last - validationStart,
    calibrationLastWindowEndIndex: calibrationEnd - 1 + lookahead,
    validationFirstWindowStartIndex: validationStart,
    candidates: calibration.map(({scale,stopDistance,targetDistance,calibration:train,validation:test,calibrationEligible,validated,selectedDirection}) => ({
      scale, stopDistance, targetDistance, calibration: train, validation: test,
      calibrationEligible, validated, selectedDirection
    })),
    sampleMethod: "Sélection chronologique sur 70% des fenêtres anciennes, purge d'un horizon complet, validation sur les 30% récentes; TP avant SL; cas intrabar ambigus exclus.",
    contextMethod: "Les dernières bougies M1, hors horizon du backtest, peuvent uniquement bloquer un scénario en cas de choc de volatilité ou d'impulsion opposée forte; elles ne peuvent jamais promouvoir un scénario.",
    probabilityDisclaimer: "Les taux observés sont historiques, dépendants des fenêtres et non des probabilités prédictives calibrées.",
    reasons
  };
}
