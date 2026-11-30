/**
 * Strict rolling-origin evaluation. Each baseline prediction uses only
 * outcomes that had matured before the forecast anchor being evaluated.
 */
const DIRECTIONS = ["HAUSSIER", "BAISSIER", "NEUTRE"];
const MIN_TRAINING = 30;
const MAX_TRAINING = 200;

function wilsonInterval(successes, total) {
  if (!total) return null;
  const z = 1.96;
  const p = successes / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) / total) + z2 / (4 * total * total)) / denominator;
  return {
    low: Number((Math.max(0, center - margin) * 100).toFixed(1)),
    high: Number((Math.min(1, center + margin) * 100).toFixed(1)),
    confidence: 0.95,
    method: "Wilson"
  };
}

function classMetrics(scored, predictionKey) {
  const present = DIRECTIONS.filter(direction =>
    scored.some(item => item.actualDirection === direction)
  );
  const recall = {};
  for (const direction of DIRECTIONS) {
    const actual = scored.filter(item => item.actualDirection === direction);
    recall[direction] = actual.length
      ? Number((actual.filter(item => item[predictionKey] === direction).length / actual.length * 100).toFixed(1))
      : null;
  }
  const balancedAccuracy = present.length
    ? Number((present.reduce((sum, direction) => sum + recall[direction], 0) / present.length).toFixed(1))
    : null;
  return { balancedAccuracy, recall };
}

export function buildRollingOutOfSample(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const horizon = Number(row.horizon_minutes);
    const anchor = Number(row.anchor_time_ms);
    const evaluatedAt = Number(row.evaluated_at_ms);
    if (!Number.isFinite(horizon) || horizon <= 0 || !Number.isFinite(anchor) ||
        !Number.isFinite(evaluatedAt) || !DIRECTIONS.includes(row.actual_direction) ||
        !DIRECTIONS.includes(row.predicted_direction)) continue;
    if (!groups.has(horizon)) groups.set(horizon, []);
    groups.get(horizon).push({ ...row, horizon, anchor, evaluatedAt });
  }

  const output = {};
  for (const [horizon, observations] of groups) {
    observations.sort((a, b) => a.anchor - b.anchor || a.evaluatedAt - b.evaluatedAt);
    // Keep at most one observation per horizon-sized time bucket.
    const unique = [];
    const seenBuckets = new Set();
    for (const item of observations) {
      const bucket = Math.floor(item.anchor / (horizon * 60_000));
      if (seenBuckets.has(bucket)) continue;
      seenBuckets.add(bucket);
      unique.push(item);
    }

    const scored = [];
    let nextCandidate = 0;
    let pending = [];
    const matured = [];
    for (const current of unique) {
      while (nextCandidate < unique.length && unique[nextCandidate].anchor < current.anchor) {
        pending.push(unique[nextCandidate]);
        nextCandidate++;
      }
      const stillPending = [];
      for (const previous of pending) {
        if (previous.evaluatedAt <= current.anchor) matured.push(previous);
        else stillPending.push(previous);
      }
      pending = stillPending;
      const history = matured.slice(-MAX_TRAINING);
      if (history.length < MIN_TRAINING) continue;

      const counts = { HAUSSIER: 0, BAISSIER: 0, NEUTRE: 0 };
      for (const item of history) counts[item.actual_direction]++;
      const max = Math.max(...Object.values(counts));
      const leaders = DIRECTIONS.filter(direction => counts[direction] === max);
      const baselineDirection = leaders.length === 1 ? leaders[0] : "NEUTRE";
      scored.push({
        actualDirection: current.actual_direction,
        oracleDirection: current.predicted_direction,
        baselineDirection,
        oracleCorrect: current.actual_direction === current.predicted_direction,
        baselineCorrect: current.actual_direction === baselineDirection
      });
    }

    const sampleSize = scored.length;
    const oracleCorrect = scored.filter(x => x.oracleCorrect).length;
    const baselineCorrect = scored.filter(x => x.baselineCorrect).length;
    const oracleClasses = classMetrics(scored, "oracleDirection");
    const baselineClasses = classMetrics(scored, "baselineDirection");
    output[String(horizon)] = {
      evaluated: sampleSize,
      minimumPriorMaturedObservations: MIN_TRAINING,
      oracleAccuracy: sampleSize ? Number((oracleCorrect / sampleSize * 100).toFixed(1)) : null,
      oracleAccuracyConfidence95: wilsonInterval(oracleCorrect, sampleSize),
      oracleBalancedAccuracy: oracleClasses.balancedAccuracy,
      oracleRecallByClass: oracleClasses.recall,
      rollingBaselineAccuracy: sampleSize ? Number((baselineCorrect / sampleSize * 100).toFixed(1)) : null,
      rollingBaselineBalancedAccuracy: baselineClasses.balancedAccuracy,
      rollingBaselineRecallByClass: baselineClasses.recall,
      skillVsRollingBaseline: sampleSize
        ? Number(((oracleCorrect - baselineCorrect) / sampleSize * 100).toFixed(1)) : null,
      skillVsRollingBaselineBalanced: oracleClasses.balancedAccuracy !== null && baselineClasses.balancedAccuracy !== null
        ? Number((oracleClasses.balancedAccuracy - baselineClasses.balancedAccuracy).toFixed(1)) : null,
      interpretation: "Évaluation chronologique : chaque prévision de référence utilise uniquement les résultats déjà arrivés à maturité avant l'ancrage évalué. L'exactitude équilibrée moyenne le rappel des classes réellement présentes dans l'échantillon noté ; l'intervalle de Wilson à 95 % exprime l'incertitude sur l'exactitude brute. Les 30 premières observations servent à constituer l'historique et ne sont pas notées."
    };
  }
  return output;
}
