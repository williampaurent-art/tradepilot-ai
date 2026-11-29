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

function scenarioEvidence(direction, daily, m5) {
  const dailyScenario = (daily?.scenarios || []).find(x => x.direction === direction);
  const directionalAgents = (m5?.agents || []).filter(x =>
    x.available === true && x.name !== "Volatilité & ATR" && x.name !== "Macro, spread & fraîcheur"
  );
  const aligned = directionalAgents.filter(x =>
    direction === "HAUSSIER" ? x.score > 0 : direction === "BAISSIER" ? x.score < 0 : x.score === 0
  );
  const total = directionalAgents.length;
  const voteShare = total ? aligned.length / total : 0;
  const rankScore = clamp(Math.round((Number(dailyScenario?.score) || 0) * 0.6 + voteShare * 40));
  return {
    rankScore,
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
  const nearTarget = isBull ? (h1Range?.high ?? m5Range?.high ?? null)
    : isBear ? (h1Range?.low ?? m5Range?.low ?? null) : null;
  const extension = finite(price) && finite(atr) && atr > 0
    ? { low: Number((price - atr * 0.6).toFixed(2)), high: Number((price + atr * 0.6).toFixed(2)) }
    : null;
  return {
    id: direction,
    direction,
    rankScore: evidence.rankScore,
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
    targetZone: ready && finite(nearTarget) && finite(atr) && atr>0 ? {low:Number((nearTarget-atr*0.2).toFixed(5)),high:Number((nearTarget+atr*0.2).toFixed(5)),basis:"Zone indicative autour du niveau structurel H1/M5"} : null,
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
  const directions=["HAUSSIER","BAISSIER","NEUTRE"];
  const scenarios=directions.map(direction=>{
    const evidence=scenarioEvidence(direction,dailyVision,m5Forecast);
    return buildScenario(direction,{...context,evidence});
  }).sort((a,b)=>b.rankScore-a.rankScore);
  const availableFrames=["M1","M5","M15","H1","H4","D1"].filter(tf=>!!usable(results,tf));
  const agentCount=(m5Forecast?.agents||[]).filter(x=>x.available===true).length;
  const anchorTime=last ? Number(last.time)+300_000 : null;
  const anchorPrice=finite(last?.close) ? last.close : null;
  return {
    version:"oracle-core-v1",
    instrument,
    generatedAt:new Date(now).toISOString(),
    status:ready ? "SCENARIOS_CONDITIONNELS" : "OBSERVATION_SEULEMENT",
    marketRegime: m5?.regime?.regime || m15?.regime?.regime || "INDETERMINE",
    dominantBias:ready ? (scenarios[0]?.direction || "NEUTRE") : "NEUTRE",
    reference:{ price, anchorPrice, anchorTime, atrM5:finite(atr)?atr:null },
    horizons:{
      micro:{ timeframes:["M1","M5"], minutes:[1,5,15], status:m1&&m5?"AVAILABLE":"PARTIAL" },
      intraday:{ timeframes:["M15","H1"], minutes:[15,60,240], status:m15&&h1?"AVAILABLE":"PARTIAL" },
      daily:{ timeframes:["H4","D1"], minutes:[240,1440], status:h4&&d1?"AVAILABLE":"PARTIAL" }
    },
    scenarioMethodology:"Classement relatif fondé sur la vision journalière et les votes M5 disponibles. Ce score n'est pas une probabilité calibrée.",
    scenarios,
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
