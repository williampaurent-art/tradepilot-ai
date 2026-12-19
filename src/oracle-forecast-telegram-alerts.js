const finite = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

/**
 * Build a Telegram watch alert from Oracle's forward-looking conditional
 * scenario. Relative ranking scores are deliberately never called probabilities.
 */
export function buildOracleForecastAlert(forecast, options = {}) {
  const minimumRankScore = Number.isFinite(Number(options.minimumRankScore))
    ? Number(options.minimumRankScore) : 65;
  const minimumRankMargin = Number.isFinite(Number(options.minimumRankMargin))
    ? Number(options.minimumRankMargin) : 12;
  const minimumAgents = Number.isFinite(Number(options.minimumAgents))
    ? Number(options.minimumAgents) : 4;
  const maxQuoteAgeSeconds = Number.isFinite(Number(options.maxQuoteAgeSeconds))
    ? Number(options.maxQuoteAgeSeconds) : 60;

  if (!forecast || forecast.status !== "SCENARIOS_CONDITIONNELS") return null;
  const rawQuoteAge = forecast.dataCoverage?.quoteAgeSeconds;
  if (!finite(rawQuoteAge)) return null;
  const quoteAge = Number(rawQuoteAge);
  if (quoteAge < 0 || quoteAge > maxQuoteAgeSeconds) return null;
  const availableAgents = Number(forecast.agentCoverage?.available);
  if (!finite(availableAgents) || availableAgents < minimumAgents) return null;

  const scenarios = Array.isArray(forecast.scenarios) ? forecast.scenarios : [];
  const ranked = scenarios
    .filter(item => item && ["HAUSSIER", "BAISSIER", "NEUTRE"].includes(item.direction) && finite(item.rankScore))
    .sort((a, b) => Number(b.rankScore) - Number(a.rankScore));
  const top = ranked[0];
  const runnerUp = ranked[1];
  if (!top || !runnerUp || !["HAUSSIER", "BAISSIER"].includes(top.direction)) return null;

  const rankScore = Number(top.rankScore);
  const rankMargin = rankScore - Number(runnerUp.rankScore);
  if (rankScore < minimumRankScore || rankMargin < minimumRankMargin) return null;
  if (!finite(forecast.reference?.price) || !finite(forecast.reference?.anchorTime)) return null;
  if (!finite(top.targetPrice) || !top.trigger || !top.invalidation) return null;

  return {
    id: [forecast.instrument || "XAUUSD", forecast.reference.anchorTime, top.direction].join(":"),
    instrument: forecast.instrument || "XAUUSD",
    direction: top.direction,
    generatedAt: forecast.generatedAt || new Date().toISOString(),
    anchorTime: Number(forecast.reference.anchorTime),
    referencePrice: Number(forecast.reference.price),
    targetPrice: Number(top.targetPrice),
    targetZone: top.targetZone || null,
    trigger: String(top.trigger),
    invalidation: String(top.invalidation),
    rankScore,
    rankMargin,
    alignedAgents: Number(top.alignedAgents) || 0,
    availableAgents,
    quoteAgeSeconds: quoteAge,
    horizonMinutes: Array.isArray(top.horizonMinutes) ? top.horizonMinutes : [5, 15, 60, 240],
    evidence: Array.isArray(top.evidence) ? top.evidence.slice(0, 5) : []
  };
}

export function shouldSendOracleForecastAlert(alert, previous = null, options = {}) {
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const minimumIntervalMs = Number.isFinite(Number(options.minimumIntervalMs))
    ? Math.max(0, Number(options.minimumIntervalMs))
    : 2 * 60 * 60 * 1000;
  if (!alert?.id || previous?.forecastId === alert.id) return false;
  const previousSentAt = Date.parse(previous?.sentAt || "");
  if (Number.isFinite(previousSentAt) && now - previousSentAt < minimumIntervalMs) return false;
  return true;
}

export function buildOracleForecastTelegramMessage(alert) {
  if (!alert) return "";
  const direction = alert.direction === "HAUSSIER" ? "HAUSSIER" : "BAISSIER";
  const symbol = alert.instrument === "BTCUSD" ? "BTC/USD" : alert.instrument;
  const target = alert.targetZone && finite(alert.targetZone.low) && finite(alert.targetZone.high)
    ? Number(alert.targetZone.low).toFixed(2) + " – " + Number(alert.targetZone.high).toFixed(2)
    : Number(alert.targetPrice).toFixed(2);
  const horizon = alert.horizonMinutes.length
    ? alert.horizonMinutes.map(value => Number(value) >= 60 ? (Number(value) / 60) + " h" : Number(value) + " min").join(" / ")
    : "intraday";
  return [
    "TRADEPILOT ORACLE — " + symbol,
    "🔭 SCÉNARIO ANTICIPÉ " + direction,
    "Prix de référence : " + Number(alert.referencePrice).toFixed(2),
    "Zone cible structurelle : " + target,
    "Horizon étudié : " + horizon,
    "Déclencheur à surveiller : " + alert.trigger,
    "Invalidation du scénario : " + alert.invalidation,
    "Classement relatif Oracle : " + alert.rankScore + "/100 (écart " + alert.rankMargin + " pts ; PAS une probabilité).",
    "Agents disponibles : " + alert.availableAgents + " · Cotation âgée de " + Math.round(alert.quoteAgeSeconds) + " s",
    ...alert.evidence.slice(0, 3).map(item => "• " + item),
    "Scénario conditionnel : ce message anticipe une trajectoire possible, ce n'est pas un ordre ni un signal d'entrée. Attendre le déclencheur et surveiller l'invalidation."
  ].join("\n");
}
