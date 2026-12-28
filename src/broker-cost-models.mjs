/**
 * Ultima Markets standard XAUUSD STP research cost calibration.
 *
 * This adapter converts an observed MT5 spread (broker points) into the
 * abstract price-unit costs expected by signal-backtest.mjs.
 * It deliberately refuses to invent a spread or slippage assumption.
 *
 * Standard XAUUSD contract reference: 100 troy ounces per lot.
 * STP commission: 0 USD/lot according to broker's published account schedule.
 * Confirm the live symbol specification in MT5 before using this adapter.
 */
export const ULTIMA_XAUUSD_STP_REFERENCE = Object.freeze({
  broker: "Ultima Markets",
  account: "STP",
  symbol: "XAUUSD",
  contractSizeOuncesPerLot: 100,
  commissionUsdPerLotRoundTurn: 0,
  priceDigitsReference: 2,
  researchOnly: true
});

/**
 * @param {{
 *   observedSpreadPoints: number,
 *   priceDigits: number,
 *   slippagePricePerSide: number,
 *   commissionUsdPerLotRoundTurn?: number,
 *   contractSizeOuncesPerLot?: number
 * }} input
 * @returns {{ spread: number, slippage: number, commissionPerUnit: number,
 *   contractSizeOuncesPerLot: number, pointSize: number, observedSpreadPoints: number,
 *   provenance: object, researchOnly: true, productionEligible: false }}
 */
export function buildUltimaXauusdStpCostModel(input = {}) {
  const {
    observedSpreadPoints,
    priceDigits,
    slippagePricePerSide,
    commissionUsdPerLotRoundTurn = ULTIMA_XAUUSD_STP_REFERENCE.commissionUsdPerLotRoundTurn,
    contractSizeOuncesPerLot = ULTIMA_XAUUSD_STP_REFERENCE.contractSizeOuncesPerLot
  } = input;

  if (!Number.isFinite(observedSpreadPoints) || observedSpreadPoints <= 0) {
    throw new Error("Renseignez le spread XAUUSD réellement observé dans MT5, en points.");
  }
  if (!Number.isInteger(priceDigits) || priceDigits < 0 || priceDigits > 8) {
    throw new Error("Renseignez le nombre de décimales du symbole XAUUSD MT5.");
  }
  if (!Number.isFinite(slippagePricePerSide) || slippagePricePerSide < 0) {
    throw new Error("Renseignez une hypothèse de slippage par côté, en prix XAUUSD.");
  }
  if (!Number.isFinite(commissionUsdPerLotRoundTurn) || commissionUsdPerLotRoundTurn < 0) {
    throw new Error("Commission STP invalide.");
  }
  if (!Number.isFinite(contractSizeOuncesPerLot) || contractSizeOuncesPerLot <= 0) {
    throw new Error("Taille de contrat XAUUSD invalide.");
  }

  const pointSize = 10 ** -priceDigits;
  return {
    // Backtester applies half the spread at entry and half at exit.
    spread: observedSpreadPoints * pointSize,
    slippage: slippagePricePerSide,
    // Backtester position units represent ounces, not MT5 lots.
    commissionPerUnit: commissionUsdPerLotRoundTurn / contractSizeOuncesPerLot,
    contractSizeOuncesPerLot,
    pointSize,
    observedSpreadPoints,
    provenance: {
      broker: ULTIMA_XAUUSD_STP_REFERENCE.broker,
      account: ULTIMA_XAUUSD_STP_REFERENCE.account,
      symbol: ULTIMA_XAUUSD_STP_REFERENCE.symbol,
      spread: "Observed MT5 quote supplied by operator; not a broker fixed/advertised minimum.",
      slippage: "Explicit research assumption supplied by operator; run sensitivity tests.",
      commission: "STP published reference; verify current account schedule.",
      contract: "Standard XAUUSD reference; verify the exact live MT5 symbol specification."
    },
    researchOnly: true,
    productionEligible: false
  };
}
