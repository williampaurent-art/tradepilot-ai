/**
 * Research-only champion/challenger promotion gate.
 *
 * Compares candidate and champion on the SAME chronological out-of-sample
 * periods (preferably daily aggregates). It never changes live strategy
 * selection and never authorizes order execution.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const round = (value, digits = 4) => Number(value.toFixed(digits));

function summarize(rows) {
  const values = rows.map(row => row.netR);
  let equity = 0, peak = 0, maxDrawdownR = 0, streak = 0, maxLossStreak = 0;
  for (const value of values) {
    equity += value;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
    streak = value < 0 ? streak + 1 : 0;
    maxLossStreak = Math.max(maxLossStreak, streak);
  }
  return {
    periods: values.length,
    netR: round(values.reduce((a, b) => a + b, 0)),
    meanRPerPeriod: round(values.reduce((a, b) => a + b, 0) / values.length),
    maxDrawdownR: round(maxDrawdownR),
    maxLossStreak
  };
}

function pairedTStatistic(differences, maxLag = 5) {
  const n = differences.length;
  if (n < 2) return null;
  const mean = differences.reduce((a, b) => a + b, 0) / n;
  const centered = differences.map(value => value - mean);
  let longRunVariance = centered.reduce((sum, value) => sum + value * value, 0) / n;
  const lagLimit = Math.min(maxLag, n - 1);
  for (let lag = 1; lag <= lagLimit; lag++) {
    const covariance = centered.slice(lag).reduce((sum, value, index) =>
      sum + value * centered[index], 0) / n;
    const weight = 1 - lag / (lagLimit + 1);
    longRunVariance += 2 * weight * covariance;
  }
  if (!Number.isFinite(longRunVariance) || longRunVariance <= 1e-12) return null;
  return mean / Math.sqrt(longRunVariance / n);
}

function validCostLedger(row) {
  const costs = row?.costs;
  if (!costs || costs.verified !== true ||
      typeof costs.source !== "string" || !costs.source.trim() ||
      !["spreadR", "commissionR", "slippageR"].every(key =>
        finite(costs[key]) && costs[key] >= 0)) return false;
  if (!finite(row.grossR) || !finite(row.netR)) return false;
  const expected = row.grossR - costs.spreadR - costs.commissionR - costs.slippageR;
  return Math.abs(expected - row.netR) <= 0.0001;
}

/**
 * Each input row is one matched chronological period, ideally a UTC day:
 * { period: "2026-12-01", netR: 0.4 }.
 * Each row must include instrument, grossR and an explicit costs ledger:
 * { spreadR, commissionR, slippageR }; netR must equal grossR minus costs.
 * Explicit zero is accepted only when the source confirms that cost is zero.
 */
export function assessQuantumChampionChallenge({
  champion = [],
  candidate = [],
  minimumPeriods = 60,
  minimumTStatistic = 2,
  maxDrawdownMultiple = 1.2,
  maxLossStreakMultiple = 1.2,
  instrument
} = {}) {
  const invalid = (reason) => ({
    status: "INVALID_INPUT", blockers: [reason], liveTrading: false,
    promotion: "NONE"
  });
  if (!Array.isArray(champion) || !Array.isArray(candidate) ||
      !Number.isInteger(minimumPeriods) || minimumPeriods < 2 ||
      !finite(minimumTStatistic) || minimumTStatistic <= 0 ||
      !finite(maxDrawdownMultiple) || maxDrawdownMultiple < 1 ||
      !finite(maxLossStreakMultiple) || maxLossStreakMultiple < 1) {
    return invalid("Configuration ou séries invalides.");
  }
  const requestedInstrument = String(instrument || "").toUpperCase().replace("/", "");
  if (!["XAUUSD", "BTCUSD"].includes(requestedInstrument)) {
    return invalid("Un instrument explicite XAUUSD ou BTCUSD est requis.");
  }
  const normalize = rows => {
    const map = new Map();
    for (const row of rows) {
      if (!row || typeof row.period !== "string" || !row.period ||
          String(row.instrument || "").toUpperCase().replace("/", "") !== requestedInstrument ||
          !validCostLedger(row) || map.has(row.period)) return null;
      map.set(row.period, row.netR);
    }
    return map;
  };
  const championMap = normalize(champion);
  const candidateMap = normalize(candidate);
  if (!championMap || !candidateMap) return invalid("Instrument, périodes, coûts explicites ou rapprochement grossR/netR invalides.");
  const periods = [...championMap.keys()].filter(key => candidateMap.has(key)).sort();
  if (periods.length !== championMap.size || periods.length !== candidateMap.size) {
    return invalid("Champion et challenger doivent couvrir exactement les mêmes périodes.");
  }
  if (periods.length < minimumPeriods) {
    return {
      status: "INSUFFICIENT_DATA",
      blockers: ["Nombre de périodes hors-échantillon appariées insuffisant."],
      instrument: requestedInstrument,
      pairedPeriods: periods.length,
      liveTrading: false,
      promotion: "NONE"
    };
  }
  const championRows = periods.map(period => ({ period, netR: championMap.get(period) }));
  const candidateRows = periods.map(period => ({ period, netR: candidateMap.get(period) }));
  const championStats = summarize(championRows);
  const candidateStats = summarize(candidateRows);
  const differences = periods.map(period => candidateMap.get(period) - championMap.get(period));
  const tStatistic = pairedTStatistic(differences);
  const blockers = [];
  if (!(candidateStats.meanRPerPeriod > championStats.meanRPerPeriod)) {
    blockers.push("Le challenger ne surperforme pas le champion en rendement net moyen.");
  }
  if (!(tStatistic > minimumTStatistic)) {
    blockers.push("La surperformance appariée ne franchit pas le seuil statistique.");
  }
  const drawdownLimit = Math.max(0.01, championStats.maxDrawdownR) * maxDrawdownMultiple;
  if (candidateStats.maxDrawdownR > drawdownLimit) {
    blockers.push("Le drawdown du challenger dépasse la limite relative au champion.");
  }
  const streakLimit = Math.max(1, championStats.maxLossStreak) * maxLossStreakMultiple;
  if (candidateStats.maxLossStreak > streakLimit) {
    blockers.push("La série perdante du challenger dépasse la limite relative au champion.");
  }
  return {
    status: blockers.length ? "REJECTED" : "PAPER_SHADOW_CANDIDATE",
    blockers,
    instrument: requestedInstrument,
    pairedPeriods: periods.length,
    champion: championStats,
    candidate: candidateStats,
    pairedMeanDifferenceR: round(differences.reduce((a, b) => a + b, 0) / differences.length),
    pairedTStatistic: tStatistic === null ? null : round(tStatistic, 3),
    methodology: "Comparaison appariée par instrument et périodes chronologiques identiques. Chaque ligne doit fournir grossR et un ledger explicite spreadR, commissionR, slippageR; netR est recalculé et vérifié. Statistique t appariée avec variance long-terme Newey-West (retards jusqu'à 5), plus robuste à l'autocorrélation mais non suffisante seule pour une promotion réelle.",
    promotion: blockers.length ? "NONE" : "PAPER_SHADOW_ONLY",
    liveTrading: false
  };
}
