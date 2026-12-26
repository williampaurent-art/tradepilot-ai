/**
 * TradePilot quantitative research ledger.
 * Strict challenger: score >= 70 and M1/M5/M15 trend labels agree with direction.
 * Shadow-only. Results are gross-R proxies, never promotion-ready without costs.
 */
const RESOLVED = new Set(["WIN", "LOSS"]);
function trendDirection(value) {
  const text = String(value || "").trim().toUpperCase();
  if (/^(BUY|ACHAT|BULL|BULLISH|UP|HAUSSE|HAUSSIER|HAUSSIERE)$/.test(text)) return "BUY";
  if (/^(SELL|VENTE|BEAR|BEARISH|DOWN|BAISSE|BAISSIER|BAISSIERE)$/.test(text)) return "SELL";
  return null;
}
function isChallengerSample(sample) {
  const direction = sample?.direction, features = sample?.features || {};
  const trends = [features.trendM1, features.trendM5, features.trendM15].map(trendDirection);
  return (direction === "BUY" || direction === "SELL") &&
    Number(sample.score) >= 70 && trends.every(value => value === direction);
}
function addTrade(bucket, sample) {
  const stop = Number(sample.stopMove), target = Number(sample.targetMove);
  if (!Number.isFinite(stop) || stop <= 0 || !Number.isFinite(target) || target <= 0) return false;
  bucket.trades++;
  if (sample.outcome === "WIN") { bucket.wins++; bucket.grossRProxy += target / stop; }
  else { bucket.losses++; bucket.grossRProxy -= 1; }
  return true;
}
function finalize(days) {
  return [...days.values()].sort((a,b) => a.period.localeCompare(b.period)).map(day => ({
    ...day, grossRProxy: Number(day.grossRProxy.toFixed(4)),
    winRate: day.trades ? Number((day.wins / day.trades * 100).toFixed(1)) : null
  }));
}
export function buildQuantumResearchLedger(samples = []) {
  const rows = Array.isArray(samples) ? samples : [];
  const baselineDays = new Map(), challengerDays = new Map();
  let validResolved = 0, challengerResolved = 0, missingRiskPlan = 0, pending = 0, timeouts = 0, challengerQualified = 0;
  for (const sample of rows) {
    if (sample?.outcome === "PENDING") { pending++; continue; }
    if (sample?.outcome === "TIMEOUT") { timeouts++; continue; }
    if (!RESOLVED.has(sample?.outcome)) continue;
    const timestamp = Number(sample.createdAt);
    if (!Number.isFinite(timestamp)) { missingRiskPlan++; continue; }
    const day = new Date(timestamp).toISOString().slice(0,10);
    if (!baselineDays.has(day)) baselineDays.set(day,{period:day,trades:0,wins:0,losses:0,grossRProxy:0});
    if (!addTrade(baselineDays.get(day),sample)) { missingRiskPlan++; continue; }
    validResolved++;
    if (isChallengerSample(sample)) {
      challengerQualified++;
      if (!challengerDays.has(day)) challengerDays.set(day,{period:day,trades:0,wins:0,losses:0,grossRProxy:0});
      if (addTrade(challengerDays.get(day),sample)) challengerResolved++;
    }
  }
  const baseline=finalize(baselineDays), candidateDays=finalize(challengerDays);
  const allDays=[...new Set([...baselineDays.keys(),...challengerDays.keys()])].sort();
  const baseMap=new Map(baseline.map(x=>[x.period,x])), candMap=new Map(candidateDays.map(x=>[x.period,x]));
  const pairedGrossR=allDays.map(period=>({period,championGrossRProxy:baseMap.get(period)?.grossRProxy??0,challengerGrossRProxy:candMap.get(period)?.grossRProxy??0}));
  const blockers=[
    "Les résultats sont des simulations OHLC M1, pas des exécutions réelles.",
    "Les commissions et le slippage ne sont pas intégrés : les rendements restent des proxies bruts.",
    "Le challenger est un filtre fantôme appliqué aux signaux confirmés existants, pas une stratégie indépendante générant ses propres entrées."
  ];
  if (!challengerResolved) blockers.push("Aucun résultat résolu du challenger strict n'est encore disponible.");
  return {
    status:validResolved?"SHADOW_CHALLENGER_GROSS_PROXY":"COLLECTING_BASELINE",
    baseline:{source:"CONFIRMED_SIGNAL_M1_OHLC_PAPER_OUTCOMES",resolvedTrades:validResolved,periods:baseline.length,pending,timeouts,missingRiskPlan,daily:baseline},
    challenger:{id:"STRICT_MTF_SCORE70_V1",status:challengerResolved?"TRACKING_GROSS_PROXY":"COLLECTING",rules:{minimumScore:70,requiredTrendAlignment:["M1","M5","M15"],directionMustMatchSignal:true},qualifiedResolvedTrades:challengerQualified,resolvedTrades:challengerResolved,periods:candidateDays.length,daily:candidateDays},
    pairedGrossR,promotion:"NONE",liveTrading:false,blockers,gateReady:false,
    nextRequiredStep:"Ajouter un modèle de coûts vérifié (bid/ask, commissions, slippage) et un flux challenger indépendant avant toute comparaison de promotion."
  };
}
