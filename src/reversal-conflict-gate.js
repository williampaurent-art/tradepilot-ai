/**
 * Prevents a directional entry when a strong, independent M1 reversal cluster
 * directly conflicts with it. A single weak reversal cue is not enough.
 * This gate only changes the proposed side to WAIT; it never flips direction.
 */
export function getReversalConflictBlock(signal, reversal = {}, m1Trend = null) {
  if (signal !== "ACHAT" && signal !== "VENTE") return null;

  const opposingScore = signal === "ACHAT"
    ? Number(reversal.bearishScore || 0)
    : Number(reversal.bullishScore || 0);
  const opposingTrend = signal === "ACHAT" ? m1Trend === "BAISSIER" : m1Trend === "HAUSSIER";
  const sweptAndEngulfed = signal === "ACHAT"
    ? reversal.sweptHigh === true && reversal.bearishEngulfing === true
    : reversal.sweptLow === true && reversal.bullishEngulfing === true;

  // Require either a strong reversal score plus opposite M1 trend, or two
  // independent structural/candle cues. A lone sweep/engulfing/RSI cue waits.
  if (!((opposingScore >= 26 && opposingTrend) || sweptAndEngulfed)) return null;

  return signal === "ACHAT"
    ? "Conflit de retournement M1 baissier : achat suspendu (confluence de signaux opposés)."
    : "Conflit de retournement M1 haussier : vente suspendue (confluence de signaux opposés).";
}
