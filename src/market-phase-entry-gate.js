const FALSE_BREAKOUT_ENTRY_BLOCKS = Object.freeze({
  ACHAT: "FAUSSE_CASSURE_HAUSSIERE",
  VENTE: "FAUSSE_CASSURE_BAISSIERE"
});

/**
 * Return a hard-veto reason when a proposed entry follows the wrong side
 * of a detected false breakout. The function intentionally does not reverse
 * the signal: a failed bullish breakout is not automatically a SELL.
 */
export function getFalseBreakoutEntryBlock(signal, marketPhase) {
  if (FALSE_BREAKOUT_ENTRY_BLOCKS[signal] === marketPhase) {
    return signal === "ACHAT"
      ? "Fausse cassure haussière détectée : achat bloqué jusqu'à une nouvelle confirmation structurelle."
      : "Fausse cassure baissière détectée : vente bloquée jusqu'à une nouvelle confirmation structurelle.";
  }
  return null;
}
