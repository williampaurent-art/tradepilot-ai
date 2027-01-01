const finite = value => typeof value === "number" && Number.isFinite(value);

/**
 * Read-only bridge between Predator's forward shadow journal and the
 * production confirmed-signal Telegram message. It never creates or validates
 * an entry; it only reports recent experimental agreement or disagreement.
 */
export function buildPredatorTelegramContext(shadowStatus, signal, now = Date.now()) {
  const evaluation = shadowStatus?.lastEvaluation;
  const signalTs = Number(evaluation?.signalTs);
  const completedAt = (signalTs + 60) * 1000;
  if (shadowStatus?.ok !== true || shadowStatus?.mode !== "SHADOW_ONLY" ||
      !finite(signalTs) || !finite(completedAt) || completedAt > now + 30_000 ||
      now - completedAt > 6 * 60_000) {
    return Object.freeze({ status: "UNAVAILABLE", direction: "WAIT", alignment: "NOT_CHECKED", reason: "Observation Predator absente ou trop ancienne." });
  }
  const direction = ["BUY", "SELL"].includes(evaluation.action) ? evaluation.action : "WAIT";
  const mainDirection = signal?.signal === "ACHAT" ? "BUY" : signal?.signal === "VENTE" ? "SELL" : "WAIT";
  const alignment = direction === "WAIT" ? "NO_SETUP"
    : mainDirection === "WAIT" ? "MAIN_WAIT"
      : direction === mainDirection ? "CONCORDANT" : "DIVERGENT";
  return Object.freeze({
    status: "FRESH_SHADOW_OBSERVATION", direction, alignment,
    signalTs, reason: typeof evaluation.reason === "string" ? evaluation.reason : null
  });
}

export function formatPredatorTelegramContext(context) {
  if (!context || context.status !== "FRESH_SHADOW_OBSERVATION") {
    return ["🧪 Predator LAB : observation indisponible / périmée — aucune confirmation ajoutée."];
  }
  const direction = context.direction === "BUY" ? "ACHAT" : context.direction === "SELL" ? "VENTE" : "ATTENTE";
  const alignment = context.alignment === "CONCORDANT" ? "concorde avec le moteur principal"
    : context.alignment === "DIVERGENT" ? "DIVERGENCE avec le moteur principal"
      : context.alignment === "MAIN_WAIT" ? "moteur principal en attente"
        : "aucune configuration Predator";
  return [
    "🧪 Predator LAB (simulation) : " + direction,
    "Lecture croisée : " + alignment,
    "⚠️ Recherche expérimentale uniquement — ne constitue pas un signal d'entrée."
  ];
}
