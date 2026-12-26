/**
 * Conservative first-touch resolution for a completed M1 candle.
 * OHLC cannot reveal intrabar order when TP and SL are both touched, so that
 * case remains ambiguous. Stop gaps are filled at the worse candle open.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);

export function resolveEdgeCandleTouch({ isBuy, target, stop, bar } = {}) {
  if (typeof isBuy !== "boolean" || !finite(target) || !finite(stop) ||
      !bar || !finite(bar.high) || !finite(bar.low) ||
      bar.high < bar.low || (bar.open !== undefined && !finite(bar.open))) return null;

  const targetHit = isBuy ? bar.high >= target : bar.low <= target;
  const stopHit = isBuy ? bar.low <= stop : bar.high >= stop;
  if (targetHit && stopHit) return { status: "AMBIGUOUS", resolvedPrice: null };
  if (stopHit) {
    const open = finite(bar.open) ? bar.open : stop;
    const resolvedPrice = isBuy ? Math.min(stop, open) : Math.max(stop, open);
    return { status: "LOSS", resolvedPrice };
  }
  if (targetHit) return { status: "WIN", resolvedPrice: target };
  return null;
}

export function calculateEdgeR({ isBuy, entry, stop, resolvedPrice } = {}) {
  if (typeof isBuy !== "boolean" || !finite(entry) || !finite(stop) || !finite(resolvedPrice)) return null;
  const risk = Math.abs(entry - stop);
  if (risk <= 0) return null;
  const signedMove = (isBuy ? 1 : -1) * (resolvedPrice - entry);
  return Number((signedMove / risk).toFixed(3));
}

/**
 * Score bands are retrospective descriptors, never probabilities or live gates.
 */
export function edgeScoreBucket(score) {
  if (score === null || score === undefined || score === "") return null;
  const value = Number(score);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  if (value < 60) return "0-59";
  if (value < 70) return "60-69";
  if (value < 80) return "70-79";
  if (value < 90) return "80-89";
  return "90-100";
}

export function buildEdgePerformanceGroup(items) {
  const scored = items.filter(item => item.edgeOutcome?.status === "WIN" || item.edgeOutcome?.status === "LOSS");
  const wins = scored.filter(item => item.edgeOutcome.status === "WIN").length;
  const rValues = scored.map(item => {
    const entry = Number(item.entry), stop = Number(item.stopPrice);
    const fallbackExit = item.edgeOutcome.status === "WIN" ? Number(item.targetPrice) : stop;
    const rawResolvedPrice = item.edgeOutcome.resolvedPrice;
    const resolvedPrice = rawResolvedPrice !== null && rawResolvedPrice !== undefined && rawResolvedPrice !== "" && Number.isFinite(Number(rawResolvedPrice)) ? Number(rawResolvedPrice) : fallbackExit;
    return calculateEdgeR({ isBuy: item.signal === "ACHAT", entry, stop, resolvedPrice });
  }).filter(Number.isFinite);
  const averageR = rValues.length ? rValues.reduce((sum, value) => sum + value, 0) / rValues.length : null;
  return { sample: scored.length, wins, losses: scored.length - wins,
    winRate: scored.length ? Number((wins / scored.length * 100).toFixed(1)) : null,
    averageR: averageR === null ? null : Number(averageR.toFixed(3)),
    expectancyR: averageR === null ? null : Number(averageR.toFixed(3)) };
}

/**
 * Retrospective instrument and score-band breakdowns.
 * Missing instrument metadata is assigned to the caller's legacy default,
 * never guessed from price values. Scores remain descriptive, not probabilities.
 */
export function buildEdgeInstrumentBreakdown(items, defaultInstrument = "UNKNOWN") {
  const alerts = (Array.isArray(items) ? items : []).filter(item => item?.alertSent === true);
  const groups = new Map();
  for (const item of alerts) {
    const rawInstrument = String(item.instrument || defaultInstrument || "UNKNOWN")
      .trim().toUpperCase().replace(/\\s+/g, "").replace("/", "");
    const instrument = rawInstrument || "UNKNOWN";
    if (!groups.has(instrument)) groups.set(instrument, []);
    groups.get(instrument).push(item);
  }

  const quality = sample => sample < 30
    ? "ÉCHANTILLON INSUFFISANT"
    : sample < 100
      ? "ÉCHANTILLON EN CONSTRUCTION"
      : "ÉCHANTILLON PLUS ÉTOFFÉ";

  return Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([instrument, group]) => {
    const wins = group.filter(item => item.edgeOutcome?.status === "WIN");
    const losses = group.filter(item => item.edgeOutcome?.status === "LOSS");
    const scored = [...wins, ...losses];
    const overall = buildEdgePerformanceGroup(scored);
    const scoreGroups = {};
    for (const item of scored) {
      const bucket = edgeScoreBucket(item.score);
      if (bucket) (scoreGroups[bucket] ||= []).push(item);
    }
    const byScore = Object.fromEntries(Object.entries(scoreGroups)
      .sort(([a], [b]) => Number(a.split("-")[0]) - Number(b.split("-")[0]))
      .map(([bucket, rows]) => [bucket, {
        ...buildEdgePerformanceGroup(rows),
        sampleQuality: quality(rows.length)
      }]));

    return [instrument, {
      ...overall,
      instrument,
      alertsTracked: group.length,
      pending: group.filter(item => !item.edgeOutcome || item.edgeOutcome.status === "PENDING").length,
      ambiguous: group.filter(item => item.edgeOutcome?.status === "AMBIGUOUS").length,
      expired: group.filter(item => item.edgeOutcome?.status === "EXPIRED").length,
      sampleQuality: quality(overall.sample),
      byScore
    }];
  }));
}
