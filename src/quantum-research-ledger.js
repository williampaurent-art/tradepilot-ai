/**
 * TradePilot quantitative research ledger.
 *
 * Builds a transparent gross-R proxy from the existing M1 paper outcomes.
 * It deliberately does NOT feed this proxy into the champion/challenger
 * promotion gate because historical bid/ask, commissions and slippage are
 * unavailable. A separate cost-complete shadow ledger is required first.
 */
const RESOLVED = new Set(["WIN", "LOSS"]);
const finite = value => Number.isFinite(Number(value));

export function buildQuantumResearchLedger(samples = []) {
  const rows = Array.isArray(samples) ? samples : [];
  const daily = new Map();
  let validResolved = 0;
  let missingRiskPlan = 0;
  let pending = 0;
  let timeouts = 0;

  for (const sample of rows) {
    if (sample?.outcome === "PENDING") { pending++; continue; }
    if (sample?.outcome === "TIMEOUT") { timeouts++; continue; }
    if (!RESOLVED.has(sample?.outcome)) continue;
    const timestamp = Number(sample.createdAt);
    const stop = Number(sample.stopMove);
    const target = Number(sample.targetMove);
    if (!Number.isFinite(timestamp) || !Number.isFinite(stop) || stop <= 0 ||
        !Number.isFinite(target) || target <= 0) {
      missingRiskPlan++;
      continue;
    }
    const day = new Date(timestamp).toISOString().slice(0, 10);
    if (!daily.has(day)) daily.set(day, {
      period: day, trades: 0, wins: 0, losses: 0, grossRProxy: 0
    });
    const bucket = daily.get(day);
    bucket.trades++;
    if (sample.outcome === "WIN") {
      bucket.wins++;
      bucket.grossRProxy += target / stop;
    } else {
      bucket.losses++;
      bucket.grossRProxy -= 1;
    }
    validResolved++;
  }

  const periods = [...daily.values()].sort((a, b) => a.period.localeCompare(b.period))
    .map(day => ({
      ...day,
      grossRProxy: Number(day.grossRProxy.toFixed(4)),
      winRate: day.trades ? Number((day.wins / day.trades * 100).toFixed(1)) : null
    }));

  return {
    status: validResolved ? "BASELINE_GROSS_PROXY_ONLY" : "COLLECTING_BASELINE",
    baseline: {
      source: "CONFIRMED_SIGNAL_M1_OHLC_PAPER_OUTCOMES",
      resolvedTrades: validResolved,
      periods: periods.length,
      pending,
      timeouts,
      missingRiskPlan,
      daily: periods
    },
    challenger: {
      status: "NOT_TRACKED",
      reason: "Aucune stratégie challenger isolée n'enregistre encore ses propres signaux fantômes et résultats."
    },
    promotion: "NONE",
    liveTrading: false,
    blockers: [
      "Le journal actuel est une simulation OHLC M1, pas un relevé d'exécutions réelles.",
      "Les coûts complets (bid/ask historique, commissions et slippage) ne sont pas disponibles.",
      "Aucun challenger indépendant n'est encore suivi sur les mêmes périodes."
    ],
    gateReady: false,
    nextRequiredStep: "Enregistrer séparément les prédictions fantômes du challenger et leurs résultats sur les mêmes périodes, avec coûts de transaction modélisés."
  };
}
