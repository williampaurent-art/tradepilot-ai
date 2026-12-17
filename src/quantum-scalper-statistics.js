/**
 * Statistical reporting and conservative promotion gates for Quantum Scalper.
 * These metrics describe observed outcomes only; they are not forecasts.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const round = (value, digits = 3) => Number(value.toFixed(digits));

export function wilsonInterval(successes, trials, z = 1.96) {
  if (!Number.isInteger(successes) || !Number.isInteger(trials) ||
      trials < 1 || successes < 0 || successes > trials ||
      !finite(z) || z <= 0) return null;
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) / trials) + z2 / (4 * trials * trials)) / denominator;
  return { lower: round(Math.max(0, center - margin), 4), upper: round(Math.min(1, center + margin), 4), confidenceLevel: 0.95 };
}

export function buildQuantumPerformanceReport(outcomes = []) {
  const closed = outcomes.filter(row =>
    ["WIN", "LOSS", "FLAT"].includes(row?.status) && finite(row.netR)
  );
  const wins = closed.filter(row => row.status === "WIN").length;
  const losses = closed.filter(row => row.status === "LOSS").length;
  const grossProfitR = closed.reduce((sum, row) => sum + Math.max(0, row.netR), 0);
  const grossLossR = closed.reduce((sum, row) => sum + Math.min(0, row.netR), 0);
  const netR = closed.reduce((sum, row) => sum + row.netR, 0);
  const avgR = closed.length ? netR / closed.length : null;
  let equity = 0, peak = 0, maxDrawdownR = 0, currentLossStreak = 0, maxLossStreak = 0;
  for (const row of closed) {
    equity += row.netR;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
    currentLossStreak = row.netR < 0 ? currentLossStreak + 1 : 0;
    maxLossStreak = Math.max(maxLossStreak, currentLossStreak);
  }
  return {
    sampleSize: closed.length,
    wins,
    losses,
    flats: closed.length - wins - losses,
    observedWinRate: closed.length ? round(wins / closed.length, 4) : null,
    winRateWilson95: wilsonInterval(wins, closed.length),
    netR: round(netR),
    expectancyRPerTrade: avgR === null ? null : round(avgR, 4),
    profitFactor: grossLossR < 0 ? round(grossProfitR / Math.abs(grossLossR), 3) : grossProfitR > 0 ? null : 0,
    maxDrawdownR: round(maxDrawdownR),
    maxConsecutiveLosses: maxLossStreak,
    pending: outcomes.filter(row => row?.status === "PENDING").length,
    invalid: outcomes.filter(row => row?.status === "INVALID").length,
    note: "Statistiques descriptives sur les trades clôturés, après coûts renseignés. Elles ne garantissent aucun résultat futur."
  };
}

/**
 * Conservative gate for moving from historical research to forward paper
 * trading. It never authorizes live execution.
 */
export function assessQuantumPaperReadiness({
  outOfSampleOutcomes = [],
  minimumSample = 100,
  minimumProfitFactor = 1.2,
  maximumDrawdownR = 10
} = {}) {
  const report = buildQuantumPerformanceReport(outOfSampleOutcomes);
  const blockers = [];
  if (!Number.isInteger(minimumSample) || minimumSample < 1 ||
      !finite(minimumProfitFactor) || minimumProfitFactor <= 1 ||
      !finite(maximumDrawdownR) || maximumDrawdownR <= 0) {
    return { status: "INVALID_CONFIGURATION", blockers: ["Paramètres de validation invalides."], report, liveTrading: false };
  }
  if (report.sampleSize < minimumSample) blockers.push("Échantillon hors-échantillon insuffisant.");
  if (!(report.expectancyRPerTrade > 0)) blockers.push("Espérance nette hors-échantillon non positive.");
  if (!(report.profitFactor >= minimumProfitFactor)) blockers.push("Profit factor hors-échantillon sous le seuil.");
  if (!(report.maxDrawdownR <= maximumDrawdownR)) blockers.push("Drawdown hors-échantillon supérieur à la limite.");
  return {
    status: blockers.length ? "NOT_READY" : "PAPER_TRADING_CANDIDATE",
    blockers,
    report,
    interpretation: "Un résultat favorable autorise uniquement une phase de paper trading surveillée, jamais le trading réel automatique.",
    liveTrading: false
  };
}
