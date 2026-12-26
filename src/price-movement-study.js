export const MOVEMENT_TARGETS = [5, 10];
export const MOVEMENT_HORIZONS_MINUTES = [5, 10, 15, 30];
const PENDING = "PENDING";
const terminal = new Set(["UP_FIRST", "DOWN_FIRST", "AMBIGUOUS", "NO_TOUCH"]);

export function createMovementStudy(entryMid, createdAt) {
  const entry = Number(entryMid);
  if (!Number.isFinite(entry) || entry <= 0) return null;
  const results = {};
  for (const horizon of MOVEMENT_HORIZONS_MINUTES) {
    for (const points of MOVEMENT_TARGETS) {
      results[`${horizon}m_${points}p`] = {
        horizonMinutes: horizon, targetPoints: points,
        upperPrice: Number((entry + points).toFixed(4)),
        lowerPrice: Number((entry - points).toFixed(4)),
        outcome: PENDING, resolvedAt: null
      };
    }
  }
  return { version: 1, entryMid: entry, createdAt, results };
}

/**
 * Resolves both directions independently for each fixed point target and
 * time horizon. A candle touching both barriers is ambiguous, never guessed.
 */
export function updateMovementStudies(sample, candles = [], now = Date.now()) {
  const study = sample?.movementStudy;
  if (!study || !study.results || !Number.isFinite(Number(study.entryMid))) return study || null;
  const entryTime = Number(sample.firstEligibleBarTime);
  if (!Number.isFinite(entryTime)) return study;

  for (const result of Object.values(study.results)) {
    if (result.outcome !== PENDING) continue;
    const deadline = Number(sample.createdAt) + result.horizonMinutes * 60_000;
    const eligible = candles.filter(bar =>
      Number.isFinite(Number(bar?.time)) &&
      bar.time >= entryTime &&
      bar.time + 60_000 <= deadline &&
      bar.time + 60_000 <= now
    ).sort((a, b) => a.time - b.time);

    for (const bar of eligible) {
      const up = Number(bar.high) >= result.upperPrice;
      const down = Number(bar.low) <= result.lowerPrice;
      if (up && down) {
        result.outcome = "AMBIGUOUS";
        result.resolvedAt = bar.time;
        break;
      }
      if (up) {
        result.outcome = "UP_FIRST";
        result.resolvedAt = bar.time;
        break;
      }
      if (down) {
        result.outcome = "DOWN_FIRST";
        result.resolvedAt = bar.time;
        break;
      }
    }
    if (result.outcome === PENDING && now >= deadline) {
      result.outcome = "NO_TOUCH";
      result.resolvedAt = deadline;
    }
  }
  return study;
}

export function summarizeMovementStudies(samples = []) {
  const groups = [];
  for (const horizon of MOVEMENT_HORIZONS_MINUTES) {
    for (const points of MOVEMENT_TARGETS) {
      const rows = (Array.isArray(samples) ? samples : [])
        .map(sample => sample?.movementStudy?.results?.[`${horizon}m_${points}p`])
        .filter(Boolean);
      const count = outcome => rows.filter(row => row.outcome === outcome).length;
      const upFirst = count("UP_FIRST");
      const downFirst = count("DOWN_FIRST");
      const ambiguous = count("AMBIGUOUS");
      const noTouch = count("NO_TOUCH");
      const pending = count(PENDING);
      const directional = upFirst + downFirst;
      groups.push({
        horizonMinutes: horizon,
        targetPoints: points,
        upFirst, downFirst, ambiguous, noTouch, pending,
        directionalSamples: directional,
        upFirstRate: directional ? Number((upFirst / directional * 100).toFixed(1)) : null,
        downFirstRate: directional ? Number((downFirst / directional * 100).toFixed(1)) : null,
        status: directional >= 20 ? "OBSERVATION_AVAILABLE" : "COLLECTING"
      });
    }
  }
  return {
    method: "Pour chaque signal confirmé, comparaison symétrique de +5/-5 et +10/-10 points depuis le prix médian d'entrée, sur 5/10/15/30 minutes.",
    groups,
    minimumDirectionalSamples: 20,
    interpretation: "Les taux sont descriptifs. Les bougies M1 ne révèlent pas l'ordre des mouvements à l'intérieur d'une même bougie; ces cas sont classés ambigus. Aucun résultat n'est une probabilité garantie."
  };
}
