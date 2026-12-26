/**
 * Dual Scenario Decision Engine.
 *
 * Replays BUY and SELL virtual trades over the same historical M1 windows.
 * A win is counted only when TP is touched before SL. If both barriers are
 * touched in one candle, the outcome is ambiguous and excluded (no optimistic
 * intrabar ordering is invented). This is a historical hit-rate estimate,
 * not a calibrated future probability.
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

/**
 * Compare both directions on identical historical M1 entry windows.
 * Input distances are in quoted instrument price units, not account currency.
 */
export function evaluateDualScenarios({
  candles = [], stopDistance, targetDistance, horizon = 20,
  minimumSamples = 20, minimumWinRate = 55, minimumEdgePoints = 8,
  maxWindows = 180
} = {}) {
  const valid = Array.isArray(candles) ? candles.filter(c =>
    finite(c?.open) && finite(c?.high) && finite(c?.low) && finite(c?.close) &&
    c.high >= c.low && c.high >= Math.max(c.open, c.close) &&
    c.low <= Math.min(c.open, c.close)
  ) : [];
  const stop = Number(stopDistance), target = Number(targetDistance);
  const lookahead = Math.floor(clamp(Number(horizon) || 20, 1, 120));
  if (!finite(stop) || !finite(target) || stop <= 0 || target <= 0 || valid.length < lookahead + 2) {
    return {
      status: "INSUFFICIENT_DATA", selected: "NONE",
      buy: summarize([]), sell: summarize([]),
      reasons: ["Historique M1 ou distances TP/SL insuffisants."],
      methodology: "Replay historique des deux scénarios sur fenêtres identiques."
    };
  }
  const first = Math.max(0, valid.length - lookahead - Math.max(1, Math.floor(maxWindows)));
  const buyOutcomes = [], sellOutcomes = [];
  for (let i = first; i < valid.length - lookahead; i++) {
    buyOutcomes.push(replayDirection(valid, i, "BUY", stop, target, lookahead));
    sellOutcomes.push(replayDirection(valid, i, "SELL", stop, target, lookahead));
  }
  const buy = summarize(buyOutcomes), sell = summarize(sellOutcomes);
  const reasons = [];
  if (buy.samples < minimumSamples || sell.samples < minimumSamples) {
    reasons.push("Pas assez de résultats historiques résolus pour comparer les deux directions.");
  }
  const buyRate = buy.historicalWinRate, sellRate = sell.historicalWinRate;
  const edge = finite(buyRate) && finite(sellRate) ? Math.abs(buyRate - sellRate) : 0;
  let selected = "NONE";
  if (!reasons.length && edge >= minimumEdgePoints) {
    const winner = buyRate > sellRate ? "BUY" : "SELL";
    const rate = winner === "BUY" ? buyRate : sellRate;
    if (rate >= minimumWinRate) selected = winner;
    else reasons.push("Le meilleur scénario n'atteint pas le seuil historique minimal.");
  } else if (!reasons.length) {
    reasons.push("Avantage historique trop faible entre BUY et SELL.");
  }
  return {
    status: selected === "NONE" ? "NO_EDGE" : "EDGE_FOUND",
    selected, buy, sell,
    edgePoints: Number(edge.toFixed(1)),
    horizonCandles: lookahead,
    stopDistance: stop, targetDistance: target,
    sampleMethod: "Fenêtres M1 historiques identiques; TP avant SL; cas intrabar ambigus exclus.",
    probabilityDisclaimer: "Le taux historique observé n'est pas une probabilité prédictive garantie ni calibrée.",
    reasons
  };
}
