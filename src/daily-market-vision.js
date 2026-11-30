/**
 * TradePilot Daily Market Vision.
 * Builds revisable intraday scenarios from completed OHLC candles only.
 * Scenario scores are relative heuristic rankings, never probabilities.
 * Read-only: no Telegram, no order placement, no execution path.
 */
const finite = n => typeof n === "number" && Number.isFinite(n);
const clamp = (n, lo=0, hi=100) => Math.max(lo, Math.min(hi, n));
const directionSign = d => d === "HAUSSIER" ? 1 : d === "BAISSIER" ? -1 : 0;

function usableFrame(byTf, tf) {
  const item = byTf[tf];
  return item?.ok === true && item.analysis?.dataQuality?.ok === true
    ? item.analysis : null;
}

function candleRange(candles) {
  if (!Array.isArray(candles) || !candles.length) return null;
  const highs = candles.map(x => x.high).filter(finite);
  const lows = candles.map(x => x.low).filter(finite);
  if (!highs.length || !lows.length) return null;
  return { high: Math.max(...highs), low: Math.min(...lows) };
}

export function buildDailyMarketVision({ results=[], quote=null, marketOpen=null, calendar=null, liquidityMap=null, now=Date.now() }={}) {
  const byTf = Object.fromEntries(results.map(x => [x.timeframe, x]));
  const frames = Object.fromEntries(["M5","M15","H1","H4","D1"].map(tf => [tf, usableFrame(byTf, tf)]));
  const available = Object.entries(frames).filter(([,v]) => !!v).map(([k]) => k);
  const blockers = [];
  if (!frames.H1) blockers.push("Historique H1 fiable indisponible");
  if (!frames.M15) blockers.push("Contexte M15 indisponible");
  if (marketOpen !== true) blockers.push("Marché live non confirmé");
  if (!finite(quote?.quoteAgeSeconds) || quote.quoteAgeSeconds > 60) blockers.push("Cotation live absente ou périmée");
  const eventRisk = calendar?.stale !== true && calendar?.riskLevel === "FENETRE_ANNONCE";
  if (eventRisk) blockers.push("Fenêtre d'annonce économique active");

  const weights = { M5:1, M15:2, H1:3, H4:2, D1:1 };
  let trendScore=0, totalWeight=0;
  const evidence=[];
  for (const [tf, weight] of Object.entries(weights)) {
    const a=frames[tf];
    if (!a) continue;
    // The denominator represents every available timeframe, including
    // neutral ones. Otherwise a single directional timeframe could report
    // 100% agreement while all other available horizons are neutral.
    totalWeight += weight;
    const s=directionSign(a.trend?.direction);
    if (s) {
      trendScore += s*weight;
      evidence.push(tf+" : tendance "+a.trend.direction.toLowerCase());
    }
  }

  const h1Candles=frames.H1?.candles || [];
  const h4Candles=frames.H4?.candles || [];
  const m15Candles=frames.M15?.candles || [];
  const h1Range=candleRange(h1Candles.slice(-24));
  const h4Range=candleRange(h4Candles.slice(-12));
  const lastH1=h1Candles.at(-1), lastM15=m15Candles.at(-1);
  const currentPrice=finite(quote?.mid) ? quote.mid :
    finite(lastM15?.close) ? lastM15.close : null;
  const h1Position=h1Range && finite(currentPrice) && h1Range.high>h1Range.low
    ? clamp((currentPrice-h1Range.low)/(h1Range.high-h1Range.low)*100) : null;

  // Short-term pressure and range location modify, but do not override, higher-TF context.
  let shortPressure=0;
  const m5=frames.M5, m15=frames.M15;
  if (m5?.trend?.direction==="HAUSSIER") shortPressure+=1;
  if (m5?.trend?.direction==="BAISSIER") shortPressure-=1;
  if (m15?.trend?.direction==="HAUSSIER") shortPressure+=1;
  if (m15?.trend?.direction==="BAISSIER") shortPressure-=1;
  if (finite(m5?.indicators?.rsi14)) {
    if (m5.indicators.rsi14>=58) shortPressure+=0.5;
    if (m5.indicators.rsi14<=42) shortPressure-=0.5;
  }

  const combined=trendScore + shortPressure;
  const bias=combined>=2 ? "HAUSSIER" : combined<=-2 ? "BAISSIER" : "NEUTRE";
  const bullishRaw=clamp(50+combined*6);
  const bearishRaw=clamp(50-combined*6);
  const neutralRaw=clamp(100-Math.abs(combined)*10);
  const total=bullishRaw+bearishRaw+neutralRaw || 1;
  const scenarios=[
    { id:"HAUSSE", direction:"HAUSSIER", score:Math.round(bullishRaw/total*100) },
    { id:"CONSOLIDATION", direction:"NEUTRE", score:Math.round(neutralRaw/total*100) },
    { id:"BAISSE", direction:"BAISSIER", score:Math.round(bearishRaw/total*100) }
  ].sort((a,b)=>b.score-a.score);

  const aligned = bias!=="NEUTRE" &&
    ["H1","H4","D1"].filter(tf=>frames[tf]?.trend?.direction===bias).length;
  const reversal=liquidityMap?.reversalHunter||{};
  const reversalDirection=["HAUSSIER","BAISSIER"].includes(reversal.direction)?reversal.direction:"NEUTRE";
  const reversalStage=String(reversal.stage||"");
  const reversalScore=finite(reversal.score)?clamp(reversal.score):0;
  const reversalConfirmed=reversalDirection!=="NEUTRE"&&reversalStage==="CHOCH_BOS_CONFIRME"&&
    Array.isArray(reversal.structureConfirmations)&&reversal.structureConfirmations.length>0;
  const reversalEarly=reversalDirection!=="NEUTRE"&&
    ["REINTEGRATION_AVEC_FOLLOW_THROUGH","REINTEGRATION_AVEC_DISPLACEMENT","SWEEP_REINTEGRE_A_SURVEILLER"].includes(reversalStage);
  const transitionActive=reversalConfirmed||reversalEarly;
  let phase="STRUCTURE_EN_CONSTRUCTION";
  if (bias!=="NEUTRE" && aligned>=2) phase="TENDANCE_MULTI_HORIZON";
  if (h1Position!==null && (h1Position>=85 || h1Position<=15)) phase="ZONE_EXTREME_DU_RANGE";
  if (m5?.volatility?.status==="CONTRACTION" || m15?.volatility?.status==="CONTRACTION") phase="COMPRESSION_AVANT_EXPANSION_POTENTIELLE";
  if (reversalEarly) phase="RETOURNEMENT_PRECOCE_A_CONFIRMER";
  if (reversalConfirmed) phase="RETOURNEMENT_STRUCTUREL_CONFIRME";

  const path=[];
  if (bias==="HAUSSIER") {
    path.push("Surveiller un repli vers les supports récents plutôt que poursuivre une impulsion étendue");
    path.push("Chercher une reprise du momentum M1/M5 et une défense du niveau de repli");
    path.push("Évaluer une extension vers les sommets H1/H4 si la structure casse et tient");
  } else if (bias==="BAISSIER") {
    path.push("Surveiller un rebond vers les résistances récentes plutôt que vendre un mouvement déjà étendu");
    path.push("Chercher un rejet confirmé et une reprise de la pression vendeuse M1/M5");
    path.push("Évaluer une extension vers les creux H1/H4 si le support cède en clôture");
  } else {
    path.push("Traiter le marché comme un équilibre tant qu'aucune clôture ne valide une sortie de range");
    path.push("Surveiller les balayages des bornes puis les réintégrations");
    path.push("Ne privilégier une direction qu'après confirmation M15/H1");
  }

  const rangeTargets={
    h1High:h1Range?.high ?? null, h1Low:h1Range?.low ?? null,
    h4High:h4Range?.high ?? null, h4Low:h4Range?.low ?? null,
    h1RangePositionPercent:h1Position===null?null:Math.round(h1Position)
  };
  const ready=!!frames.H1 && !!frames.M15 && available.length>=3 &&
    marketOpen===true && finite(quote?.quoteAgeSeconds) && quote.quoteAgeSeconds<=60;
  const confidenceIndex=Math.round(clamp(totalWeight ? Math.abs(trendScore)/totalWeight*100 : 0));
  return {
    version:"daily-market-vision-v1",
    status:ready ? (bias==="NEUTRE"?"SCENARIO_A_CONSTRUIRE":"SCENARIO_PROVISOIRE") : "OBSERVATION_SEULEMENT",
    horizon:"NEXT_24H_REVISABLE",
    horizonMinutes:1440,
    generatedAt:new Date(now).toISOString(),
    bias:ready?bias:"NEUTRE",
    phase,
    regimeTransition:{
      status:reversalConfirmed?"CONFIRME":reversalEarly?"PRECOCE_A_CONFIRMER":"AUCUN_RETOURNEMENT_CONVERGENT",
      direction:transitionActive?reversalDirection:"NEUTRE",
      stage:reversalStage||"AUCUN_SWEEP_RECENT",
      score:transitionActive?reversalScore:0,
      confirmationTimeframes:Array.isArray(reversal.structureConfirmations)?reversal.structureConfirmations:[],
      confirmed:reversalConfirmed,
      conflictsWithCurrentBias:reversalConfirmed&&bias!=="NEUTRE"&&bias!==reversalDirection,
      interpretation:reversalConfirmed
        ? "Un balayage/réintégration est accompagné d'une confirmation structurelle. Le biais de tendance existant reste affiché séparément et doit être réévalué."
        : reversalEarly
          ? "Un retournement précoce est détecté, mais la structure n'est pas encore confirmée. Ne pas le traiter comme un signal directionnel."
          : "Aucune confluence de retournement suffisamment caractérisée."
    },
    confidenceIndex:ready?confidenceIndex:null,
    scenarios,
    path:ready?path:[],
    levels:rangeTargets,
    evidence:evidence.slice(0,8),
    invalidation: bias==="HAUSSIER" ? "Une clôture H1 sous le creux structurel invaliderait le scénario haussier." :
      bias==="BAISSIER" ? "Une clôture H1 au-dessus du sommet structurel invaliderait le scénario baissier." :
      "Une sortie de range confirmée en clôture H1 permettra de réévaluer le biais.",
    revisionPolicy:"Réévaluer à chaque nouvelle clôture M5 et à chaque changement significatif de structure M15/H1.",
    blockers,
    dataCoverage:{availableTimeframes:available,requiredForDirectionalScenario:["M15","H1"],quoteFresh:finite(quote?.quoteAgeSeconds)&&quote.quoteAgeSeconds<=60},
    note:"Scores de classement heuristiques, pas des probabilités calibrées. Les trajectoires sont des scénarios conditionnels, non des prédictions certaines. Aucun ordre réel."
  };
}
