/**
 * Outcome memory for M5 compression-to-expansion transitions.
 * Descriptive market follow-through only; never trade PnL or signal execution.
 */
const INTERVAL_MS = 5 * 60_000;
const HORIZONS = [15, 60];
const finite = value => typeof value === "number" && Number.isFinite(value);

function validCandle(candle) {
  return [candle?.time,candle?.open,candle?.high,candle?.low,candle?.close].every(finite) &&
    candle.high >= Math.max(candle.open,candle.close) &&
    candle.low <= Math.min(candle.open,candle.close) && candle.high >= candle.low;
}

export function evaluateRegimeTransitionOutcome(event, candles, horizonMinutes) {
  if (!event || !Array.isArray(candles) || ![15,60].includes(horizonMinutes)) return null;
  const targetTime = Number(event.anchorCloseTime) + horizonMinutes * 60_000;
  const valid = candles.filter(validCandle).sort((a,b)=>a.time-b.time);
  const observed = valid.find(candle => candle.time + INTERVAL_MS >= targetTime &&
    candle.time + INTERVAL_MS > Number(event.anchorCloseTime));
  if (!observed || observed.time + INTERVAL_MS > targetTime + INTERVAL_MS) return null;
  const delta = observed.close - Number(event.anchorPrice);
  const threshold = Math.max(Number(event.neutralThreshold) || 0.15, 0.00000001);
  const actualDirection = delta > threshold ? "HAUSSIER" : delta < -threshold ? "BAISSIER" : "NEUTRE";
  const direction = event.direction;
  const favorable = direction === "HAUSSIER"
    ? Math.max(0,...valid.filter(c=>c.time>event.anchorTime&&c.time+INTERVAL_MS<=observed.time+INTERVAL_MS).map(c=>c.high-Number(event.anchorPrice)))
    : Math.max(0,...valid.filter(c=>c.time>event.anchorTime&&c.time+INTERVAL_MS<=observed.time+INTERVAL_MS).map(c=>Number(event.anchorPrice)-c.low));
  const adverse = direction === "HAUSSIER"
    ? Math.max(0,...valid.filter(c=>c.time>event.anchorTime&&c.time+INTERVAL_MS<=observed.time+INTERVAL_MS).map(c=>Number(event.anchorPrice)-c.low))
    : Math.max(0,...valid.filter(c=>c.time>event.anchorTime&&c.time+INTERVAL_MS<=observed.time+INTERVAL_MS).map(c=>c.high-Number(event.anchorPrice)));
  return {
    horizonMinutes, targetTime, observedTime:observed.time+INTERVAL_MS,
    observedPrice:observed.close, delta:Number(delta.toFixed(6)), actualDirection,
    classification:actualDirection===direction?"SUIVI":actualDirection==="NEUTRE"?"NEUTRE":"ECHEC",
    followThrough:actualDirection===direction,
    favorableExcursion:Number(favorable.toFixed(6)),
    adverseExcursion:Number(adverse.toFixed(6)),
    favorableAtr:event.atr>0?Number((favorable/event.atr).toFixed(3)):null,
    adverseAtr:event.atr>0?Number((adverse/event.atr).toFixed(3)):null
  };
}

export function summarizeRegimeTransitionEvents(events, instrument="XAUUSD") {
  const rows=Array.isArray(events)?events:[];
  const outcomes=Object.fromEntries(HORIZONS.map(horizon=>{
    const values=rows.map(event=>event.outcomes?.[String(horizon)]).filter(Boolean);
    const followThrough=values.filter(value=>value.classification==="SUIVI").length;
    const failed=values.filter(value=>value.classification==="ECHEC").length;
    const neutral=values.filter(value=>value.classification==="NEUTRE").length;
    const evaluated=values.length;
    return [String(horizon),{
      horizonMinutes:horizon,evaluated,followThrough,failed,neutral,
      followThroughRate:evaluated?Number((followThrough/evaluated*100).toFixed(1)):null,
      averageFavorableExcursion: evaluated?Number((values.reduce((sum,value)=>sum+value.favorableExcursion,0)/evaluated).toFixed(5)):null,
      averageAdverseExcursion: evaluated?Number((values.reduce((sum,value)=>sum+value.adverseExcursion,0)/evaluated).toFixed(5)):null,
      averageFavorableAtr:values.some(value=>finite(value.favorableAtr))?Number((values.reduce((sum,value)=>sum+(value.favorableAtr||0),0)/values.filter(value=>finite(value.favorableAtr)).length).toFixed(3)):null,
      averageAdverseAtr:values.some(value=>finite(value.adverseAtr))?Number((values.reduce((sum,value)=>sum+(value.adverseAtr||0),0)/values.filter(value=>finite(value.adverseAtr)).length).toFixed(3)):null
    }];
  }));
  return {
    ok:true,available:true,instrument,
    detectedEvents:rows.length,
    evaluatedEvents:Object.fromEntries(HORIZONS.map(h=>[String(h),outcomes[String(h)].evaluated])),
    outcomes,
    reliability:Object.fromEntries(HORIZONS.map(h=>[String(h),outcomes[String(h)].evaluated>=100?"BASE_STATISTIQUE_100_PLUS":outcomes[String(h)].evaluated>=30?"TENDANCE_PROVISOIRE_30_PLUS":"ECHANTILLON_INSUFFISANT"])),
    methodology:"Une transition est enregistrée uniquement après compression M5 et clôture d'expansion directionnelle. Le suivi compare la clôture observée à +15 min et +60 min à la clôture d'ancrage, avec une zone neutre dynamique liée à l'ATR. Les excursions favorables et adverses sont mesurées sur les bougies M5 clôturées. Mesure descriptive, sans PnL ni probabilité de gain.",
    note:"Moins de 30 résultats par horizon : échantillon insuffisant. 30–99 : tendance provisoire. 100+ : base plus exploitable, jamais une garantie."
  };
}

export async function updateRegimeTransitionMemory(env, results, instrument, transition) {
  if (!env?.TP_STATE?.list || !env?.TP_STATE?.get || !env?.TP_STATE?.put) {
    return {ok:false,available:false,instrument,reason:"KV_UNAVAILABLE"};
  }
  const frame=(results||[]).find(row=>row.timeframe==="M5"&&row.ok===true&&row.analysis?.dataQuality?.ok===true);
  const candles=frame?.analysis?.candles;
  if (!Array.isArray(candles)||!candles.length) return {ok:false,available:false,instrument,reason:"M5_QUALITY_DATA_UNAVAILABLE"};
  const last=candles[candles.length-1];
  if (!validCandle(last)||!finite(last.time)) return {ok:false,available:false,instrument,reason:"LAST_CLOSED_M5_INVALID"};
  const state=String(transition?.state||"");
  const direction=transition?.direction;
  if (state.startsWith("EXPANSION_")&&["HAUSSIER","BAISSIER"].includes(direction)) {
    const key="regime_transition_event:"+instrument+":"+String(last.time);
    let exists=null;
    try { exists=await env.TP_STATE.get(key); } catch {}
    if (!exists) {
      const atr=Number(frame.analysis?.indicators?.atr14);
      const event={
        instrument,anchorTime:last.time,anchorCloseTime:last.time+INTERVAL_MS,
        anchorPrice:last.close,direction,state,
        atr:finite(atr)&&atr>0?atr:null,
        neutralThreshold:Math.max(finite(atr)&&atr>0?atr*0.15:0.15,0.00000001),
        compressionRatio:transition.compressionRatio??null,
        expansionRatio:transition.expansionRatio??null,
        outcomes:{},recordedAt:new Date().toISOString()
      };
      try { await env.TP_STATE.put(key,JSON.stringify(event),{expirationTtl:90*86400}); } catch {}
    }
  }
  let listed;
  try { listed=await env.TP_STATE.list({prefix:"regime_transition_event:"+instrument+":",limit:500}); }
  catch { return {ok:false,available:false,instrument,reason:"KV_LIST_FAILED"}; }
  const events=[];
  for (const item of listed.keys||[]) {
    try {
      const raw=await env.TP_STATE.get(item.name);
      if (!raw) continue;
      const event=JSON.parse(raw);
      let changed=false;
      for (const horizon of HORIZONS) {
        const id=String(horizon);
        if (!event.outcomes?.[id]) {
          const outcome=evaluateRegimeTransitionOutcome(event,candles,horizon);
          if (outcome) { event.outcomes={...(event.outcomes||{}),[id]:outcome}; changed=true; }
        }
      }
      if (changed) await env.TP_STATE.put(item.name,JSON.stringify(event),{expirationTtl:90*86400});
      events.push(event);
    } catch {}
  }
  return summarizeRegimeTransitionEvents(events,instrument);
}

export async function readRegimeTransitionPerformance(env, instrument="XAUUSD") {
  if (!env?.TP_STATE?.list||!env?.TP_STATE?.get) {
    return {ok:false,available:false,instrument,reason:"KV_UNAVAILABLE"};
  }
  try {
    const listed=await env.TP_STATE.list({prefix:"regime_transition_event:"+instrument+":",limit:500});
    const events=[];
    for (const item of listed.keys||[]) {
      const raw=await env.TP_STATE.get(item.name);
      if (raw) { try { events.push(JSON.parse(raw)); } catch {} }
    }
    return summarizeRegimeTransitionEvents(events,instrument);
  } catch {
    return {ok:false,available:false,instrument,reason:"KV_READ_FAILED"};
  }
}
