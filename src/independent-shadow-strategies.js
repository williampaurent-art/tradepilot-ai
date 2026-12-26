const STRATEGIES = [
  { id: "SHADOW_STRICT_MTF_V1", minScore: 70, mode: "STRICT", stopAtr: 1, targetAtr: 1.5 },
  { id: "SHADOW_CONSERVATIVE_V1", minScore: 80, mode: "ADX", minAdx: 20, stopAtr: 1, targetAtr: 2 },
  { id: "SHADOW_EARLY_MOMENTUM_V1", minScore: 65, mode: "EARLY", stopAtr: 0.8, targetAtr: 1.2 }
];
const finite = value => Number.isFinite(Number(value));
const normalizeTrend = value => {
  const v = String(value || "").toUpperCase();
  if (["BUY","ACHAT","BULLISH","BULL","HAUSSE","HAUSSIER","HAUSSIERE","UP"].includes(v)) return "BUY";
  if (["SELL","VENTE","BEARISH","BEAR","BAISSE","BAISSIER","BAISSIERE","DOWN"].includes(v)) return "SELL";
  return null;
};
function assessCandidate(strategy, market, quoteEligible) {
  const m1 = normalizeTrend(market?.trendM1);
  const m5 = normalizeTrend(market?.trendM5);
  const m15 = normalizeTrend(market?.trendM15);
  const score = Number(market?.score);
  const reasons = [];
  if (!quoteEligible) reasons.push("QUOTE_OR_ATR_NOT_ELIGIBLE");
  if (!finite(score)) reasons.push("SCORE_UNAVAILABLE");
  else if (score < strategy.minScore) reasons.push("SCORE_BELOW_MINIMUM");
  if (!m1) reasons.push("M1_TREND_UNAVAILABLE_OR_NEUTRAL");
  if (strategy.mode !== "EARLY" && !m5) reasons.push("M5_TREND_UNAVAILABLE_OR_NEUTRAL");
  if (strategy.mode === "STRICT") {
    if (!m15) reasons.push("M15_TREND_UNAVAILABLE_OR_NEUTRAL");
    if (m1 && m5 && m1 !== m5) reasons.push("M1_M5_CONFLICT");
    if (m5 && m15 && m5 !== m15) reasons.push("M5_M15_CONFLICT");
  }
  if (strategy.mode === "ADX") {
    if (!m15) reasons.push("M15_TREND_UNAVAILABLE_OR_NEUTRAL");
    if (m1 && m5 && m1 !== m5) reasons.push("M1_M5_CONFLICT");
    if (m5 && m15 && m5 !== m15) reasons.push("M5_M15_CONFLICT");
    if (!finite(market?.adxM1?.adx)) reasons.push("ADX_UNAVAILABLE");
    else if (Number(market.adxM1.adx) < strategy.minAdx) reasons.push("ADX_BELOW_MINIMUM");
  }
  if (strategy.mode === "EARLY") {
    // Early momentum may lead M5: neutral M5 is permitted, but an opposing
    // M5 or M15 direction remains a hard veto.
    if (m5 && m1 && m1 !== m5) reasons.push("M5_OPPOSES_EARLY_DIRECTION");
    if (m15 && m1 && m15 !== m1) reasons.push("M15_OPPOSES_EARLY_DIRECTION");
  }
  const eligible = reasons.length === 0;
  return {
    eligible,
    direction: eligible ? m1 : null,
    score: finite(score) ? score : null,
    minimumScore: strategy.minScore,
    trends: { M1: m1 || "NEUTRAL_OR_UNKNOWN", M5: m5 || "NEUTRAL_OR_UNKNOWN", M15: m15 || "NEUTRAL_OR_UNKNOWN" },
    reasons
  };
}
function resolveTrades(trades, candles, now) {
  for (const trade of trades) {
    // Backfill the R ledger for already-resolved shadow records created before this metric version.
    if (!Number.isFinite(trade.rMultiple) && trade.outcome === "WIN" &&
        Number.isFinite(trade.targetDistance) && Number.isFinite(trade.stopDistance) && trade.stopDistance > 0) {
      trade.rMultiple = Number((trade.targetDistance / trade.stopDistance).toFixed(4));
    } else if (!Number.isFinite(trade.rMultiple) && trade.outcome === "LOSS") {
      trade.rMultiple = -1;
    }
    if (trade.outcome !== "PENDING") continue;
    const bars = candles.filter(bar => Number(bar.time) >= trade.firstEligibleBarTime &&
      Number(bar.time) + 60000 <= trade.expiresAt && Number(bar.time) + 60000 <= now)
      .sort((a,b) => Number(a.time)-Number(b.time));
    for (const bar of bars) {
      const tp = trade.direction === "BUY" ? Number(bar.high) >= trade.targetPrice : Number(bar.low) <= trade.targetPrice;
      const sl = trade.direction === "BUY" ? Number(bar.low) <= trade.stopPrice : Number(bar.high) >= trade.stopPrice;
      if (tp && sl) { trade.outcome = "LOSS"; trade.rMultiple = -1; trade.resolution = "AMBIGUOUS_SL_FIRST"; trade.resolvedAt = Number(bar.time); break; }
      if (sl) { trade.outcome = "LOSS"; trade.rMultiple = -1; trade.resolution = "SL"; trade.resolvedAt = Number(bar.time); break; }
      if (tp) { trade.outcome = "WIN"; trade.rMultiple = Number((trade.targetDistance / trade.stopDistance).toFixed(4)); trade.resolution = "TP"; trade.resolvedAt = Number(bar.time); break; }
    }
    if (trade.outcome === "PENDING" && now >= trade.expiresAt) {
      trade.outcome = "TIMEOUT";
      trade.resolvedAt = trade.expiresAt;
      const mark = bars[bars.length - 1];
      const close = Number(mark?.close);
      if (mark && Number.isFinite(close) && Number.isFinite(trade.entryMid) &&
          Number.isFinite(trade.stopDistance) && trade.stopDistance > 0) {
        const signedMove = (close - trade.entryMid) * (trade.direction === "BUY" ? 1 : -1);
        const spreadCost = Number.isFinite(trade.spreadAtEntry) && trade.spreadAtEntry >= 0
          ? trade.spreadAtEntry : null;
        const grossR = signedMove / trade.stopDistance;
        const spreadCostR = spreadCost === null ? null : spreadCost / trade.stopDistance;
        trade.grossRMultiple = Number(grossR.toFixed(4));
        trade.timeoutSpreadCostR = spreadCostR === null ? null : Number(spreadCostR.toFixed(4));
        trade.rMultiple = spreadCostR === null ? null : Number((grossR - spreadCostR).toFixed(4));
        trade.timeoutClosePrice = close;
        trade.resolution = spreadCostR === null ? "MAX_HOLD_MARK_TO_MARKET_NO_SPREAD" : "MAX_HOLD_MARK_TO_MARKET_ENTRY_SPREAD_PROXY";
      } else {
        trade.rMultiple = null;
        trade.resolution = "MAX_HOLD_UNPRICED";
      }
    }
  }
}
function wilsonInterval(successes, total, z = 1.96) {
  if (!total) return null;
  const p = successes / total;
  const z2 = z * z;
  const denominator = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) / total) + (z2 / (4 * total * total))) / denominator;
  return { lower: Number((Math.max(0, center - margin) * 100).toFixed(1)), upper: Number((Math.min(1, center + margin) * 100).toFixed(1)), confidence: 0.95, method: "WILSON" };
}
function summarize(strategy, trades) {
  const wins = trades.filter(x => x.outcome === "WIN").length;
  const losses = trades.filter(x => x.outcome === "LOSS").length;
  const timeouts = trades.filter(x => x.outcome === "TIMEOUT").length;
  const pending = trades.filter(x => x.outcome === "PENDING").length;
  const scored = trades.filter(x => Number.isFinite(x.rMultiple));
  const resolved = wins + losses + timeouts;
  const rValues = scored.map(x => x.rMultiple);
  const grossProfitR = rValues.filter(x => x > 0).reduce((a,b)=>a+b,0);
  const grossLossR = Math.abs(rValues.filter(x => x < 0).reduce((a,b)=>a+b,0));
  let equity = 0, peak = 0, maxDrawdownR = 0;
  let winStreak = 0, lossStreak = 0, maxWinStreak = 0, maxLossStreak = 0;
  for (const trade of scored.slice().sort((a,b)=>Number(a.resolvedAt)-Number(b.resolvedAt))) {
    equity += trade.rMultiple;
    peak = Math.max(peak,equity);
    maxDrawdownR = Math.max(maxDrawdownR,peak-equity);
    if (trade.rMultiple > 0) { winStreak++; lossStreak=0; }
    else { lossStreak++; winStreak=0; }
    maxWinStreak=Math.max(maxWinStreak,winStreak);
    maxLossStreak=Math.max(maxLossStreak,lossStreak);
  }
  const durations = scored.filter(x=>Number.isFinite(x.createdAt)&&Number.isFinite(x.resolvedAt)).map(x=>(x.resolvedAt-x.createdAt)/60000);
  const byRegime = {};
  for (const trade of scored) {
    const key = trade.regime || "UNKNOWN";
    const row = byRegime[key] || (byRegime[key]={trades:0,wins:0,losses:0,netR:0});
    row.trades++;
    if (trade.rMultiple>0) row.wins++;
    if (trade.rMultiple<0) row.losses++;
    row.netR += trade.rMultiple;
  }
  for (const row of Object.values(byRegime)) {
    row.netR=Number(row.netR.toFixed(3));
    row.expectancyR=Number((row.netR/row.trades).toFixed(3));
    row.winRate=Number((row.wins/row.trades*100).toFixed(1));
  }
  return {
    id: strategy.id, status: trades.length ? "COLLECTING" : "WAITING_FOR_SETUP",
    trades: trades.length, wins, losses, timeouts, pending,
    winRateIncludingTimeouts: resolved ? Number((wins / resolved * 100).toFixed(1)) : null,
    winRateOnTpSlOnly: (wins + losses) ? Number((wins / (wins + losses) * 100).toFixed(1)) : null,
    winRateConfidence95: wilsonInterval(wins, wins + losses),
    scoredTrades: scored.length,
    evidence: {
      status: scored.length >= 30 ? "MINIMUM_SAMPLE_REACHED" : "INSUFFICIENT_DATA",
      minimumResolvedTrades: 30,
      resolvedDirectionalTrades: scored.length,
      pendingTrades: pending,
      timeoutsExcludedFromR: trades.filter(x => x.outcome === "TIMEOUT" && !Number.isFinite(x.rMultiple)).length,
      timeoutsValuedWithEntrySpreadProxy: trades.filter(x => x.outcome === "TIMEOUT" && Number.isFinite(x.rMultiple) && x.resolution === "MAX_HOLD_MARK_TO_MARKET_ENTRY_SPREAD_PROXY").length,
      confidenceIntervalAppliesTo: "WIN_RATE_TP_SL_ONLY",
      caveat: "L'intervalle de confiance décrit uniquement le taux TP/SL observé; il ne prouve pas un avantage futur. Les TIMEOUT ne sont inclus dans le R que si une clôture M1 complète et un spread d'entrée exploitable sont disponibles."
    },
    expectancyR: scored.length ? Number((rValues.reduce((a,b)=>a+b,0)/scored.length).toFixed(3)) : null,
    netR: scored.length ? Number(rValues.reduce((a,b)=>a+b,0).toFixed(3)) : null,
    profitFactor: grossLossR ? Number((grossProfitR/grossLossR).toFixed(3)) : grossProfitR ? "INFINITY_NO_LOSSES" : null,
    maxDrawdownR: scored.length ? Number(maxDrawdownR.toFixed(3)) : null,
    averageDurationMinutes: durations.length ? Number((durations.reduce((a,b)=>a+b,0)/durations.length).toFixed(1)) : null,
    maxWinStreak, maxLossStreak,
    averageSpreadAtEntry: trades.length ? Number((trades.reduce((n,x)=>n+x.spreadAtEntry,0)/trades.length).toFixed(4)) : null,
    performanceByRegime: byRegime,
    tpModel: "ATR_MULTIPLE", stopAtr: strategy.stopAtr, targetAtr: strategy.targetAtr,
    independentEntryRule: strategy.mode,
    accountingNote: "R simulé indicatif: TP=targetDistance/stopDistance, SL=-1R; TIMEOUT valorisé au dernier close M1 complet avec spread d'entrée comme proxy, sinon exclu. Spread intégré aux niveaux simulés; commissions et slippage non capturés."
  };
}
export function updateIndependentShadowStrategies(previous = {}, observation = {}, candles = [], now = Date.now()) {
  const state = previous && typeof previous === "object" ? previous : {};
  const instrument = String(observation.instrument || "UNKNOWN").toUpperCase().replace("/","");
  const market = { ...(observation.market || {}), score: observation.score };
  const quote = observation.liveQuote || {};
  const mid = Number(quote.mid), spread = Number(quote.spread), atr = Number(market.atrM1);
  const eligible = Number.isFinite(mid) && mid > 0 && Number.isFinite(spread) && spread >= 0 &&
    Number.isFinite(atr) && atr > 0 && spread <= atr * 0.3;
  const next = { version: 1, updatedAt: now, strategies: {}, entryDiagnostics: {} };
  for (const strategy of STRATEGIES) {
    const old = state.strategies?.[strategy.id] || {};
    // Clone each record: resolveTrades mutates outcomes, and a shallow array copy
    // would mutate the previous persisted state before the caller can detect changes.
    const trades = Array.isArray(old.trades) ? old.trades.map(trade => ({ ...trade })) : [];
    resolveTrades(trades, candles, now);
    const pending = trades.some(x => x.outcome === "PENDING" && x.instrument === instrument);
    const assessment = assessCandidate(strategy, market, eligible);
    const direction = assessment.direction;
    const candleTime = Math.floor(now / 60000) * 60000;
    const key = instrument + "_" + candleTime;
    const duplicate = trades.some(x => x.entryKey === key);
    if (pending) assessment.reasons.push("STRATEGY_ALREADY_HAS_PENDING_TRADE");
    if (duplicate) assessment.reasons.push("ENTRY_ALREADY_RECORDED_FOR_THIS_MINUTE");
    if (pending || duplicate) assessment.eligible = false;
    if (direction && !pending && !duplicate) {
      const sign = direction === "BUY" ? 1 : -1;
      const stopDistance = Number((atr * strategy.stopAtr).toFixed(4));
      const targetDistance = Number((atr * strategy.targetAtr).toFixed(4));
      trades.push({
        id: strategy.id + "_" + key, entryKey: key, instrument, direction,
        score: Number(market.score), createdAt: now,
        firstEligibleBarTime: candleTime + 60000,
        expiresAt: now + 30 * 60000,
        entryMid: mid, spreadAtEntry: spread,
        targetDistance, stopDistance,
        targetPrice: Number((mid + sign * (targetDistance + spread / 2)).toFixed(4)),
        stopPrice: Number((mid - sign * (stopDistance - spread / 2)).toFixed(4)),
        atrAtEntry: atr,
        regime: String(market.regime || market.marketPhase ||
          (market.adxM1?.adx >= 20 && market.trendM1 === market.trendM15 ? "TREND" : "MIXED")).toUpperCase(),
        outcome: "PENDING", resolution: null
      });
    }
    next.strategies[strategy.id] = { trades: trades.slice(-400) };
    next.entryDiagnostics[strategy.id] = { ...assessment, direction: direction && !pending && !duplicate ? direction : null, checkedAt: now };
  }
  next.summary = Object.fromEntries(STRATEGIES.map(strategy => [
    strategy.id, summarize(strategy, next.strategies[strategy.id].trades)
  ]));
  next.method = "Entrées virtuelles autonomes à partir de règles M1/M5/M15 et score, TP/SL ATR propres à chaque stratégie; spread d'entrée intégré de façon prudente; bougie touchant TP et SL classée LOSS; timeout valorisé au dernier close M1 complet si disponible; sinon non valorisé.";
  next.disclaimer = "Journal d'observation indépendant des alertes confirmées, mais basé sur les mêmes instantanés d'analyse. OHLC M1 approximatif; commissions et slippage non disponibles. Aucun ordre réel.";
  next.liveTrading = false;
  return next;
}
