const FALSE_BREAKOUT_ENTRY_BLOCKS = Object.freeze({
  ACHAT: "FAUSSE_CASSURE_HAUSSIERE",
  VENTE: "FAUSSE_CASSURE_BAISSIERE"
});

const PENDING_BREAKOUT_DIRECTIONS = Object.freeze({
  ACHAT: "HAUSSIER",
  VENTE: "BAISSIER"
});

/**
 * Hard-veto entries that conflict with a detected failed breakout, or that
 * chase a breakout which has not yet earned confirmation. This never reverses
 * the signal: a rejected BUY is not automatically a SELL (and vice versa).
 */
export function getFalseBreakoutEntryBlock(
  signal,
  marketPhase,
  breakoutState = null,
  breakoutDirection = null
) {
  if (FALSE_BREAKOUT_ENTRY_BLOCKS[signal] === marketPhase) {
    return signal === "ACHAT"
      ? "Fausse cassure haussière détectée : achat bloqué jusqu'à une nouvelle confirmation structurelle."
      : "Fausse cassure baissière détectée : vente bloquée jusqu'à une nouvelle confirmation structurelle.";
  }

  if (
    breakoutState === "EN_ATTENTE_CONFIRMATION" &&
    PENDING_BREAKOUT_DIRECTIONS[signal] === breakoutDirection
  ) {
    return signal === "ACHAT"
      ? "Cassure haussière non confirmée : achat bloqué en attendant un suivi ou un retest valide."
      : "Cassure baissière non confirmée : vente bloquée en attendant un suivi ou un retest valide.";
  }

  return null;
}
