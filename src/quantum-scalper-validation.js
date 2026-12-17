/**
 * Conservative, offline outcome evaluator for Quantum Scalper research.
 *
 * Input candles must be FUTURE candles after the signal, in chronological
 * order, using the same executable price basis as the signal plan. If TP and
 * SL are both touched inside one OHLC candle, it assumes the adverse stop
 * occurred first. Stop gaps are filled at the worse opening price.
 * Costs are expressed in instrument price units per round trip.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const round = (value, digits = 5) => Number(value.toFixed(digits));

export function evaluateQuantumTradeOutcome({
  signal,
  candles = [],
  maxBars = 60,
  roundTripCost = 0
} = {}) {
  const plan = signal?.tradePlan;
  const direction = signal?.direction;
  if (!Array.isArray(candles)) {
    return { status: "INVALID", reason: "Future candles must be an array." };
  }
  if (!plan || !["BUY", "SELL"].includes(direction) ||
      !finite(plan.entry) || !finite(plan.stopLoss) || !finite(plan.takeProfit) ||
      !finite(roundTripCost) || roundTripCost < 0 ||
      !Number.isInteger(maxBars) || maxBars < 1) {
    return { status: "INVALID", reason: "Signal, plan, cost or horizon invalid." };
  }
  const risk = Math.abs(plan.entry - plan.stopLoss);
  const reward = Math.abs(plan.takeProfit - plan.entry);
  if (risk <= 0 || reward <= 0 ||
      (direction === "BUY" && !(plan.stopLoss < plan.entry && plan.takeProfit > plan.entry)) ||
      (direction === "SELL" && !(plan.stopLoss > plan.entry && plan.takeProfit < plan.entry))) {
    return { status: "INVALID", reason: "Trade plan geometry is inconsistent." };
  }
  if (candles.length === 0) {
    return { status: "PENDING", barsObserved: 0 };
  }

  const observed = candles.slice(0, maxBars);
  for (let i = 0; i < observed.length; i++) {
    const bar = observed[i];
    if (!finite(bar?.high) || !finite(bar?.low) || !finite(bar?.close) ||
        bar.high < bar.low || bar.high < bar.close || bar.low > bar.close ||
        (bar.open !== undefined && (!finite(bar.open) || bar.high < bar.open || bar.low > bar.open))) {
      return { status: "INVALID", reason: "Future candle OHLC data is invalid.", barsObserved: i };
    }
    const stopHit = direction === "BUY" ? bar.low <= plan.stopLoss : bar.high >= plan.stopLoss;
    const targetHit = direction === "BUY" ? bar.high >= plan.takeProfit : bar.low <= plan.takeProfit;
    // OHLC cannot reveal the intrabar sequence. Choose the adverse outcome.
    if (stopHit) {
      // A stop-market order can fill worse than its trigger after a price gap.
      // Never assume a fill at the stop level when the candle opens beyond it.
      const stopFill = bar.open === undefined ? plan.stopLoss
        : direction === "BUY" ? Math.min(plan.stopLoss, bar.open)
          : Math.max(plan.stopLoss, bar.open);
      return settle("STOP_LOSS", stopFill, i + 1, direction, plan.entry, risk, roundTripCost);
    }
    if (targetHit) return settle("TAKE_PROFIT", plan.takeProfit, i + 1, direction, plan.entry, risk, roundTripCost);
  }

  if (observed.length < maxBars) return { status: "PENDING", barsObserved: observed.length };
  const last = observed[observed.length - 1];
  if (!finite(last.close)) return { status: "INVALID", reason: "Last close is invalid.", barsObserved: observed.length };
  return settle("EXPIRED", last.close, observed.length, direction, plan.entry, risk, roundTripCost);
}

function settle(exitReason, exitPrice, barsObserved, direction, entry, risk, cost) {
  const sign = direction === "BUY" ? 1 : -1;
  const gross = sign * (exitPrice - entry);
  const net = gross - cost;
  return {
    status: exitReason === "TAKE_PROFIT" ? "WIN" : exitReason === "STOP_LOSS" ? "LOSS"
      : net > 0 ? "WIN" : net < 0 ? "LOSS" : "FLAT",
    exitReason,
    exitPrice: round(exitPrice),
    barsObserved,
    grossMove: round(gross),
    roundTripCost: round(cost),
    netMove: round(net),
    netR: round(net / risk, 3)
  };
}

export function summarizeQuantumOutcomes(outcomes = []) {
  const closed = outcomes.filter(row => ["WIN", "LOSS", "FLAT"].includes(row?.status) && finite(row.netR));
  const wins = closed.filter(row => row.status === "WIN");
  const losses = closed.filter(row => row.status === "LOSS");
  const flats = closed.filter(row => row.status === "FLAT");
  const positiveR = closed.reduce((sum, row) => sum + Math.max(0, row.netR), 0);
  const negativeR = closed.reduce((sum, row) => sum + Math.min(0, row.netR), 0);
  let equity = 0, peak = 0, maxDrawdownR = 0;
  for (const row of closed) {
    equity += row.netR;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
  }
  return {
    sampleSize: closed.length,
    wins: wins.length,
    losses: losses.length,
    flats: flats.length,
    empiricalWinRate: closed.length ? round(wins.length / closed.length * 100, 1) : null,
    netR: round(closed.reduce((sum, row) => sum + row.netR, 0), 3),
    profitFactor: negativeR < 0 ? round(positiveR / Math.abs(negativeR), 3) : positiveR > 0 ? null : 0,
    maxDrawdownR: round(maxDrawdownR, 3),
    pending: outcomes.filter(row => row?.status === "PENDING").length,
    invalid: outcomes.filter(row => row?.status === "INVALID").length,
    interpretation: "Résultats historiques observés, pas une probabilité garantie ni une prévision."
  };
}
