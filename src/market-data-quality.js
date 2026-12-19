/**
 * Shared fail-closed market-data integrity checks.
 * Candle timestamps represent UTC candle-open times.
 */
const TIMEFRAME_MS = Object.freeze({
  M1:60_000, M5:300_000, M15:900_000, M30:1_800_000,
  H1:3_600_000, H4:14_400_000, D1:86_400_000
});
const finite = value => typeof value === "number" && Number.isFinite(value);

export function inspectSourceCandleSequence(bars) {
  const rows=Array.isArray(bars)?bars:[];
  const valid=bar=>bar && finite(bar.time)&&finite(bar.open)&&finite(bar.high)&&finite(bar.low)&&finite(bar.close)&&
    bar.open>0&&bar.high>0&&bar.low>0&&bar.close>0&&
    bar.high>=Math.max(bar.open,bar.close)&&bar.low<=Math.min(bar.open,bar.close)&&bar.high>=bar.low;
  const seen=new Set();
  let invalidCount=0,duplicateCount=0,outOfOrderCount=0,previousTime=null,direction=0;
  for(const bar of rows) {
    if(!valid(bar)){invalidCount++;continue;}
    if(seen.has(bar.time)) duplicateCount++;
    seen.add(bar.time);
    if(previousTime!==null) {
      const delta=bar.time-previousTime;
      if(delta!==0) {
        const observedDirection=delta>0?1:-1;
        if(direction===0) direction=observedDirection;
        else if(observedDirection!==direction) outOfOrderCount++;
      }
    }
    previousTime=bar.time;
  }
  return {
    invalidCount,duplicateCount,outOfOrderCount,sourceRows:rows.length,
    sourceOrder:direction===1?"ASCENDING":direction===-1?"DESCENDING":"UNDETERMINED"
  };
}

function validOhlc(bar) {
  return Boolean(bar && finite(bar.time) && finite(bar.open) && finite(bar.high) &&
    finite(bar.low) && finite(bar.close) && bar.open > 0 && bar.high > 0 &&
    bar.low > 0 && bar.close > 0 && bar.high >= Math.max(bar.open, bar.close) &&
    bar.low <= Math.min(bar.open, bar.close) && bar.high >= bar.low);
}

export function inspectMarketDataQuality(bars, timeframe, now=Date.now(), options={}) {
  const intervalMs=TIMEFRAME_MS[timeframe];
  const minCandles=Number.isInteger(options.minCandles)?options.minCandles:30;
  const graceMs=Number.isFinite(options.graceMs)?options.graceMs:60_000;
  const lookbackMs=Number.isFinite(options.lookbackMs)?options.lookbackMs:Math.max(2*60*60_000,intervalMs||0);
  const gapToleranceMs=Number.isFinite(options.gapToleranceMs)?options.gapToleranceMs:30_000;
  const rows=Array.isArray(bars)?bars:[];
  const issues=[];
  const gaps=[];
  const sourceIntegrity=bars?.sourceIntegrity||{};
  let invalidCount=Number(sourceIntegrity.invalidCount)||0;
  let duplicateCount=Number(sourceIntegrity.duplicateCount)||0;
  let outOfOrderCount=Number(sourceIntegrity.outOfOrderCount)||0;
  let misalignedCount=0;
  if (!intervalMs) issues.push("Unité de temps non prise en charge.");
  if (rows.length<minCandles) issues.push("Historique insuffisant : "+rows.length+" bougies, "+minCandles+" requises.");

  let previous=null;
  for (const bar of rows) {
    if (!validOhlc(bar)) { invalidCount++; continue; }
    if (previous) {
      if (bar.time===previous.time) duplicateCount++;
      else if (bar.time<previous.time) outOfOrderCount++;
    }
    if (intervalMs && Math.abs(bar.time%intervalMs)>1000 &&
        Math.abs(bar.time%intervalMs-intervalMs)>1000) misalignedCount++;
    previous=bar;
  }
  if (invalidCount) issues.push("Une ou plusieurs bougies OHLC sont invalides.");
  if (duplicateCount) issues.push("Horodatages de bougies dupliqués.");
  if (outOfOrderCount) issues.push("Chronologie des bougies non strictement croissante.");
  if (misalignedCount) issues.push("Horodatages de bougies non alignés sur leur unité de temps.");

  const last=rows.length?rows[rows.length-1]:null;
  const lastValid=validOhlc(last);
  const lastCandleOpen=last?.isOpen===true;
  if (lastCandleOpen) issues.push("La dernière bougie est explicitement marquée comme non clôturée.");
  const ageMs=intervalMs&&lastValid?now-(last.time+intervalMs):null;
  // A feed that has missed a complete interval must not remain "fresh" merely
  // because the old two-interval allowance has not yet elapsed.
  const maxAgeMs=intervalMs?intervalMs+graceMs:null;
  const fresh=ageMs!==null&&ageMs>=0&&ageMs<=maxAgeMs&&!lastCandleOpen;
  // Closed-session historical context may be stale by design. Only freshness
  // is relaxed; malformed/future candles, gaps and ordering errors still fail.
  const staleAllowed=!fresh&&options.allowStale===true&&ageMs!==null&&ageMs>=0&&!lastCandleOpen;
  if (!fresh && !staleAllowed && !lastCandleOpen) issues.push("Dernière bougie clôturée trop ancienne ou horodatée dans le futur.");

  if (intervalMs && lastValid) {
    const recent=rows.filter(bar=>validOhlc(bar)&&bar.time>=last.time-lookbackMs);
    for(let i=1;i<recent.length;i++) {
      const delta=recent[i].time-recent[i-1].time;
      if(delta>intervalMs+gapToleranceMs) {
        gaps.push({
          from:new Date(recent[i-1].time).toISOString(),
          to:new Date(recent[i].time).toISOString(),
          gapMs:delta,
          missingIntervals:Math.max(1,Math.floor(delta/intervalMs)-1)
        });
      }
    }
  }
  if(gaps.length) issues.push("Interruption détectée dans l'historique récent.");

  return {
    ok:issues.length===0,
    fresh,staleAllowed,ageMs,maxAgeMs,lastCandleOpen,
    checkedCandles:rows.length,
    invalidCount,duplicateCount,outOfOrderCount,misalignedCount,
    gapCount:gaps.length,gaps,
    issues,
    status:issues.length===0?(staleAllowed?"CONTEXTE_HISTORIQUE_MARCHE_FERME":"QUALITE_VALIDEE"):"QUALITE_INSUFFISANTE"
  };
}
