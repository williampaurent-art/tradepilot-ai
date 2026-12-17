/**
 * Conservative transaction-cost model for offline strategy research.
 * All price-distance fields use instrument quote units. Cash commission is
 * converted using explicit contract metadata supplied by the caller.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);

export function estimateQuantumExecutionCost({
  bid, ask, fallbackSpread = 0, spreadStressMultiplier = 1,
  slippagePerSide = 0, commissionRoundTripCash = 0,
  cashValuePerPriceUnitPerLot = 1, lots = 1,
  latencyAdversePrice = 0, extraCostPrice = 0
} = {}) {
  const values = [fallbackSpread, spreadStressMultiplier, slippagePerSide,
    commissionRoundTripCash, cashValuePerPriceUnitPerLot, lots,
    latencyAdversePrice, extraCostPrice];
  if (values.some(value => !finite(value)) || fallbackSpread < 0 ||
      spreadStressMultiplier < 1 || slippagePerSide < 0 ||
      commissionRoundTripCash < 0 || cashValuePerPriceUnitPerLot <= 0 ||
      lots <= 0 || latencyAdversePrice < 0 || extraCostPrice < 0) {
    return { status: "INVALID", reason: "Paramètres de coûts invalides." };
  }
  const hasBidAsk = finite(bid) && finite(ask) && bid > 0 && ask >= bid;
  if ((bid !== undefined || ask !== undefined) && !hasBidAsk) {
    return { status: "INVALID", reason: "Bid/ask observé invalide." };
  }
  const observedSpread = hasBidAsk ? ask - bid : fallbackSpread;
  const components = {
    spread: observedSpread * spreadStressMultiplier,
    slippage: 2 * slippagePerSide,
    commission: commissionRoundTripCash / (cashValuePerPriceUnitPerLot * lots),
    latencyAdverseMove: latencyAdversePrice,
    extraStress: extraCostPrice
  };
  const total = Object.values(components).reduce((sum, value) => sum + value, 0);
  return {
    status: "OK",
    totalPriceUnits: Number(total.toFixed(8)),
    components: Object.fromEntries(Object.entries(components).map(([key, value]) => [key, Number(value.toFixed(8))])),
    source: hasBidAsk ? "OBSERVED_BID_ASK" : "CONFIGURED_FALLBACK_SPREAD",
    note: "Estimation de friction, pas une exécution réelle."
  };
}
