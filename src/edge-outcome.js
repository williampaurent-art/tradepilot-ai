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
