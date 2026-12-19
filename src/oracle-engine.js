/**
 * TradePilot Oracle Core — conditional market scenarios, not trade signals.
 * Uses only completed candles and existing forecast/vision outputs.
 * Scores are relative rankings, never calibrated probabilities.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min=0, max=100) => Math.max(min, Math.min(max, value));

function usable(results, timeframe) {
  const item = results.find(row => row.timeframe === timeframe);
  return item?.ok === true && item.analysis?.dataQuality?.ok === true ? item.analysis : null;
}

function lastClosed(analysis) {
  const candles = analysis?.candles;
  return Array.isArray(candles) && candles.length ? candles[candles.length - 1] : null;
}

function recentRange(analysis, count=20) {
  const candles = analysis?.candles;
  if (!Array.isArray(candles) || !candles.length) return null;
  const sample = candles.slice(-count);
  const highs = sample.map(x => x.high).filter(finite);
  const lows = sample.map(x => x.low).filter(finite);
  return highs.length && lows.length ? { high: Math.max(...highs), low: Math.min(...lows) } : null;
}



/**
 * Transparent diagnostic score for source-frame integrity.
 * It measures structural data quality, not market confidence or signal probability.
 */
function assessFrameQuality(results, timeframe) {
  const row = results.find(item => item.timeframe === timeframe);
  const analysis = row?.analysis;
  const candles = Array.isArray(analysis?.candles) ? analysis.candles : [];
  const reasons = [];
  let score = 0;
  const checks = {
    upstreamApproved: analysis?.dataQuality?.ok === true && row?.ok === true,
    sufficientHistory: candles.length >= 10,
    validOhlc: false,
    orderedTimestamps: false
  };
  if (checks.upstreamApproved) score += 35;
  else reasons.push("Validation qualité amont absente ou négative.");
  if (checks.sufficientHistory) score += 15;
  else reasons.push("Historique inférieur à 10 bougies clôturées.");
  const validCandles = candles.filter(c =>
    [c?.open,c?.high,c?.low,c?.close].every(finite) &&
    c.open > 0 && c.close > 0 && c.high >= Math.max(c.open,c.close) &&
    c.low <= Math.min(c.open,c.close) && c.high >= c.low
  );
  checks.validOhlc = candles.length > 0 && validCandles.length === candles.length;
  if (checks.validOhlc) score += 25;
  else reasons.push("Bougies OHLC invalides ou incomplètes.");
  const times = candles.map(c => Number(c?.time));
  checks.orderedTimestamps = times.length > 0 &&
    times.every((time,i) => Number.isFinite(time) && (i === 0 || time > times[i-1]));
  if (checks.orderedTimestamps) score += 25;
  else reasons.push("Horodatages absents, dupliqués ou désordonnés.");
  return {
    timeframe, score, status: score >= 90 ? "FIABLE" : score >= 60 ? "A_VERIFIER" : "INSUFFISANT",
    candleCount: candles.length, validCandleCount: validCandles.length,
    checks, reasons
  };
}

function buildDataQualityReport(results, timeframes) {
  const frames = timeframes.map(timeframe => assessFrameQuality(results, timeframe));
  const available = frames.filter(frame => frame.status === "FIABLE").length;
  return {
    score: frames.length ? Math.round(frames.reduce((sum,frame)=>sum+frame.score,0)/frames.length) : 0,
    reliableTimeframes: available,
    totalTimeframes: frames.length,
    status: available === frames.length ? "FIABLE" : available > 0 ? "PARTIEL" : "INSUFFISANT",
    methodology: "Score structurel sur 100 : validation amont 35, historique >=10 bougies 15, OHLC cohérent 25, horodatages strictement croissants 25. Ce score ne mesure ni la direction, ni une probabilité de réussite.",
    timeframes: frames
  };
}

const TIMEFRAME_WEIGHTS = { M1:1, M5:2, M15:2, H1:2, H4:3, D1:4 };
function summarizeTimeframes(analyses, timeframes) {
  const rows=timeframes.map(timeframe=>{
    const analysis=analyses[timeframe];
    const raw=String(analysis?.trend?.direction||"").toUpperCase();
    const direction=["HAUSSIER","BAISSIER"].includes(raw)?raw:"NEUTRE";
    return {timeframe,direction,weight:TIMEFRAME_WEIGHTS[timeframe],available:!!analysis};
  });
  const available=rows.filter(row=>row.available);
  const signed=available.reduce((sum,row)=>sum+(row.direction==="HAUSSIER"?row.weight:row.direction==="BAISSIER"?-row.weight:0),0);
  const total=available.reduce((sum,row)=>sum+row.weight,0);
  const direction=signed>0?"HAUSSIER":signed<0?"BAISSIER":"NEUTRE";
  return {direction,agreement:total?Math.round(Math.abs(signed)/total*100):null,available:available.length,total:rows.length,timeframes:rows};
}
function buildDecisionMatrix({m1,m5,m15,h1,h4,d1}) {
  const micro=summarizeTimeframes({M1:m1,M5:m5,M15:m15},["M1","M5","M15"]);
  const intraday=summarizeTimeframes({H1:h1,H4:h4},["H1","H4"]);
  const daily=summarizeTimeframes({D1:d1},["D1"]);
  const groups=[["Court terme",micro],["Intraday",intraday],["Journalier",daily]];
  const conflicts=[];
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
    const [leftName,left]=groups[i], [rightName,right]=groups[j];
    if(left.available&&right.available&&left.direction!=="NEUTRE"&&right.direction!=="NEUTRE"&&left.direction!==right.direction){
      conflicts.push({between:[leftName,rightName],directions:[left.direction,right.direction],
        explanation:leftName+" "+left.direction.toLowerCase()+" contre "+rightName.toLowerCase()+" "+right.direction.toLowerCase()});
    }
  }
  const directional=groups.filter(([,group])=>group.available&&group.direction!=="NEUTRE");
  const mode=conflicts.length?"CONFLIT_MULTI_HORIZON":
    directional.length>=2&&directional.every(([,group])=>group.direction===directional[0][1].direction)?"ALIGNEMENT_MULTI_HORIZON":
    directional.length>=2?"ALIGNEMENT_PARTIEL":"COUVERTURE_INSUFFISANTE";
  const overall=micro.direction!=="NEUTRE"?micro.direction:intraday.direction!=="NEUTRE"?intraday.direction:daily.direction;
  return {
    mode, operationalBias:conflicts.length?"NEUTRE":overall,
    groups:{shortTerm:micro,intraday,daily},
    conflicts,
    interpretation:conflicts.length
      ?"Les horizons se contredisent : Oracle conserve les scénarios alternatifs et ne présente aucun biais opérationnel unique."
      :mode==="ALIGNEMENT_MULTI_HORIZON"
        ?"Les horizons directionnels disponibles convergent. La confirmation par le prix et les niveaux d'invalidation reste nécessaire."
        :mode==="ALIGNEMENT_PARTIEL"
          ?"Une partie des horizons converge, mais la couverture ou l'accord reste incomplet."
          :"Couverture directionnelle insuffisante pour conclure entre les horizons.",
    methodology:"Accord descriptif pondéré par horizon (M1 1, M5 2, M15 2, H1 2, H4 3, D1 4). Ce score mesure l'alignement des tendances observées, pas une probabilité ni un taux de réussite."
  };
}

function buildRegimeContext(analyses) {
  const frames = ["M5","M15","H1","H4","D1"].map(timeframe => {
    const analysis = analyses[timeframe];
    const raw = String(analysis?.regime?.regime || "").toUpperCase();
    const regime = raw === "TREND" ? "TENDANCE" : ["TENDANCE","RANGE","TRANSITION"].includes(raw) ? raw : null;
    return { timeframe, analysis, regime, phase: analysis?.regime?.phase || null,
      breakoutState: analysis?.regime?.breakoutState || null,
      breakoutDirection: analysis?.regime?.breakoutDirection || "NEUTRE",
      trendDirection: ["HAUSSIER","BAISSIER"].includes(analysis?.trend?.direction) ? analysis.trend.direction : "NEUTRE" };
  }).filter(x => x.regime);
  const counts = { TENDANCE:0, RANGE:0, TRANSITION:0 };
  for (const frame of frames) counts[frame.regime]++;
  const ranked = Object.entries(counts).sort((a,b) => b[1]-a[1]);
  const dominant = frames.length && ranked[0][1] > ranked[1][1] ? ranked[0][0] : "MIXTE";
  const higher = frames.filter(x => ["H1","H4","D1"].includes(x.timeframe));
  const signed = higher.reduce((sum,x) => sum + (x.trendDirection === "HAUSSIER" ? 1 : x.trendDirection === "BAISSIER" ? -1 : 0), 0);
  const trendBias = signed > 0 ? "HAUSSIER" : signed < 0 ? "BAISSIER" : "NEUTRE";
  const confirmed = frames.filter(x => x.breakoutState === "CONFIRMEE" && ["HAUSSIER","BAISSIER"].includes(x.breakoutDirection));
  const fakeouts = frames.filter(x => x.breakoutState === "FAUSSE_CASSURE" && ["HAUSSIER","BAISSIER"].includes(x.breakoutDirection));
  const confirmedDirections = [...new Set(confirmed.map(x => x.breakoutDirection))];
  const fakeoutDirections = [...new Set(fakeouts.map(x => x.breakoutDirection))];
  const breakoutDirection = confirmedDirections.length === 1 ? confirmedDirections[0] : "NEUTRE";
  const fakeoutDirection = fakeoutDirections.length === 1 ? fakeoutDirections[0] : "NEUTRE";
  const conflict = confirmedDirections.length > 1 || fakeoutDirections.length > 1;
  let guidance = "Régimes mixtes ou couverture insuffisante : conserver les scénarios alternatifs.";
  if (dominant === "TENDANCE") guidance = trendBias === "NEUTRE"
    ? "Tendance détectée, mais direction supérieure non convergente : attendre la structure."
    : "Régime directionnel : privilégier les scénarios alignés avec les horizons supérieurs.";
  else if (dominant === "RANGE") guidance = "Range dominant : privilégier la consolidation et exiger une cassure confirmée avant de favoriser une extension directionnelle.";
  else if (dominant === "TRANSITION") guidance = "Transition : réduire la conviction directionnelle et attendre la résolution de la structure.";
  if (conflict) guidance = "Signaux de cassure opposés selon les horizons : ne pas privilégier une direction unique.";
  else if (breakoutDirection !== "NEUTRE") guidance = "Cassure " + breakoutDirection.toLowerCase() + " confirmée sur " + confirmed.map(x => x.timeframe).join(", ") + " : réévaluer les scénarios dans ce sens.";
  else if (fakeoutDirection !== "NEUTRE") guidance = "Fausse cassure " + fakeoutDirection.toLowerCase() + " sur " + fakeouts.map(x => x.timeframe).join(", ") + " : surveiller la réintégration opposée, sans anticiper l'entrée.";
  return {
    dominant, counts, available:frames.length, total:5, trendBias,
    breakoutDirection: conflict ? "CONFLIT" : breakoutDirection,
    breakoutTimeframes: confirmed.map(x => x.timeframe),
    fakeoutDirection: conflict ? "CONFLIT" : fakeoutDirection,
    fakeoutTimeframes: fakeouts.map(x => x.timeframe),
    phases: frames.map(x => ({ timeframe:x.timeframe, regime:x.regime, phase:x.phase, breakoutState:x.breakoutState })),
    guidance,
    methodology:"Synthèse descriptive des régimes M5/M15/H1/H4/D1 et des tendances H1/H4/D1. Ajustements de classement bornés, non probabilistes; aucun seuil de signal ni déclencheur d'ordre n'est modifié."
  };
}

function regimeScenarioAdjustment(direction, regime) {
  let adjustment = 0, reasons = [];
  if (!regime || regime.available < 2) return { adjustment, label:"Régime non exploitable", reasons:["Couverture de régime insuffisante"] };
  if (regime.dominant === "TENDANCE" && regime.trendBias !== "NEUTRE") {
    if (direction === regime.trendBias) { adjustment += 6; reasons.push("Aligné avec la tendance supérieure"); }
    else if (direction !== "NEUTRE") { adjustment -= 6; reasons.push("Opposé à la tendance supérieure"); }
  } else if (regime.dominant === "RANGE") {
    if (direction === "NEUTRE") { adjustment += 7; reasons.push("Compatible avec le range dominant"); }
    else { adjustment -= 4; reasons.push("Extension directionnelle moins adaptée au range"); }
  } else if (regime.dominant === "TRANSITION") {
    if (direction === "NEUTRE") { adjustment += 4; reasons.push("Prudence adaptée à la transition"); }
    else { adjustment -= 2; reasons.push("Direction encore en transition"); }
  }
  if (regime.breakoutDirection === direction && direction !== "NEUTRE") {
    adjustment += 7; reasons.push("Cassure confirmée dans ce sens");
  } else if (regime.breakoutDirection !== "NEUTRE" && regime.breakoutDirection !== "CONFLIT" && direction !== "NEUTRE") {
    adjustment -= 7; reasons.push("Opposé à la cassure confirmée");
  }
  if (regime.fakeoutDirection !== "NEUTRE" && regime.fakeoutDirection !== "CONFLIT") {
    if (direction === regime.fakeoutDirection) { adjustment -= 7; reasons.push("Direction de la fausse cassure"); }
    else if (direction !== "NEUTRE") { adjustment += 4; reasons.push("Réintégration après fausse cassure"); }
  }
  adjustment = Math.max(-12, Math.min(12, adjustment));
  return { adjustment, label:adjustment > 0 ? "Mieux adapté au régime" : adjustment < 0 ? "Moins adapté au régime" : "Neutre", reasons };
}

function scenarioEvidence(direction, daily, m5, regimeContext) {
  const dailyScenario = (daily?.scenarios || []).find(x => x.direction === direction);
  const directionalAgents = (m5?.agents || []).filter(x =>
    x.available === true && x.name !== "Volatilité & ATR" && x.name !== "Macro, spread & fraîcheur"
  );
  const aligned = directionalAgents.filter(x =>
    direction === "HAUSSIER" ? x.score > 0 : direction === "BAISSIER" ? x.score < 0 : x.score === 0
  );
  const total = directionalAgents.length;
  const voteShare = total ? aligned.length / total : 0;
  const baseRankScore = Math.round((Number(dailyScenario?.score) || 0) * 0.6 + voteShare * 40);
  const regimeFit = regimeScenarioAdjustment(direction, regimeContext);
  const rankScore = clamp(baseRankScore + regimeFit.adjustment);
  return {
    rankScore, baseRankScore, regimeFit,
    dailyRankScore: finite(dailyScenario?.score) ? dailyScenario.score : null,
    alignedAgents: aligned.length,
    availableDirectionalAgents: total,
    evidence: [...(daily?.evidence || []).slice(0, 3), ...aligned.flatMap(x => x.evidence || []).slice(0, 4)]
  };
}

function buildScenario(direction, context) {
  const { price, atr, m5Range, h1Range, h4Range, evidence, ready } = context;
  const isBull = direction === "HAUSSIER";
  const isBear = direction === "BAISSIER";
  // A structural extreme can be valid but far beyond the stated intraday
  // horizon. Never publish it as a near-term target: prefer the nearest
  // M5/H1 level on the correct side of spot and cap distance by 4x M5 ATR.
  const directionalLevels = isBull
    ? [{ price:m5Range?.high, source:"M5" }, { price:h1Range?.high, source:"H1" }]
    : isBear
      ? [{ price:m5Range?.low, source:"M5" }, { price:h1Range?.low, source:"H1" }]
      : [];
  const maxTargetDistance = finite(atr) && atr > 0 ? atr * 4 : null;
  const eligibleTargets = directionalLevels.filter(level =>
    finite(price) && finite(level.price) && maxTargetDistance !== null &&
    (isBull ? level.price > price : level.price < price) &&
    Math.abs(level.price - price) <= maxTargetDistance
  ).sort((a,b) => Math.abs(a.price-price)-Math.abs(b.price-price));
  const selectedTarget = eligibleTargets[0] || null;
  const nearTarget = selectedTarget?.price ?? null;
  const extension = finite(price) && finite(atr) && atr > 0
    ? { low: Number((price - atr * 0.6).toFixed(2)), high: Number((price + atr * 0.6).toFixed(2)) }
    : null;
  return {
    id: direction,
    direction,
    rankScore: evidence.rankScore,
    baseRankScore: evidence.baseRankScore,
    regimeFit: evidence.regimeFit,
    evidence: evidence.evidence,
    alignedAgents: evidence.alignedAgents,
    availableDirectionalAgents: evidence.availableDirectionalAgents,
    trigger: !ready ? null : isBull
      ? (m5Range ? `Clôture M5 au-dessus de ${m5Range.high}` : "Confirmation haussière M5 requise")
      : isBear ? (m5Range ? `Clôture M5 sous ${m5Range.low}` : "Confirmation baissière M5 requise")
      : "Maintien dans le range sans cassure confirmée",
    invalidation: !ready ? null : isBull
      ? (m5Range ? `Clôture M5 sous ${m5Range.low}` : "Perte de la structure M5")
      : isBear ? (m5Range ? `Clôture M5 au-dessus de ${m5Range.high}` : "Reprise de la structure M5")
      : "Cassure confirmée du range H1",
    referenceTarget: ready ? nearTarget : null,
    targetPrice: ready && finite(nearTarget) ? nearTarget : null,
    targetSource: ready ? (selectedTarget?.source || null) : null,
    targetDistanceAtr: ready && finite(nearTarget) && finite(atr) && atr>0 ? Number((Math.abs(nearTarget-price)/atr).toFixed(2)) : null,
    targetZone: ready && finite(nearTarget) && finite(atr) && atr>0 ? {low:Number((nearTarget-atr*0.2).toFixed(5)),high:Number((nearTarget+atr*0.2).toFixed(5)),basis:"Zone indicative autour du niveau structurel M5/H1, limitée à 4 ATR"} : null,
    volatilityBand: ready ? extension : null,
    horizonMinutes: direction === "NEUTRE" ? [5, 15, 60] : [5, 15, 60, 240],
    note: "Scénario conditionnel. Le niveau cible est une référence de structure, pas une promesse de prix."
  };
}

export function buildOracleForecast({ results=[], quote=null, marketOpen=null, calendar=null, m5Forecast=null, dailyVision=null, liquidityMap=null, instrument="XAUUSD", now=Date.now() }={}) {
  const m1=usable(results,"M1"), m5=usable(results,"M5"), m15=usable(results,"M15");
  const h1=usable(results,"H1"), h4=usable(results,"H4"), d1=usable(results,"D1");
  const last=lastClosed(m5), price=finite(quote?.mid) ? quote.mid : last?.close ?? null;
  const atr=m5?.indicators?.atr14;
  const blockers=[];
  if (!m1) blockers.push("M1 fiable indisponible");
  if (!m5 || !last) blockers.push("Bougie M5 clôturée fiable indisponible");
  if (!m15) blockers.push("M15 fiable indisponible");
  if (marketOpen !== true) blockers.push("Marché live non confirmé");
  if (!finite(quote?.quoteAgeSeconds) || quote.quoteAgeSeconds > 60) blockers.push("Cotation live absente ou périmée");
  if (calendar?.stale !== true && calendar?.riskLevel === "FENETRE_ANNONCE") blockers.push("Fenêtre d'annonce économique active");
  if (!finite(atr) || atr <= 0) blockers.push("ATR M5 indisponible");
  const ready=blockers.length===0;
  const context={
    price, atr, m5Range:recentRange(m5), h1Range:recentRange(h1), h4Range:recentRange(h4), ready
  };
  const decisionMatrix=buildDecisionMatrix({m1,m5,m15,h1,h4,d1});
  const regimeContext=buildRegimeContext({M5:m5,M15:m15,H1:h1,H4:h4,D1:d1});
  const directions=["HAUSSIER","BAISSIER","NEUTRE"];
  const scenarios=directions.map(direction=>{
    const evidence=scenarioEvidence(direction,dailyVision,m5Forecast,regimeContext);
    return buildScenario(direction,{...context,evidence});
  }).sort((a,b)=>b.rankScore-a.rankScore);
  const availableFrames=["M1","M5","M15","H1","H4","D1"].filter(tf=>!!usable(results,tf));
  const agentCount=(m5Forecast?.agents||[]).filter(x=>x.available===true).length;
  const anchorTime=last ? Number(last.time)+300_000 : null;
  const anchorPrice=finite(last?.close) ? last.close : null;
  return {
    version:"oracle-core-v2",
    instrument,
    generatedAt:new Date(now).toISOString(),
    status:ready ? "SCENARIOS_CONDITIONNELS" : "OBSERVATION_SEULEMENT",
    marketRegime: regimeContext.dominant === "MIXTE" ? (m5?.regime?.regime || m15?.regime?.regime || "INDETERMINE") : regimeContext.dominant,
    regimeContext,
    dominantBias:ready ? (scenarios[0]?.direction || "NEUTRE") : "NEUTRE",
    reference:{ price, anchorPrice, anchorTime, atrM5:finite(atr)?atr:null },
    horizons:{
      micro:{ timeframes:["M1","M5"], minutes:[1,5,15], status:m1&&m5?"AVAILABLE":"PARTIAL" },
      intraday:{ timeframes:["M15","H1"], minutes:[15,60,240], status:m15&&h1?"AVAILABLE":"PARTIAL" },
      daily:{ timeframes:["H4","D1"], minutes:[240,1440], status:h4&&d1?"AVAILABLE":"PARTIAL" }
    },
    scenarioMethodology:"Classement relatif fondé sur la vision journalière, les votes M5 et un ajustement borné selon le régime multi-horizons. Ce score n'est pas une probabilité calibrée.",
    scenarios,
    decisionMatrix,
    liquidityContext: liquidityMap ? {
      nearestBuySide: liquidityMap.nearestBuySide?.price ?? null,
      nearestSellSide: liquidityMap.nearestSellSide?.price ?? null,
      reversalDirection: liquidityMap.reversalHunter?.direction || "NEUTRE",
      reversalStage: liquidityMap.reversalHunter?.stage || "INDETERMINE",
      reversalScore: liquidityMap.reversalHunter?.score ?? 0,
      confirmationTimeframes: liquidityMap.reversalHunter?.structureConfirmations || []
    } : null,
    agentCoverage:{available:agentCount,total:Array.isArray(m5Forecast?.agents)?m5Forecast.agents.length:0},
    dataCoverage:{availableTimeframes:availableFrames,quoteAgeSeconds:finite(quote?.quoteAgeSeconds)?quote.quoteAgeSeconds:null},
    dataQuality:buildDataQualityReport(results,["M1","M5","M15","H1","H4","D1"]),
    blockers,
    revisionPolicy:"Nouvel instantané à chaque nouvelle clôture M5. Les prévisions historiques ne sont jamais réécrites.",
    execution:"SIGNALS ONLY · NO REAL ORDERS",
    liveTrading:false
  };
}

export async function recordOracleSnapshot(db, forecast) {
  if (!db || !forecast || forecast.status !== "SCENARIOS_CONDITIONNELS" ||
      !Number.isFinite(forecast.reference?.anchorTime) || !Number.isFinite(forecast.reference?.anchorPrice)) {
    return { available:!!db, recorded:false, reason:db?"FORECAST_NOT_READY":"D1_BINDING_UNAVAILABLE" };
  }
  const forecastId=`${forecast.instrument||"XAUUSD"}:${forecast.reference.anchorTime}:${forecast.version}`;
  try {
    const result=await db.prepare(`
      INSERT OR IGNORE INTO oracle_forecast_snapshots
        (forecast_id,instrument,model_version,anchor_time_ms,anchor_price,status,payload_json)
      VALUES (?,?,?,?,?,?,?)
    `).bind(forecastId,forecast.instrument,forecast.version,forecast.reference.anchorTime,
      forecast.reference.anchorPrice,forecast.status,JSON.stringify(forecast)).run();
    return {available:true,recorded:Number(result?.meta?.changes||0)>0,forecastId};
  } catch(error) {
    return {available:false,recorded:false,reason:"ORACLE_SNAPSHOT_STORAGE_ERROR",detail:String(error?.message||error)};
  }
}

export async function readLatestOracleForecast(db, instrument="XAUUSD") {
  if (!db) return {ok:false,available:false,reason:"D1_BINDING_UNAVAILABLE"};
  try {
    const statement = instrument === "XAUUSD"
      ? db.prepare(`
          SELECT forecast_id,created_at,payload_json
          FROM oracle_forecast_snapshots
          WHERE instrument='XAUUSD'
          ORDER BY anchor_time_ms DESC LIMIT 1
        `)
      : db.prepare(`
          SELECT forecast_id,created_at,payload_json
          FROM oracle_forecast_snapshots
          WHERE instrument=?
          ORDER BY anchor_time_ms DESC LIMIT 1
        `).bind(instrument);
    const row=await statement.first();
    if (!row) return {ok:true,available:true,forecast:null};
    return {ok:true,available:true,forecastId:row.forecast_id,createdAt:row.created_at,forecast:JSON.parse(row.payload_json)};
  } catch(error) {
    return {ok:false,available:false,reason:"ORACLE_STORAGE_ERROR",detail:String(error?.message||error)};
  }
}
