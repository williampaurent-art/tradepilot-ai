import { buildUltimaXauusdStpCostModel } from "./broker-cost-models.mjs";
import { compareSignalSetsWalkForward } from "../signal-backtest.mjs";

/**
 * Cost-sensitivity analysis for Ultima Markets standard XAUUSD STP.
 * Scenario spreads/slippage are explicitly hypothetical until replaced by
 * observations from the user's MT5 feed. Every indicator sees identical costs.
 */
export function runUltimaStpCostSensitivity(inputCandles, signalSets, options = {}) {
  const {
    priceDigits,
    scenarios,
    commissionUsdPerLotRoundTurn = 0,
    contractSizeOuncesPerLot = 100,
    testBars = 1000,
    warmupBars = 500,
    maxHoldBars = 12,
    ...backtestOptions
  } = options;

  if (!Number.isInteger(priceDigits) || priceDigits < 0 || priceDigits > 8) {
    throw new Error("La précision du symbole MT5 est obligatoire.");
  }
  if (!Array.isArray(scenarios) || scenarios.length < 2) {
    throw new Error("Fournissez au moins deux scénarios de coûts pour tester la sensibilité.");
  }

  const labels = new Set();
  const results = scenarios.map(scenario => {
    if (!scenario || typeof scenario.label !== "string" || !scenario.label.trim() ||
        labels.has(scenario.label)) {
      throw new Error("Chaque scénario doit avoir un libellé unique.");
    }
    labels.add(scenario.label);
    const costs = buildUltimaXauusdStpCostModel({
      observedSpreadPoints: scenario.spreadPoints,
      priceDigits,
      slippagePricePerSide: scenario.slippagePricePerSide,
      commissionUsdPerLotRoundTurn,
      contractSizeOuncesPerLot
    });
    const comparison = compareSignalSetsWalkForward(inputCandles, signalSets, {
      ...backtestOptions,
      testBars,
      warmupBars,
      maxHoldBars,
      spread: costs.spread,
      slippage: costs.slippage,
      commissionPerUnit: costs.commissionPerUnit
    });
    return {
      scenario: {
        label: scenario.label,
        spreadPoints: scenario.spreadPoints,
        spreadPrice: costs.spread,
        slippagePricePerSide: costs.slippage,
        source: scenario.source ?? "Hypothèse de stress non observée — à remplacer par mesures MT5"
      },
      folds: comparison.folds,
      protocol: comparison.protocol
    };
  });

  const names = [...new Set(signalSets.map(set => set.name))];
  const rankStability = names.map(name => {
    let firstPlaces = 0;
    let rankedFolds = 0;
    const expectancyValues = [];
    for (const result of results) {
      for (const fold of result.folds) {
        const ranked = [...fold.comparison].sort((a, b) => b.expectancy - a.expectancy);
        const row = ranked.find(item => item.indicator === name);
        if (!row) continue;
        rankedFolds++;
        if (ranked[0]?.indicator === name) firstPlaces++;
        expectancyValues.push(row.expectancy);
      }
    }
    return {
      indicator: name,
      firstPlaces,
      rankedFolds,
      firstPlaceRate: rankedFolds ? Number((firstPlaces / rankedFolds * 100).toFixed(2)) : null,
      meanFoldExpectancy: expectancyValues.length
        ? Number((expectancyValues.reduce((sum, value) => sum + value, 0) / expectancyValues.length).toFixed(6))
        : null
    };
  }).sort((a, b) => (b.firstPlaceRate ?? -1) - (a.firstPlaceRate ?? -1));

  return {
    broker: "Ultima Markets",
    account: "STP",
    symbol: "XAUUSD",
    scenarios: results,
    rankStability,
    researchOnly: true,
    productionEligible: false,
    conclusion: "Analyse de sensibilité uniquement. Aucun scénario ne représente un spread/slippage historique observé tant que sa source n'est pas une mesure MT5 horodatée. Ne pas promouvoir un indicateur sur ce résultat seul."
  };
}
