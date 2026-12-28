const DEFAULTS = Object.freeze({
  initialCapital: 10000,
  riskPerTrade: 1,
  stopDistance: 3,
  targetDistance: 2,
  maxHoldBars: 12,
  spread: 0,
  slippage: 0,
  commissionPerUnit: 0,
  allowShort: true,
  sameBarPolicy: "stop_first"
});

function parseTime(value) {
  if (value === undefined || value === null) return null;
  const parsed = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function validate(candles, signals, options) {
  if (!Array.isArray(candles) || candles.length < 3) throw new Error("Au moins trois bougies sont nécessaires.");
  if (!Array.isArray(signals)) throw new Error("Les signaux doivent être un tableau.");
  let previousTime = -Infinity;
  for (const [index, candle] of candles.entries()) {
    const { open, high, low, close } = candle ?? {};
    if (![open, high, low, close].every(Number.isFinite) ||
        high < Math.max(open, close) || low > Math.min(open, close) || high < low) {
      throw new Error(`Bougie OHLC invalide à l'index ${index}.`);
    }
    if (candle.isOpen === true) throw new Error("Retirez la dernière bougie encore ouverte.");
    if (candle.spreadPrice !== undefined && (!Number.isFinite(candle.spreadPrice) || candle.spreadPrice < 0)) {
      throw new Error("Spread historique invalide à l'index " + index + ".");
    }
    const rawTime = candle.timestamp ?? candle.time ?? candle.datetime;
    if (rawTime !== undefined) {
      const time = parseTime(rawTime);
      if (!Number.isFinite(time) || time <= previousTime) throw new Error("Les bougies doivent être chronologiques, sans doublons.");
      previousTime = time;
    }
  }
  let previousSignalIndex = -1;
  for (const signal of signals) {
    if (!Number.isInteger(signal.index) || signal.index < 0 || signal.index >= candles.length - 1) {
      throw new Error("Chaque signal doit référencer une bougie clôturée ayant une bougie suivante.");
    }
    if (signal.index <= previousSignalIndex) throw new Error("Un seul signal par bougie est accepté; les doublons doivent être consolidés avant le test.");
    if (!["BUY", "SELL"].includes(signal.direction)) throw new Error("Direction de signal invalide : utilisez BUY ou SELL.");
    for (const key of ["stopDistance", "targetDistance"]) {
      if (signal[key] !== undefined && (!Number.isFinite(signal[key]) || signal[key] <= 0)) {
        throw new Error("Distance de risque invalide sur le signal à l’index " + signal.index + ".");
      }
    }
    previousSignalIndex = signal.index;
  }
  const numeric = ["initialCapital", "riskPerTrade", "stopDistance", "targetDistance", "maxHoldBars", "spread", "slippage", "commissionPerUnit"];
  for (const key of numeric) if (!Number.isFinite(options[key])) throw new Error(`Paramètre invalide : ${key}.`);
  if (options.initialCapital <= 0 || options.riskPerTrade <= 0 || options.riskPerTrade > 2 ||
      options.stopDistance <= 0 || options.targetDistance <= 0 ||
      !Number.isInteger(options.maxHoldBars) || options.maxHoldBars < 1 ||
      ["spread", "slippage", "commissionPerUnit"].some(key => options[key] < 0) ||
      !["stop_first", "target_first"].includes(options.sameBarPolicy)) {
    throw new Error("Paramètres de risque, coûts ou d'exécution invalides.");
  }
}

export function wilsonInterval(wins, total, z = 1.959963984540054) {
  if (!total) return { lower95: null, upper95: null };
  const p = wins / total, z2 = z * z, denominator = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt(p * (1 - p) / total + z2 / (4 * total * total)) / denominator;
  return { lower95: Number(Math.max(0, center - margin).toFixed(4)), upper95: Number(Math.min(1, center + margin).toFixed(4)) };
}

/**
 * Backtests external indicator signals on completed OHLC bars.
 * A signal is known at candle[index] close and is entered at candle[index + 1] open.
 * Signals are never inferred from future bars. P&L is reported in price units times units.
 */
export function runSignalBacktest(inputCandles, inputSignals, overrides = {}) {
  const options = { ...DEFAULTS, ...overrides };
  validate(inputCandles, inputSignals, options);
  const candles = inputCandles;
  const trades = [];
  let capital = options.initialCapital;
  let peakEquity = capital;
  let maxDrawdownPercent = 0;
  let signalCursor = 0;
  let activeUntil = -1;

  for (let i = 0; i < candles.length - 1; i++) {
    while (signalCursor < inputSignals.length && inputSignals[signalCursor].index < i) signalCursor++;
    const signal = inputSignals[signalCursor];
    if (!signal || signal.index !== i || i <= activeUntil) continue;
    signalCursor++;
    if (signal.direction === "SELL" && !options.allowShort) continue;

    const direction = signal.direction === "BUY" ? 1 : -1;
    const entryIndex = i + 1;
    const entryBar = candles[entryIndex];
    const entrySpreadPrice = Number.isFinite(entryBar.spreadPrice) ? entryBar.spreadPrice : options.spread;
    const entry = entryBar.open + direction * (entrySpreadPrice / 2 + options.slippage);
    // Do not open new positions after account equity has been exhausted.
    if (capital <= 0) break;
    const riskCash = capital * options.riskPerTrade / 100;
    const stopDistance = signal.stopDistance ?? options.stopDistance;
    const targetDistance = signal.targetDistance ?? options.targetDistance;
    // Size on stop distance PLUS a conservative round-trip cost estimate:
    // full entry spread (half paid on each side), two-sided slippage and
    // round-trip commission. The actual exit spread may differ and gaps can
    // still exceed planned risk; both remain visible in realized trade P&L.
    const estimatedRoundTripCostPerUnit =
      entrySpreadPrice + 2 * options.slippage + options.commissionPerUnit;
    const riskPerUnit = stopDistance + estimatedRoundTripCostPerUnit;
    const units = riskCash / riskPerUnit;
    const stop = entry - direction * stopDistance;
    const target = entry + direction * targetDistance;
    const lastIndex = Math.min(candles.length - 1, entryIndex + options.maxHoldBars - 1);
    let exitIndex = lastIndex;
    let rawExit = candles[lastIndex].close;
    let exitReason = "time_exit";

    for (let j = entryIndex; j <= lastIndex; j++) {
      const bar = candles[j];
      const stopHit = direction === 1 ? bar.low <= stop : bar.high >= stop;
      const targetHit = direction === 1 ? bar.high >= target : bar.low <= target;
      if (stopHit || targetHit) {
        const chooseStop = stopHit && (!targetHit || options.sameBarPolicy === "stop_first");
        if (chooseStop) {
          const gap = direction === 1 ? bar.open < stop : bar.open > stop;
          rawExit = gap ? bar.open : stop;
          exitReason = stopHit && targetHit ? "stop_and_target_same_bar" : "stop_loss";
        } else {
          const gap = direction === 1 ? bar.open > target : bar.open < target;
          rawExit = gap ? bar.open : target;
          exitReason = "take_profit";
        }
        exitIndex = j;
        break;
      }
    }

    const exitBar = candles[exitIndex];
    const exitSpreadPrice = Number.isFinite(exitBar.spreadPrice) ? exitBar.spreadPrice : options.spread;
    const exit = rawExit - direction * (exitSpreadPrice / 2 + options.slippage);
    const grossPnl = (exit - entry) * direction * units;
    const commission = options.commissionPerUnit * units;
    const netPnl = grossPnl - commission;
    capital += netPnl;
    peakEquity = Math.max(peakEquity, capital);
    maxDrawdownPercent = Math.max(maxDrawdownPercent, peakEquity > 0 ? (peakEquity - capital) / peakEquity * 100 : 100);
    trades.push({
      signalIndex: i, entryIndex, exitIndex, direction: signal.direction,
      indicator: signal.indicator ?? null, entry: Number(entry.toFixed(8)), exit: Number(exit.toFixed(8)),
      stopDistance, targetDistance, estimatedRoundTripCostPerUnit: Number(estimatedRoundTripCostPerUnit.toFixed(8)),
      riskPerUnit: Number(riskPerUnit.toFixed(8)), units: Number(units.toFixed(8)),
      entrySpreadPrice: Number(entrySpreadPrice.toFixed(8)),
      exitSpreadPrice: Number(exitSpreadPrice.toFixed(8)),
      grossPnl: Number(grossPnl.toFixed(4)),
      costs: Number((grossPnl - netPnl).toFixed(4)), netPnl: Number(netPnl.toFixed(4)),
      outcome: netPnl > 0 ? "WIN" : "LOSS", exitReason
    });
    activeUntil = exitIndex;
  }

  const wins = trades.filter(trade => trade.netPnl > 0);
  const losses = trades.filter(trade => trade.netPnl <= 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.netPnl, 0));
  const netProfit = trades.reduce((sum, trade) => sum + trade.netPnl, 0);
  return {
    candles: candles.length, signals: inputSignals.length, trades: trades.length,
    wins: wins.length, losses: losses.length,
    winRate: trades.length ? Number((wins.length / trades.length * 100).toFixed(2)) : 0,
    winRateWilson95: wilsonInterval(wins.length, trades.length),
    netProfit: Number(netProfit.toFixed(4)),
    expectancy: trades.length ? Number((netProfit / trades.length).toFixed(4)) : 0,
    profitFactor: grossLoss ? Number((grossProfit / grossLoss).toFixed(3)) : grossProfit ? null : 0,
    endingCapital: Number(capital.toFixed(2)),
    returnPercent: Number(((capital / options.initialCapital - 1) * 100).toFixed(3)),
    maxDrawdownPercent: Number(maxDrawdownPercent.toFixed(3)),
    parameters: options,
    assumptions: {
      signalTiming: "Signal à la clôture de la bougie indexée, entrée à l'ouverture suivante.",
      sameBarStopAndTarget: options.sameBarPolicy,
      costs: "Spread de chaque bougie d'entrée/sortie lorsqu'il est fourni; sinon spread fixe explicite. Slippage par côté et commission aller-retour par unité.",
      intrabar: "OHLC ne révèle pas l'ordre exact des prix dans une bougie."
    },
    history: trades
  };
}

export function compareSignalSets(candles, signalSets, overrides = {}) {
  if (!Array.isArray(signalSets) || !signalSets.length) throw new Error("Fournissez au moins un jeu de signaux.");
  return signalSets.map(item => ({
    indicator: item.name,
    ...runSignalBacktest(candles, item.signals, overrides)
  })).sort((a, b) => b.expectancy - a.expectancy);
}


/**
 * Compare precomputed causal signal sets on purged chronological test folds.
 * Each fold admits signals only from its test window, but retains enough
 * subsequent bars for every trade to reach its configured max holding horizon.
 * The next fold starts after that exit horizon, preventing cross-fold trades.
 */
export function compareSignalSetsWalkForward(inputCandles, signalSets, options = {}) {
  const testBars = options.testBars ?? 1000;
  const warmupBars = options.warmupBars ?? 500;
  const maxHoldBars = options.maxHoldBars ?? DEFAULTS.maxHoldBars;
  if (!Array.isArray(inputCandles) || inputCandles.length < 3) {
    throw new Error("Historique insuffisant pour le walk-forward.");
  }
  if (!Number.isInteger(testBars) || testBars < 30 ||
      !Number.isInteger(warmupBars) || warmupBars < 22 ||
      !Number.isInteger(maxHoldBars) || maxHoldBars < 1) {
    throw new Error("Paramètres walk-forward invalides.");
  }
  if (!Array.isArray(signalSets) || !signalSets.length) {
    throw new Error("Fournissez au moins un jeu de signaux.");
  }
  // Validate the full chronological price history and every signal set before
  // slicing, so malformed data cannot hide outside the first fold.
  let previousTime = -Infinity;
  for (const [index, candle] of inputCandles.entries()) {
    const { open, high, low, close } = candle ?? {};
    if (![open, high, low, close].every(Number.isFinite) ||
        high < Math.max(open, close) || low > Math.min(open, close) || high < low ||
        candle.isOpen === true) throw new Error("Bougie invalide à l'index " + index + ".");
    const rawTime = candle.timestamp ?? candle.time ?? candle.datetime;
    if (rawTime !== undefined) {
      const time = parseTime(rawTime);
      if (!Number.isFinite(time) || time <= previousTime) {
        throw new Error("Historique walk-forward non chronologique ou avec doublons.");
      }
      previousTime = time;
    }
  }
  for (const set of signalSets) {
    if (!set || typeof set.name !== "string" || !Array.isArray(set.signals)) {
      throw new Error("Jeu de signaux walk-forward invalide.");
    }
    let previousIndex = -1;
    for (const signal of set.signals) {
      if (!Number.isInteger(signal.index) || signal.index <= previousIndex ||
          signal.index < 0 || signal.index >= inputCandles.length - 1 ||
          !["BUY", "SELL"].includes(signal.direction)) {
        throw new Error("Signaux non chronologiques ou invalides dans " + set.name + ".");
      }
      previousIndex = signal.index;
    }
  }

  for (const key of ["spread", "slippage", "commissionPerUnit"]) {
    if (!Object.prototype.hasOwnProperty.call(options, key) || !Number.isFinite(options[key]) || options[key] < 0) {
      throw new Error("Backtest walk-forward refusé : coût broker explicite requis (" + key + ").");
    }
  }
  const backtestOptions = { ...options };
  delete backtestOptions.testBars;
  delete backtestOptions.warmupBars;
  const folds = [];
  let testStart = warmupBars;
  while (testStart + testBars + maxHoldBars <= inputCandles.length) {
    const testEnd = testStart + testBars;
    const evaluationEnd = testEnd + maxHoldBars;
    const candles = inputCandles.slice(testStart, evaluationEnd);
    const slicedSets = signalSets.map(set => ({
      name: set.name,
      signals: set.signals
        .filter(signal => signal.index >= testStart && signal.index < testEnd)
        .map(signal => ({ ...signal, index: signal.index - testStart }))
    }));
    const comparison = compareSignalSets(candles, slicedSets, {
      ...backtestOptions, maxHoldBars
    });
    folds.push({
      fold: folds.length + 1,
      signalStartIndex: testStart,
      signalEndIndexExclusive: testEnd,
      evaluationEndIndexExclusive: evaluationEnd,
      barsAvailableForExits: maxHoldBars,
      comparison
    });
    // Purge the full maximum holding horizon before the next signal window.
    testStart = evaluationEnd;
  }
  return {
    folds,
    researchOnly: true,
    productionEligible: false,
    protocol: {
      method: "Chronological walk-forward with post-window exit buffer and purge",
      testBars, warmupBars, maxHoldBars,
      sameBarsAndCosts: true,
      noRandomShuffle: true,
      signalsPrecomputedCausally: true,
      incompleteFinalFoldDiscarded: true,
      limitation: "The function does not tune parameters. Freeze signal-generation rules before evaluating folds; market-data and broker-cost validity remain external requirements."
    }
  };
}
