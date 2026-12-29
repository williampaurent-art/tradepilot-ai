/**
 * Prevents a directional entry when M1 reversal evidence conflicts with it.
 * A strong multi-cue reversal is sufficient on its own; a single sweep cue
 * becomes a veto only when M1 trend has also turned against the proposed side.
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

  // Do not require EMA/trend confirmation after a multi-cue reversal cluster:
  // that would make the early-reversal detector wait until the move is late.
  // A lone 18-point cue still needs the M1 trend to agree before vetoing.
  if (!(opposingScore >= 26 || (opposingScore >= 18 && opposingTrend) || sweptAndEngulfed)) return null;

  return signal === "ACHAT"
    ? "Conflit de retournement M1 baissier : achat suspendu (confluence de signaux opposés)."
    : "Conflit de retournement M1 haussier : vente suspendue (confluence de signaux opposés).";
}
