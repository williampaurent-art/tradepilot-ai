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


// Breakdowns are descriptive only; small samples are explicitly flagged.
export function buildEdgeBreakdowns(items = []) {
  const scored = items.filter(item => item?.alertSent === true &&
    ["WIN", "LOSS"].includes(item.edgeOutcome?.status));
  const summarize = (group) => {
    const wins = group.filter(item => item.edgeOutcome.status === "WIN").length;
    const rValues = group.map(item => {
      const entry = Number(item.entry), stop = Number(item.stopPrice);
      const fallback = item.edgeOutcome.status === "WIN" ? Number(item.targetPrice) : stop;
      const exit = Number.isFinite(Number(item.edgeOutcome.resolvedPrice))
        ? Number(item.edgeOutcome.resolvedPrice) : fallback;
      return calculateEdgeR({ isBuy: item.signal === "ACHAT", entry, stop, resolvedPrice: exit });
    }).filter(Number.isFinite);
    const averageR = rValues.length ? rValues.reduce((sum, value) => sum + value, 0) / rValues.length : null;
    return {
      sample: group.length, wins, losses: group.length - wins,
      winRate: group.length ? Number((wins / group.length * 100).toFixed(1)) : null,
      averageR: averageR === null ? null : Number(averageR.toFixed(3)),
      sampleQuality: group.length < 30 ? "INSUFFISANT" : group.length < 100 ? "EN_CONSTRUCTION" : "PLUS_ETOFFE"
    };
  };
  const groupBy = keyFn => {
    const groups = new Map();
    for (const item of scored) {
      const key = keyFn(item);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    return Object.fromEntries([...groups.entries()].sort((a,b) => a[0].localeCompare(b[0]))
      .map(([key, group]) => [key, summarize(group)]));
  };
  const scoreBand = item => {
    const score = Number(item.score);
    if (!Number.isFinite(score)) return "NON_CLASSE";
    if (score < 60) return "<60";
    if (score < 70) return "60-69";
    if (score < 80) return "70-79";
    if (score < 90) return "80-89";
    return "90+";
  };
  return {
    byInstrument: groupBy(item => String(item.instrument || "INSTRUMENT_INCONNU")),
    byScoreBand: groupBy(scoreBand)
  };
}
