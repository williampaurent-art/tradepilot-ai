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

function pairedTStatistic(differences) {
  const n = differences.length;
  if (n < 2) return null;
  const mean = differences.reduce((a, b) => a + b, 0) / n;
  const variance = differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(variance);
  if (sd === 0) return mean > 0 ? Infinity : mean < 0 ? -Infinity : 0;
  return mean / (sd / Math.sqrt(n));
}

/**
 * Each input row is one matched chronological period, ideally a UTC day:
 * { period: "2026-12-01", netR: 0.4 }.
 * Values must already include spread, commission and slippage.
 */
export function assessQuantumChampionChallenge({
  champion = [],
  candidate = [],
  minimumPeriods = 60,
  minimumTStatistic = 2,
  maxDrawdownMultiple = 1.2,
  maxLossStreakMultiple = 1.2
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
  const normalize = rows => {
    const map = new Map();
    for (const row of rows) {
      if (!row || typeof row.period !== "string" || !row.period ||
          !finite(row.netR) || map.has(row.period)) return null;
      map.set(row.period, row.netR);
    }
    return map;
  };
  const championMap = normalize(champion);
  const candidateMap = normalize(candidate);
  if (!championMap || !candidateMap) return invalid("Périodes dupliquées ou valeurs netR invalides.");
  const periods = [...championMap.keys()].filter(key => candidateMap.has(key)).sort();
  if (periods.length !== championMap.size || periods.length !== candidateMap.size) {
    return invalid("Champion et challenger doivent couvrir exactement les mêmes périodes.");
  }
  if (periods.length < minimumPeriods) {
    return {
      status: "INSUFFICIENT_DATA",
      blockers: ["Nombre de périodes hors-échantillon appariées insuffisant."],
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
    pairedPeriods: periods.length,
    champion: championStats,
    candidate: candidateStats,
    pairedMeanDifferenceR: round(differences.reduce((a, b) => a + b, 0) / differences.length),
    pairedTStatistic: Number.isFinite(tStatistic) ? round(tStatistic, 3) : tStatistic,
    methodology: "Comparaison appariée sur périodes chronologiques identiques; les netR doivent intégrer spread, commissions et slippage. Le t-statistique simple ne corrige pas l'autocorrélation: compléter par bootstrap par blocs avant toute promotion.",
    promotion: blockers.length ? "NONE" : "PAPER_SHADOW_ONLY",
    liveTrading: false
  };
}
