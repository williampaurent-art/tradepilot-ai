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
  const selected = chosen?.validated ? chosen.selectedDirection : "NONE";
  const reasons = [];
  if (!chosen) reasons.push("Aucun réglage ne présente un avantage historique suffisant sur la période de calibration.");
  else if (!chosen.validated) reasons.push("Le meilleur réglage de calibration n'est pas confirmé sur la période de validation indépendante.");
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
    sampleMethod: "Sélection chronologique sur 70% des fenêtres anciennes, validation sur les 30% récentes; TP avant SL; cas intrabar ambigus exclus.",
    probabilityDisclaimer: "Les taux observés sont historiques, dépendants des fenêtres et non des probabilités prédictives calibrées.",
    reasons
  };
}
