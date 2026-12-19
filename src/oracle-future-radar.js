/**
 * Oracle Future Radar.
 * Builds conditional volatility envelopes and liquidity-aware paths from closed candles.
 * These are scenario boundaries, not price targets or probabilities.
 */
import { measureLiveQuoteImpulse } from "./early-momentum-alerts.js";

const finite = value => typeof value === "number" && Number.isFinite(value);
const round = value => Number(value.toFixed(2));
const clamp = (value,min=0,max=100) => Math.max(min,Math.min(max,value));

function frameOf(results,timeframe) {
  const item=(results||[]).find(row=>row.timeframe===timeframe);
  return item?.ok===true && item.analysis?.dataQuality?.ok===true ? item.analysis : null;
}
function average(values) {
  const valid=values.filter(finite);
  return valid.length ? valid.reduce((sum,value)=>sum+value,0)/valid.length : null;
}
function candleRange(candles) {
  return candles.filter(c=>finite(c?.high)&&finite(c?.low)&&c.high>=c.low).map(c=>c.high-c.low);
}
function volatilityState(m5) {
  const candles=m5?.candles||[];
  if(candles.length<26) return {state:"INDETERMINEE",compressionRatio:null,lastRangeRatio:null,expansionScore:null};
  const ranges=candleRange(candles);
  const recent=average(ranges.slice(-5));
  const baseline=average(ranges.slice(-25,-5));
  const last=ranges.at(-1);
  if(!finite(recent)||!finite(baseline)||baseline<=0) return {state:"INDETERMINEE",compressionRatio:null,lastRangeRatio:null,expansionScore:null};
  const compressionRatio=recent/baseline;
  const lastRangeRatio=finite(last)?last/baseline:null;
  const state=compressionRatio<=0.72?"COMPRESSION":compressionRatio>=1.35?"EXPANSION":"NORMALE";
  const expansionScore=Math.round(clamp((compressionRatio-0.7)*100/0.8));
  return {state,compressionRatio:Number(compressionRatio.toFixed(2)),lastRangeRatio:finite(lastRangeRatio)?Number(lastRangeRatio.toFixed(2)):null,expansionScore};
}
function rangeBreak(m5) {
  const candles=m5?.candles||[];
  if(candles.length<22) return {state:"NON_EVALUE",direction:"NEUTRE",upper:null,lower:null,close:null};
  const last=candles.at(-1),prior=candles.slice(-21,-1);
  const upper=Math.max(...prior.map(c=>c.high).filter(finite));
  const lower=Math.min(...prior.map(c=>c.low).filter(finite));
  const direction=last.close>upper?"HAUSSIER":last.close<lower?"BAISSIER":"NEUTRE";
  return {state:direction==="NEUTRE"?"DANS_LE_RANGE":"CASSURE_EN_CLOTURE",direction,upper:finite(upper)?round(upper):null,lower:finite(lower)?round(lower):null,close:finite(last.close)?round(last.close):null};
}
function falseBreakoutRadar(m5) {
  const candles=m5?.candles||[];
  if(candles.length<23) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",level:null,breakType:null,followThrough:false};
  const valid=c=>finite(c?.open)&&finite(c?.close)&&finite(c?.high)&&finite(c?.low)&&c.high>=c.low;
  const last=candles.at(-1),previous=candles.at(-2),prior=candles.slice(-22,-2);
  if(!valid(last)||!valid(previous)||prior.length<18||prior.some(c=>!valid(c))) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",level:null,breakType:null,followThrough:false};
  const upper=Math.max(...prior.map(c=>c.high)),lower=Math.min(...prior.map(c=>c.low));
  const atr=m5?.indicators?.atr14,buffer=finite(atr)&&atr>0?Math.max(0.01,atr*0.1):0.1;
  const sweepHigh=last.high>upper+buffer&&last.close<upper,sweepLow=last.low<lower-buffer&&last.close>lower;
  const failedBullBreak=previous.close>upper+buffer&&last.close<upper,failedBearBreak=previous.close<lower-buffer&&last.close>lower;
  let direction="NEUTRE",status="AUCUN_FAUX_BREAKOUT",level=null,breakType=null,followThrough=false;
  if(sweepHigh||failedBullBreak){direction="BAISSIER";level=round(upper);breakType=sweepHigh?"SWEEP_REINTEGRE":"CASSURE_HAUSSIERE_REINTEGREE";followThrough=last.close<previous.low;}
  else if(sweepLow||failedBearBreak){direction="HAUSSIER";level=round(lower);breakType=sweepLow?"SWEEP_REINTEGRE":"CASSURE_BAISSIERE_REINTEGREE";followThrough=last.close>previous.high;}
  if(direction!=="NEUTRE") status=followThrough?"PIEGE_AVEC_FOLLOW_THROUGH":"FAUSSE_CASSURE_A_CONFIRMER";
  return {status,direction,level,breakType,followThrough,range:{upper:round(upper),lower:round(lower)},interpretation:direction==="NEUTRE"?"Aucun piège à liquidité récent détecté sur les clôtures disponibles.":followThrough?"Fausse cassure réintégrée avec follow-through : rejet renforcé, attendre le contexte supérieur.":"Dépassement puis réintégration détectés : piège potentiel, attendre une confirmation avant toute décision."};
}
function earlyMomentum(m5) {
  const candles=m5?.candles||[];
  if(candles.length<26) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",score:null,rangeExpansionRatio:null,bodyRatio:null,closeLocation:null,breakout:false};
  const valid=c=>finite(c?.open)&&finite(c?.close)&&finite(c?.high)&&finite(c?.low)&&c.high>c.low;
  const recent=candles.slice(-3),baseline=candles.slice(-23,-3).filter(valid);
  if(recent.some(c=>!valid(c))||baseline.length<15) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",score:null,rangeExpansionRatio:null,bodyRatio:null,closeLocation:null,breakout:false};
  const avg=rows=>rows.reduce((sum,c)=>sum+(c.high-c.low),0)/rows.length;
  const baselineRange=avg(baseline),recentRange=avg(recent);
  if(!finite(baselineRange)||baselineRange<=0) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",score:null,rangeExpansionRatio:null,bodyRatio:null,closeLocation:null,breakout:false};
  const rangeExpansionRatio=recentRange/baselineRange;
  const bodyRatio=recent.reduce((sum,c)=>sum+Math.abs(c.close-c.open)/(c.high-c.low),0)/recent.length;
  const last=recent.at(-1),closeLocation=(last.close-last.low)/(last.high-last.low);
  const netMove=recent.at(-1).close-recent[0].open;
  const candidateDirection=netMove>0?"HAUSSIER":netMove<0?"BAISSIER":"NEUTRE";
  const aligned=candidateDirection==="HAUSSIER"?recent.filter(c=>c.close>c.open).length:
    candidateDirection==="BAISSIER"?recent.filter(c=>c.close<c.open).length:0;
  const prior=candles.slice(-13,-3).filter(valid);
  const priorHigh=prior.length?Math.max(...prior.map(c=>c.high)):null;
  const priorLow=prior.length?Math.min(...prior.map(c=>c.low)):null;
  const breakout=candidateDirection==="HAUSSIER"?last.close>priorHigh:
    candidateDirection==="BAISSIER"?last.close<priorLow:false;
  const locationStrength=candidateDirection==="HAUSSIER"?closeLocation:
    candidateDirection==="BAISSIER"?1-closeLocation:0;
  const expansionPoints=clamp((rangeExpansionRatio-1)*40,0,25);
  const bodyPoints=clamp(bodyRatio*25,0,25);
  const locationPoints=clamp((locationStrength-0.5)*50,0,15);
  const persistencePoints=aligned/3*20;
  const breakoutPoints=breakout?15:0;
  const score=Math.round(expansionPoints+bodyPoints+locationPoints+persistencePoints+breakoutPoints);
  const early=candidateDirection!=="NEUTRE"&&rangeExpansionRatio>=1.15&&bodyRatio>=0.45&&aligned>=2&&locationStrength>=0.65&&score>=55;
  const confirmed=early&&breakout&&score>=68;
  return {
    status:confirmed?"IMPULSION_CLOTUREE":early?"ACCELERATION_PRECOCE":"PAS_D_ACCELERATION_CONVERGENTE",
    direction:early?candidateDirection:"NEUTRE",candidateDirection,
    score,rangeExpansionRatio:Number(rangeExpansionRatio.toFixed(2)),
    bodyRatio:Number(bodyRatio.toFixed(2)),closeLocation:Number(closeLocation.toFixed(2)),
    alignedCandles:aligned,breakout,referenceRange:{high:priorHigh,low:priorLow},
    note:confirmed?"Expansion, corps directionnels et cassure du range récent réunis en clôture."
      :early?"Accélération détectée sur bougies clôturées, mais cassure de range non confirmée."
      :"Pas assez de confluence pour qualifier une accélération directionnelle."
  };
}

function preExpansionPressure(m5) {
  const candles=m5?.candles||[];
  const valid=c=>finite(c?.open)&&finite(c?.close)&&finite(c?.high)&&finite(c?.low)&&c.high>c.low&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close);
  if(candles.length<30) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",score:null,compressionRatio:null,driftAtr:null,alignedCloses:0,breakout:false};
  const recent=candles.slice(-8),baseline=candles.slice(-28,-8);
  if(recent.some(c=>!valid(c))||baseline.some(c=>!valid(c))) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",score:null,compressionRatio:null,driftAtr:null,alignedCloses:0,breakout:false};
  const meanRange=rows=>average(rows.map(c=>c.high-c.low));
  const baselineRange=meanRange(baseline),recentRange=meanRange(recent),atr=m5?.indicators?.atr14;
  if(!finite(baselineRange)||baselineRange<=0||!finite(atr)||atr<=0) return {status:"DONNEES_INSUFFISANTES",direction:"NEUTRE",score:null,compressionRatio:null,driftAtr:null,alignedCloses:0,breakout:false};
  const compressionRatio=recentRange/baselineRange;
  const drift=recent.at(-1).close-recent[0].open;
  const direction=drift>0?"HAUSSIER":drift<0?"BAISSIER":"NEUTRE";
  const driftAtr=Math.abs(drift)/atr;
  const alignedCloses=direction==="HAUSSIER"?recent.filter(c=>c.close>c.open).length:direction==="BAISSIER"?recent.filter(c=>c.close<c.open).length:0;
  const averageLocation=average(recent.map(c=>(c.close-c.low)/(c.high-c.low)));
  const directionalLocation=direction==="HAUSSIER"?averageLocation:direction==="BAISSIER"?1-averageLocation:0;
  const priorHigh=Math.max(...baseline.map(c=>c.high)),priorLow=Math.min(...baseline.map(c=>c.low));
  const breakout=recent.at(-1).close>priorHigh||recent.at(-1).close<priorLow;
  const score=Math.round((compressionRatio<=0.9?25:0)+clamp(alignedCloses/8*30,0,30)+clamp((directionalLocation-0.5)*60,0,20)+(driftAtr>=0.15&&driftAtr<=0.9?15:0)+
    (direction==="HAUSSIER"?clamp((recent.at(-1).close-priorLow)/(priorHigh-priorLow)*10,0,10):direction==="BAISSIER"?clamp((priorHigh-recent.at(-1).close)/(priorHigh-priorLow)*10,0,10):0));
  const ready=direction!=="NEUTRE"&&compressionRatio<=0.9&&alignedCloses>=5&&directionalLocation>=0.6&&driftAtr>=0.15&&driftAtr<=0.9&&!breakout&&score>=68;
  return {status:ready?"PRESSION_PRE_EXPANSION":breakout?"CASSURE_DEJA_ENGAGEE":"PAS_DE_PRESSION_CONVERGENTE",
    direction:ready?direction:"NEUTRE",candidateDirection:direction,score,compressionRatio:Number(compressionRatio.toFixed(2)),
    driftAtr:Number(driftAtr.toFixed(2)),alignedCloses,averageDirectionalClose:Number(directionalLocation.toFixed(2)),breakout,
    referenceRange:{high:round(priorHigh),low:round(priorLow)},
    interpretation:ready?"Compression et pression directionnelle convergentes avant cassure : expansion possible, direction à surveiller, pas de signal d'entrée."
      :breakout?"La cassure est déjà engagée : ce n'est plus une pré-expansion."
      :"Compression ou pression directionnelle insuffisante pour anticiper une expansion."};
}

function exhaustionRadar(m5,m15,h1) {
  const structure=m5?.structure||{};
  const bullishRsi=structure.bullishDivergence===true;
  const bearishRsi=structure.bearishDivergence===true;
  const bullishMacd=structure.bullishMacdDivergence===true;
  const bearishMacd=structure.bearishMacdDivergence===true;
  const bullishCount=Number(bullishRsi)+Number(bullishMacd);
  const bearishCount=Number(bearishRsi)+Number(bearishMacd);
  const macd=m5?.indicators?.macd||{};
  const macdSlowing=finite(macd.histogram)&&finite(macd.previousHistogram)&&
    Math.abs(macd.histogram)<Math.abs(macd.previousHistogram);
  const rsi=m5?.indicators?.rsi14;
  const trend=m5?.trend?.direction||"NEUTRE";
  const exhaustionProxy=macdSlowing&&(
    (trend==="HAUSSIER"&&finite(rsi)&&rsi>=60)||
    (trend==="BAISSIER"&&finite(rsi)&&rsi<=40)
  );
  let direction="NEUTRE",status="AUCUN_ESSOUFFLEMENT_CONVERGENT";
  if(bullishCount>bearishCount){direction="HAUSSIER";status="DIVERGENCE_HAUSSIERE_PRECOCE";}
  else if(bearishCount>bullishCount){direction="BAISSIER";status="DIVERGENCE_BAISSIERE_PRECOCE";}
  else if(bullishCount&&bearishCount){status="DIVERGENCES_CONTRADICTOIRES";}
  else if(exhaustionProxy){direction=trend==="HAUSSIER"?"BAISSIER":"HAUSSIER";status="ESSOUFFLEMENT_POTENTIEL";}
  const higher=[["M15",m15],["H1",h1]].map(([timeframe,frame])=>({
    timeframe,direction:frame?.trend?.direction||"INDISPONIBLE"
  }));
  const opposed=higher.filter(x=>x.direction===direction&&direction!=="NEUTRE").map(x=>x.timeframe);
  const confirmedStructure=direction==="HAUSSIER"
    ? m5?.structure?.choch==="CHOCH_HAUSSIER"||m5?.structure?.bos==="BOS_HAUSSIER"
    : direction==="BAISSIER"
      ? m5?.structure?.choch==="CHOCH_BAISSIER"||m5?.structure?.bos==="BOS_BAISSIER":false;
  return {
    status,direction,
    evidence:{bullishRsi,bearishRsi,bullishMacd,bearishMacd,macdSlowing,exhaustionProxy,
      rsi:finite(rsi)?rsi:null,trend},
    divergenceCount:Math.max(bullishCount,bearishCount),
    higherTimeframeSupport:opposed,
    higherTimeframeConflict:direction!=="NEUTRE"&&higher.some(x=>["HAUSSIER","BAISSIER"].includes(x.direction)&&x.direction!==direction),
    structureConfirmed:confirmedStructure,
    interpretation:status==="DIVERGENCE_HAUSSIERE_PRECOCE"||status==="DIVERGENCE_BAISSIERE_PRECOCE"
      ?"Divergence RSI/MACD détectée sur pivots confirmés : signal d'essoufflement précoce, pas un retournement confirmé."
      :status==="ESSOUFFLEMENT_POTENTIEL"
        ?"Le MACD ralentit alors que le RSI reste en zone de pression : surveiller une perte de momentum, sans anticiper une inversion."
        :status==="DIVERGENCES_CONTRADICTOIRES"
          ?"Les divergences RSI et MACD ne convergent pas : aucune direction privilégiée."
          :"Aucune divergence ou perte de momentum suffisamment convergente.",
    stage:confirmedStructure?"STRUCTURE_CONFIRMED":"PRECOCE_A_CONFIRMER"
  };
}

function projectedEnvelope(price,atr,multiplier) {
  if(!finite(price)||!finite(atr)||atr<=0) return null;
  const width=atr*multiplier;
  return {low:round(price-width),high:round(price+width),width:round(width),basis:"ATR_CLOTURE"};
}
function nearestDirectionalPool(pools,price,direction) {
  const wanted=direction==="HAUSSIER"?"BUY_SIDE_LIQUIDITY":"SELL_SIDE_LIQUIDITY";
  return (pools||[]).filter(p=>p.type===wanted&&finite(p.price)&&
    (direction==="HAUSSIER"?p.price>price:p.price<price))
    .sort((a,b)=>Math.abs(a.price-price)-Math.abs(b.price-price))[0]||null;
}
export function buildOracleFutureRadar({results=[],quote=null,marketOpen=null,dailyVision=null,liquidityMap=null,instrument="XAUUSD",now=Date.now()}={}) {
  const m1=frameOf(results,"M1"),m5=frameOf(results,"M5"),m15=frameOf(results,"M15"),h1=frameOf(results,"H1"),h4=frameOf(results,"H4");
  const price=finite(quote?.mid)?quote.mid:(finite(m5?.candles?.at(-1)?.close)?m5.candles.at(-1).close:null);
  const freshQuote=finite(quote?.quoteAgeSeconds)&&quote.quoteAgeSeconds>=0&&quote.quoteAgeSeconds<=60&&marketOpen===true;
  const measuredImpulse=marketOpen===true&&m1
    ? measureLiveQuoteImpulse(m1.candles,quote,m1.indicators?.atr14,now)
    : {available:false,direction:"NEUTRE",status:"DONNEES_INSUFFISANTES"};
  const spreadToAtr=finite(quote?.spread)&&finite(m1?.indicators?.atr14)&&m1.indicators.atr14>0
    ? quote.spread/m1.indicators.atr14 : null;
  const liveImpulse=measuredImpulse.available&&finite(spreadToAtr)&&spreadToAtr<=0.3
    ? {...measuredImpulse,spreadToAtr:Number(spreadToAtr.toFixed(3))}
    : {available:false,direction:"NEUTRE",status:"DONNEES_INSUFFISANTES",
      reason:measuredImpulse.available?"SPREAD_NON_EXPLOITABLE":"ANCRE_M1_OU_COTATION_INVALIDE"};
  const blockers=[];
  if(!m5) blockers.push("Historique M5 fiable indisponible");
  if(!m15) blockers.push("Historique M15 fiable indisponible");
  if(!finite(price)) blockers.push("Prix de référence indisponible");
  if(!freshQuote) blockers.push("Cotation live non confirmée : projections en observation");
  const vol=volatilityState(m5);
  const breakout=rangeBreak(m5);
  const falseBreakout=falseBreakoutRadar(m5);
  const momentum=earlyMomentum(m5);
  const preExpansion=preExpansionPressure(m5);
  const exhaustion=exhaustionRadar(m5,m15,h1);
  const hunter=liquidityMap?.reversalHunter||null;
  const sweepEvent=hunter?.event||null;
  const sweepTf=sweepEvent?.timeframe||null;
  const sweepAgeMs=finite(sweepEvent?.candleTime)?now-sweepEvent.candleTime:null;
  const sweepMaxAgeMs=(sweepTf==="M5"?90:sweepTf==="M15"?240:sweepTf==="H1"?720:sweepTf==="H4"?1440:0)*60000;
  const sweepFutureToleranceMs=(sweepTf==="M5"?5:sweepTf==="M15"?15:sweepTf==="H1"?60:sweepTf==="H4"?240:0)*60000;
  const sweepFresh=sweepAgeMs!==null&&sweepMaxAgeMs>0&&
    sweepAgeMs>=-sweepFutureToleranceMs&&sweepAgeMs<=sweepMaxAgeMs;
  const hunterHasReversal=!!hunter&&["HAUSSIER","BAISSIER"].includes(hunter.direction)&&
    hunter.stage!=="AUCUN_SWEEP_RECENT";
  const liquidityReversal={
    direction:hunterHasReversal&&sweepFresh?hunter.direction:"NEUTRE",
    stage:hunterHasReversal?(sweepFresh?hunter.stage:"SWEEP_TROP_ANCIEN"):"AUCUN_SWEEP_RECENT",
    score:hunterHasReversal&&sweepFresh&&finite(hunter.score)?hunter.score:null,
    timeframe:sweepTf,
    level:finite(sweepEvent?.level)?sweepEvent.level:null,
    ageMinutes:sweepAgeMs===null?null:Math.round(sweepAgeMs/60000),
    stale:hunterHasReversal&&!sweepFresh,
    reclaimConfirmed:sweepFresh&&sweepEvent?.reclaimConfirmed===true,
    followThroughConfirmed:sweepFresh&&sweepEvent?.followThroughConfirmed===true,
    structureConfirmations:sweepFresh&&Array.isArray(hunter?.structureConfirmations)?hunter.structureConfirmations:[],
    interpretation:!hunterHasReversal?"Aucun balayage récent suffisamment caractérisé.":
      !sweepFresh?"Balayage ignoré : événement trop ancien ou horodatage/unité de temps invalide.":
      hunter?.interpretation||"Balayage et réintégration détectés."
  };
  const hasLiquidityReversal=liquidityReversal.direction!=="NEUTRE"&&
    liquidityReversal.stage!=="AUCUN_SWEEP_RECENT";
  const bias=dailyVision?.status==="OBSERVATION_SEULEMENT"?"NEUTRE":dailyVision?.bias||"NEUTRE";
  const higherTimeframeContext=["M15","H1"].map(tf=>({
    timeframe:tf,direction:frameOf(results,tf)?.trend?.direction||"INDISPONIBLE"
  }));
  const momentumAligned=higherTimeframeContext.filter(x=>x.direction===momentum.direction&&momentum.direction!=="NEUTRE").map(x=>x.timeframe);
  const momentumOpposed=higherTimeframeContext.filter(x=>["HAUSSIER","BAISSIER"].includes(x.direction)&&x.direction!==momentum.direction&&momentum.direction!=="NEUTRE").map(x=>x.timeframe);
  const liveAligned=higherTimeframeContext.filter(x=>x.direction===liveImpulse.direction&&liveImpulse.direction!=="NEUTRE").map(x=>x.timeframe);
  const liveOpposed=higherTimeframeContext.filter(x=>["HAUSSIER","BAISSIER"].includes(x.direction)&&x.direction!==liveImpulse.direction&&liveImpulse.direction!=="NEUTRE").map(x=>x.timeframe);
  const liveImpulseRadar={
    ...liveImpulse,
    context:{
      alignedTimeframes:liveAligned,opposedTimeframes:liveOpposed,
      higherTimeframeConflict:liveImpulse.direction!=="NEUTRE"&&liveOpposed.length>0
    },
    interpretation:!liveImpulse.available
      ?"Pas d'impulsion intrabar exploitable : ancre M1, cotation ou spread insuffisant."
      :liveImpulse.status==="IMPULSION_LIVE"
        ? "Déplacement live "+liveImpulse.direction.toLowerCase()+" de "+liveImpulse.atrMultiple+" ATR depuis la dernière clôture M1 ; mouvement intrabar à confirmer, pas un signal d'entrée."
        : "Pression live "+liveImpulse.direction.toLowerCase()+" détectée depuis la dernière clôture M1 ; attendre son évolution et la confirmation M5."
  };
  momentum.context={
    alignedTimeframes:momentumAligned,
    opposedTimeframes:momentumOpposed,
    status:momentum.direction==="NEUTRE"?"SANS_DIRECTION_CANDIDATE":
      momentumOpposed.length?"CONFLIT_MULTI_HORIZON":
      momentumAligned.length===2?"ALIGNE_M15_H1":
      momentumAligned.length===1?"PARTIELLEMENT_ALIGNE":"NON_CONFIRME_PAR_HORIZONS_SUPERIEURS",
    interpretation:momentumOpposed.length
      ?"Momentum M5 opposé à au moins une unité supérieure : risque de contre-tendance, attendre une confirmation."
      :momentumAligned.length===2
        ?"Momentum M5 soutenu par M15 et H1."
        :momentumAligned.length===1
          ?"Une seule unité supérieure confirme le momentum M5."
          :"Aucune confirmation directionnelle supérieure disponible."
  };

  const trendFrames=[["M15",m15],["H1",h1],["H4",h4]];
  const aligned=trendFrames.filter(([,frame])=>frame?.trend?.direction===bias).map(([tf])=>tf);
  const opposed=trendFrames.filter(([,frame])=>frame?.trend?.direction && frame.trend.direction!==bias && frame.trend.direction!=="NEUTRE").map(([tf])=>tf);
  const horizons=[
    {id:"15M",label:"15 MIN",timeframe:"M5",multiplier:1.35},
    {id:"1H",label:"1 HEURE",timeframe:"M15",multiplier:1.55},
    {id:"4H",label:"4 HEURES",timeframe:"H1",multiplier:1.65},
    {id:"24H",label:"24 HEURES",timeframe:"H4",multiplier:1.9}
  ].map(item=>{
    const frame=frameOf(results,item.timeframe);
    const atr=frame?.indicators?.atr14;
    return {id:item.id,label:item.label,sourceTimeframe:item.timeframe,range:projectedEnvelope(price,atr,item.multiplier),atr:finite(atr)?round(atr):null};
  });
  const upper=breakout.upper,lower=breakout.lower;
  const directionalPool=price!==null&&["HAUSSIER","BAISSIER"].includes(bias)
    ? nearestDirectionalPool(liquidityMap?.pools,price,bias):null;
  const alternativePool=price!==null&&["HAUSSIER","BAISSIER"].includes(bias)
    ? nearestDirectionalPool(liquidityMap?.pools,price,bias==="HAUSSIER"?"BAISSIER":"HAUSSIER"):null;
  const compression=vol.state==="COMPRESSION";
  const expansion=vol.state==="EXPANSION";
  const scenarioStatus=blockers.length?"OBSERVATION_SEULEMENT":"SCENARIOS_CONDITIONNELS";
  let nextWatch=hasLiquidityReversal&&liquidityReversal.stage==="CHOCH_BOS_CONFIRME"
    ? "Balayage de liquidité suivi d'un CHOCH/BOS : retournement structurel confirmé, vérifier le retest et le contexte supérieur."
    : hasLiquidityReversal&&liquidityReversal.stage==="REINTEGRATION_AVEC_FOLLOW_THROUGH"
      ? "Balayage puis réintégration avec follow-through : rejet renforcé, attendre l'alignement M15/H1 avant toute décision."
      : hasLiquidityReversal
        ? "Balayage de liquidité réintégré sur "+(liquidityReversal.timeframe||"une unité")+" : rejet précoce à surveiller, pas encore un retournement confirmé."
        : falseBreakout.status==="PIEGE_AVEC_FOLLOW_THROUGH"
          ? "Fausse cassure avec follow-through détectée : privilégier l'hypothèse de rejet, puis vérifier M15/H1."
          : falseBreakout.status==="FAUSSE_CASSURE_A_CONFIRMER"
            ? "Fausse cassure ou sweep réintégré : piège potentiel, attendre confirmation M15/H1 et éviter de poursuivre la cassure."
            : breakout.state==="CASSURE_EN_CLOTURE"
              ? "Cassure M5 clôturée détectée : attendre un retest ou une confirmation M15, sans poursuivre le prix."
              : momentum.status==="ACCELERATION_PRECOCE"&&momentum.context.status==="CONFLIT_MULTI_HORIZON"
                ? "Accélération M5 contre une unité supérieure : traiter comme contre-tendance et attendre une confirmation M15/H1."
                : momentum.status==="ACCELERATION_PRECOCE"
                  ? "Accélération "+momentum.direction.toLowerCase()+" détectée avant cassure confirmée : surveiller le range M5 et attendre une clôture de validation."
                  : momentum.status==="IMPULSION_CLOTUREE"&&momentum.context.status==="CONFLIT_MULTI_HORIZON"
                    ? "Impulsion M5 contre une unité supérieure : risque de contre-tendance, attendre une confirmation avant toute décision."
                    : momentum.status==="IMPULSION_CLOTUREE"
                      ? "Impulsion "+momentum.direction.toLowerCase()+" validée en clôture : surveiller le retest, éviter de poursuivre le mouvement."
                      : compression
                        ? "Volatilité contractée : surveiller une sortie de range M5 puis sa tenue en clôture."
                        : expansion
                          ? "Expansion de volatilité : éviter de poursuivre une bougie étendue ; attendre stabilisation et retest."
                          : "Attendre une clôture M5 hors du range récent, puis vérifier l'alignement M15/H1.";
  if (!hasLiquidityReversal && !["PIEGE_AVEC_FOLLOW_THROUGH","FAUSSE_CASSURE_A_CONFIRMER"].includes(falseBreakout.status) && preExpansion.status==="PRESSION_PRE_EXPANSION") {
    nextWatch="Pré-expansion "+preExpansion.direction.toLowerCase()+" détectée dans une compression M5 : surveiller la sortie du range "+preExpansion.referenceRange.low+"–"+preExpansion.referenceRange.high+" ; aucune entrée avant déclenchement.";
  }
  if (!hasLiquidityReversal && !["PIEGE_AVEC_FOLLOW_THROUGH","FAUSSE_CASSURE_A_CONFIRMER"].includes(falseBreakout.status) && liveImpulseRadar.available) {
    if (liveImpulseRadar.status === "IMPULSION_LIVE") {
      nextWatch = liveImpulseRadar.context.higherTimeframeConflict
        ? "Impulsion live "+liveImpulseRadar.direction.toLowerCase()+" supérieure à 1 ATR depuis M1, mais en conflit avec M15/H1 : alerte précoce, attendre la clôture M5."
        : "Impulsion live "+liveImpulseRadar.direction.toLowerCase()+" supérieure à 1 ATR depuis M1 : surveiller immédiatement, confirmation M5 encore nécessaire.";
    } else if (liveImpulseRadar.status === "PRESSION_LIVE") {
      nextWatch = "Pression live "+liveImpulseRadar.direction.toLowerCase()+" détectée depuis M1 : surveiller une accélération, sans anticiper la confirmation.";
    }
  }
  return {
    version:"oracle-future-radar-v1",instrument,generatedAt:new Date(now).toISOString(),
    status:scenarioStatus,referencePrice:finite(price)?round(price):null,
    dailyBias:bias,alignment:{timeframes:aligned,opposedTimeframes:opposed},
    momentumRadar:momentum,
    preExpansionRadar:preExpansion,
    liveImpulseRadar,
    exhaustionRadar:exhaustion,
    liquidityReversalRadar:liquidityReversal,
    volatility:{...vol,note:compression?"Compression détectée, une expansion reste possible mais non garantie.":expansion?"Expansion mesurée sur les dernières bougies clôturées.":"Pas de régime extrême détecté."},
    breakout,falseBreakoutRadar:falseBreakout,projectedRanges:horizons,
    liquidityTargets:{withBias:directionalPool?{price:directionalPool.price,type:directionalPool.type,timeframes:directionalPool.sourceTimeframes||[],distance:round(directionalPool.price-price)}:null,againstBias:alternativePool?{price:alternativePool.price,type:alternativePool.type,timeframes:alternativePool.sourceTimeframes||[],distance:round(alternativePool.price-price)}:null},
    path:{primary:bias,condition:bias==="HAUSSIER"?"Maintien au-dessus du dernier support M5 puis clôture M15 confirmant la structure.":bias==="BAISSIER"?"Maintien sous la dernière résistance M5 puis clôture M15 confirmant la structure.":"Attendre une cassure M5 suivie d'une confirmation M15.",invalidation:bias==="HAUSSIER"?(lower!==null?"Clôture M5 sous "+lower:"Perte du support M5"):bias==="BAISSIER"?(upper!==null?"Clôture M5 au-dessus de "+upper:"Reprise de la résistance M5"):"Réintégration du range après une fausse cassure.",alternative:bias==="HAUSSIER"?"Un rejet des résistances et une perte du support M5 imposent de réévaluer le biais.":bias==="BAISSIER"?"Un balayage des creux suivi d'une reprise M5 impose de réévaluer le biais.":"Conserver les deux directions ouvertes tant que le range tient."},
    nextWatch,blockers,
    methodology:"Enveloppes indicatives dérivées de l'ATR des unités correspondantes et des bougies clôturées. Elles ne sont ni des objectifs garantis ni des probabilités. Le radar intrabar compare la cotation fraîche à la dernière clôture M1 et filtre le spread ; il reste une alerte d'observation jusqu'à confirmation M5. Le radar pré-expansion cherche une compression M5 accompagnée d'une pression directionnelle avant cassure ; c'est une surveillance conditionnelle, pas une prédiction certaine ni une entrée. Les niveaux de liquidité sont des pivots historiques détectés, pas des ordres en attente.",
    execution:"SIGNALS ONLY · NO REAL ORDERS",liveTrading:false
  };
}
