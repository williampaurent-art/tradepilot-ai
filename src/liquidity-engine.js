/**
 * TradePilot Liquidity Map & Reversal Hunter.
 * Uses confirmed pivots from completed candles only.
 * Sweep/reclaim labels are structural observations, never entry instructions.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const round = value => Number(value.toFixed(2));
const TF_WEIGHT = { M5: 1, M15: 1.4, H1: 1.8, H4: 2 };

function validFrame(item) {
  return item?.ok === true && item.analysis?.dataQuality?.ok === true &&
    Array.isArray(item.analysis.candles) && item.analysis.candles.length >= 12;
}

function confirmedPivots(candles, left=2, right=2) {
  const highs=[], lows=[];
  for (let i=left; i<candles.length-right; i++) {
    const candle=candles[i];
    let high=true, low=true;
    for (let j=i-left; j<=i+right; j++) {
      if (j===i) continue;
      if (candles[j].high>=candle.high) high=false;
      if (candles[j].low<=candle.low) low=false;
    }
    if (high) highs.push({price:candle.high,time:candle.time,index:i,side:"high"});
    if (low) lows.push({price:candle.low,time:candle.time,index:i,side:"low"});
  }
  return {highs,lows};
}

function clusterLevels(points, side, tolerance, timeframe) {
  const sorted=[...points].sort((a,b)=>a.price-b.price);
  const groups=[];
  for (const point of sorted) {
    let group=groups.find(g=>Math.abs(g.mean-point.price)<=tolerance);
    if (!group) { group={points:[]}; groups.push(group); }
    group.points.push(point);
    group.mean=group.points.reduce((sum,p)=>sum+p.price,0)/group.points.length;
  }
  return groups.filter(g=>g.points.length>=2).map(g=>({
    type: side==="high" ? "BUY_SIDE_LIQUIDITY" : "SELL_SIDE_LIQUIDITY",
    timeframe,
    price:round(g.mean),
    touches:g.points.length,
    // Groups are assembled in price order, not time order. Derive temporal
    // bounds explicitly so firstSeen/lastSeen remain chronological.
    firstSeen:Math.min(...g.points.map(p=>p.time).filter(finite)),
    lastSeen:Math.max(...g.points.map(p=>p.time).filter(finite)),
    strength:Math.min(100,50+g.points.length*10)
  }));
}

function analyzeFrame(item, price) {
  const timeframe=item.timeframe, analysis=item.analysis, candles=analysis.candles;
  const recent=candles.slice(-120);
  const atr=analysis.indicators?.atr14;
  const typicalRange=finite(atr)&&atr>0?atr:Math.max(...recent.slice(-20).map(c=>c.high-c.low));
  const tolerance=Math.max(0.01,typicalRange*0.12);
  const pivots=confirmedPivots(recent);
  const pools=[
    ...clusterLevels(pivots.highs,"high",tolerance,timeframe),
    ...clusterLevels(pivots.lows,"low",tolerance,timeframe)
  ];
  const latest=candles[candles.length-1];
  const previous=candles[candles.length-2];
  const sweepEvents=[];
  for (const pivot of [...pivots.highs.slice(-6),...pivots.lows.slice(-6)]) {
    // Only test the last closed candle against a pivot confirmed before it.
    if (pivot.index>=recent.length-3) continue;
    const sweptHigh=pivot.side==="high" && latest.high>pivot.price+tolerance*0.05 && latest.close<pivot.price;
    const sweptLow=pivot.side==="low" && latest.low<pivot.price-tolerance*0.05 && latest.close>pivot.price;
    if (sweptHigh || sweptLow) {
      const range=Math.max(latest.high-latest.low,1e-9);
      const body=Math.abs(latest.close-latest.open);
      const reclaimStrength=Math.min(100,Math.round((Math.abs(latest.close-pivot.price)/range)*100 + (body/range)*25));
      sweepEvents.push({
        type:sweptHigh?"BUY_SIDE_SWEEP":"SELL_SIDE_SWEEP",
        timeframe, level:round(pivot.price), candleTime:latest.time,
        close:round(latest.close), reclaimConfirmed:true,
        displacement:body/range>=0.45,
        strength:reclaimStrength,
        followThroughConfirmed:previous ? (sweptHigh ? latest.close<previous.low : latest.close>previous.high) : false
      });
    }
  }
  const structure=analysis.structure||{};
  return {timeframe,weight:TF_WEIGHT[timeframe]||1,price,atr:finite(atr)?atr:null,
    latest, pivots,pools,sweepEvents,structure};
}

function dedupePools(pools, tolerance) {
  const out=[];
  for (const pool of [...pools].sort((a,b)=>a.price-b.price)) {
    const existing=out.find(x=>x.type===pool.type&&Math.abs(x.price-pool.price)<=tolerance);
    if (!existing) out.push({...pool,sourceTimeframes:[pool.timeframe]});
    else {
      existing.price=round((existing.price*existing.touches+pool.price*pool.touches)/(existing.touches+pool.touches));
      existing.touches+=pool.touches;
      existing.strength=Math.min(100,existing.strength+10);
      if (!existing.sourceTimeframes.includes(pool.timeframe)) existing.sourceTimeframes.push(pool.timeframe);
    }
  }
  return out;
}

export function buildLiquidityMap({results=[],quote=null,marketOpen=null,instrument="XAUUSD",now=Date.now()}={}) {
  const frames=results.filter(validFrame).filter(x=>TF_WEIGHT[x.timeframe]);
  const livePrice=finite(quote?.mid)&&quote?.marketState==="open"&&finite(quote?.quoteAgeSeconds)&&quote.quoteAgeSeconds<=60
    ? quote.mid : null;
  const fallback=frames.find(x=>x.timeframe==="M5")?.analysis.candles.at(-1)?.close;
  const referencePrice=livePrice??(finite(fallback)?fallback:null);
  const analyzed=frames.map(item=>analyzeFrame(item,referencePrice));
  const allPools=analyzed.flatMap(x=>x.pools);
  const atr=analyzed.find(x=>x.timeframe==="M5")?.atr;
  const mergeTolerance=finite(atr)&&atr>0?atr*0.18:0.1;
  const pools=dedupePools(allPools,mergeTolerance).map(pool=>({
    ...pool,
    distance:finite(referencePrice)?round(pool.price-referencePrice):null,
    distanceAbs:finite(referencePrice)?round(Math.abs(pool.price-referencePrice)):null
  })).sort((a,b)=>(a.distanceAbs??Infinity)-(b.distanceAbs??Infinity));
  const events=analyzed.flatMap(x=>x.sweepEvents).sort((a,b)=>b.candleTime-a.candleTime);
  const freshQuote=livePrice!==null;
  const blockers=[];
  if (!analyzed.some(x=>x.timeframe==="M5")) blockers.push("Structure M5 fiable indisponible");
  if (!analyzed.some(x=>x.timeframe==="M15")) blockers.push("Structure M15 fiable indisponible");
  if (!freshQuote || marketOpen!==true) blockers.push("Cotation live non confirmée : carte en observation");
  const latestEvent=events[0]||null;
  const reversalDirection=latestEvent?.type==="SELL_SIDE_SWEEP"?"HAUSSIER":
    latestEvent?.type==="BUY_SIDE_SWEEP"?"BAISSIER":"NEUTRE";
  const structureConfirmations=latestEvent ? analyzed.filter(x=>
    latestEvent.type==="SELL_SIDE_SWEEP"
      ? x.structure?.choch==="CHOCH_HAUSSIER"||x.structure?.bos==="BOS_HAUSSIER"
      : x.structure?.choch==="CHOCH_BAISSIER"||x.structure?.bos==="BOS_BAISSIER"
  ).map(x=>x.timeframe) : [];
  const reversalStage=!latestEvent?"AUCUN_SWEEP_RECENT":
    structureConfirmations.length?"CHOCH_BOS_CONFIRME":
    latestEvent.followThroughConfirmed?"REINTEGRATION_AVEC_FOLLOW_THROUGH":
    latestEvent.displacement?"REINTEGRATION_AVEC_DISPLACEMENT":"SWEEP_REINTEGRE_A_SURVEILLER";
  const reversalScore=latestEvent?Math.min(100,Math.round(latestEvent.strength*0.55+
    (latestEvent.displacement?15:0)+(latestEvent.followThroughConfirmed?15:0)+
    Math.min(15,structureConfirmations.length*5))):0;
  return {
    version:"liquidity-map-v1",instrument,generatedAt:new Date(now).toISOString(),
    status:analyzed.length?"STRUCTURE_OBSERVATION":"DONNEES_STRUCTURE_INSUFFISANTES",
    referencePrice:finite(referencePrice)?round(referencePrice):null,
    priceSource:livePrice!==null?"LIVE_QUOTE":"LAST_CLOSED_M5",
    pools:pools.slice(0,30),
    nearestBuySide:pools.find(x=>x.type==="BUY_SIDE_LIQUIDITY")||null,
    nearestSellSide:pools.find(x=>x.type==="SELL_SIDE_LIQUIDITY")||null,
    recentSweeps:events.slice(0,12),
    reversalHunter:{
      direction:reversalDirection,stage:reversalStage,score:reversalScore,
      event:latestEvent,structureConfirmations,
      interpretation:!latestEvent?"Aucun balayage récent suffisamment caractérisé.":
        reversalStage==="CHOCH_BOS_CONFIRME"?"Balayage suivi d'une confirmation structurelle multi-timeframe.":
        "Balayage et réintégration détectés ; attendre une confirmation structurelle avant toute conclusion."
    },
    coverage:analyzed.map(x=>x.timeframe),
    blockers,
    methodology:"Pivots confirmés avec bougies à droite, égalités de niveaux tolérées par ATR, balayage validé uniquement sur clôture. Scores heuristiques, sans valeur probabiliste.",
    execution:"SIGNALS ONLY · NO REAL ORDERS",liveTrading:false
  };
}
