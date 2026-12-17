/**
 * Conservative transaction-cost model for offline strategy research.
 *
 * All price-distance fields use the instrument's quoted price units.
 * Commission is supplied as a round-trip cash amount and converted using
 * cashValuePerPriceUnitPerLot and lots. No broker contract assumptions are
 * inferred: callers must provide instrument-specific metadata.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);

export function estimateQuantumExecutionCost({
  bid,
  ask,
  fallbackSpread = 0,
  spreadStressMultiplier = 1,
  slippagePerSide = 0,
  commissionRoundTripCash = 0,
  cashValuePerPriceUnitPerLot = 1,
  lots = 1,
  latencyAdversePrice = 0,
  extraCostPrice = 0
} = {}) {
  const values = [fallbackSpread, spreadStressMultiplier, slippagePerSide,
    commissionRoundTripCash, cashValuePerPriceUnitPerLot, lots,
    latencyAdversePrice, extraCostPrice];
  if (values.some(value => !finite(value)) ||
      fallbackSpread < 0 || spreadStressMultiplier < 1 ||
      slippagePerSide < 0 || commissionRoundTripCash < 0 ||
      cashValuePerPriceUnitPerLot <= 0 || lots <= 0 ||
      latencyAdversePrice < 0 || extraCostPrice < 0) {
    return { status: "INVALID", reason: "Paramètres de coûts invalides." };
  }

  const hasBidAsk = finite(bid) && finite(ask) && bid > 0 && ask >= bid;
  if ((bid !== undefined || ask !== undefined) && !hasBidAsk) {
    return { status: "INVALID", reason: "Bid/ask observé invalide." };
  }
  const observedSpread = hasBidAsk ? ask - bid : fallbackSpread;
  const spreadCost = observedSpread * spreadStressMultiplier;
  const slippageCost = 2 * slippagePerSide;
  const commissionCost = commissionRoundTripCash /
    (cashValuePerPriceUnitPerLot * lots);
  const total = spreadCost + slippageCost + commissionCost +
    latencyAdversePrice + extraCostPrice;

  return {
    status: "OK",
    totalPriceUnits: Number(total.toFixed(8)),
    components: {
      spread: Number(spreadCost.toFixed(8)),
      slippage: Number(slippageCost.toFixed(8)),
      commission: Number(commissionCost.toFixed(8)),
      latencyAdverseMove: Number(latencyAdversePrice.toFixed(8)),
      extraStress: Number(extraCostPrice.toFixed(8))
    },
    source: hasBidAsk ? "OBSERVED_BID_ASK" : "CONFIGURED_FALLBACK_SPREAD",
    note: "Estimation de friction, pas une exécution réelle. Le modèle dépend de métadonnées contractuelles exactes."
  };
}
