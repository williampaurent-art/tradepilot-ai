const FALSE_BREAKOUT_ENTRY_BLOCKS = Object.freeze({
  ACHAT: "FAUSSE_CASSURE_HAUSSIERE",
  VENTE: "FAUSSE_CASSURE_BAISSIERE"
});

const DIRECTIONS = Object.freeze({
  ACHAT: "HAUSSIER",
  VENTE: "BAISSIER"
});

/**
 * Hard veto for entries that contradict the M15 market structure.
 * A candidate breakout is not treated as a confirmed breakout: wait for
 * follow-through or a defended retest. Never reverse a blocked signal.
 */
export function getFalseBreakoutEntryBlock(signal, marketPhase, structure = {}) {
  if (FALSE_BREAKOUT_ENTRY_BLOCKS[signal] === marketPhase) {
    return signal === "ACHAT"
      ? "Fausse cassure haussière détectée : achat bloqué jusqu'à une nouvelle confirmation structurelle."
      : "Fausse cassure baissière détectée : vente bloquée jusqu'à une nouvelle confirmation structurelle.";
  }

  const expectedDirection = DIRECTIONS[signal];
  if (!expectedDirection) return null;

  if (structure.breakoutState === "EN_ATTENTE_CONFIRMATION" &&
      structure.breakoutDirection === expectedDirection) {
    return signal === "ACHAT"
      ? "Cassure haussière non confirmée : attendre un suivi de clôture ou un retest défendu avant achat."
      : "Cassure baissière non confirmée : attendre un suivi de clôture ou un retest défendu avant vente.";
  }

  if (structure.regime === "TRANSITION" &&
      !["CONFIRMEE", "RETEST"].includes(structure.breakoutState)) {
    return "Marché en transition sans cassure confirmée : entrée directionnelle suspendue.";
  }

  return null;
}
