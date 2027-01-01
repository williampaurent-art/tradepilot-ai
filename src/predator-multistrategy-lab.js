const finite = Number.isFinite;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round = (x, n=4) => Number(x.toFixed(n));
const mean = xs => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;

function validBars(bars) {
  if (!Array.isArray(bars) || bars.length < 60) return "INSUFFICIENT_HISTORY";
  for (let i=0;i<bars.length;i++) {
    const b=bars[i];
    if (!b || ![b.time,b.open,b.high,b.low,b.close].every(finite) ||
      !Number.isInteger(b.time) || b.high < Math.max(b.open,b.close,b.low) ||
      b.low > Math.min(b.open,b.close,b.high)) return "INVALID_OHLC";
    if (i && b.time <= bars[i-1].time) return "UNSORTED_OR_DUPLICATE_TIME";
    if (b.spread !== undefined && (!finite(b.spread) || b.spread < 0)) return "INVALID_SPREAD";
    const askKeys=["askOpen","askHigh","askLow","askClose"];
    const askCount=askKeys.filter(k=>b[k]!==undefined).length;
    if (askCount!==0 && askCount!==4) return "INCOMPLETE_ASK_OHLC";
    if (askCount===4 && (!askKeys.every(k=>finite(b[k])) ||
      b.askHigh < Math.max(b.askOpen,b.askClose,b.askLow) ||
      b.askLow > Math.min(b.askOpen,b.askClose,b.askHigh) ||
      b.askOpen < b.open || b.askClose < b.close ||
      b.askHigh < b.high || b.askLow < b.low)) return "INVALID_ASK_OHLC";
  }
  return null;
}
function ema(values, period) {
  const alpha=2/(period+1); let value=null;
  return values.map((x,i) => {
    if (!finite(x)) return null;
    if (value===null) {
      if (i+1<period) return null;
      value=mean(values.slice(i+1-period,i+1));
    } else value=alpha*x+(1-alpha)*value;
    return value;
  });
}
function atr(bars, period=14) {
  const tr=bars.map((b,i)=>i===0?b.high-b.low:Math.max(b.high-b.low,Math.abs(b.high-bars[i-1].close),Math.abs(b.low-bars[i-1].close)));
  return ema(tr,period);
}
function rsi(bars, period=14) {
  let avgG=null,avgL=null;
  return bars.map((b,i)=>{
    if (!i) return null;
    const d=b.close-bars[i-1].close,g=Math.max(0,d),l=Math.max(0,-d);
    if (i===period) { const ds=bars.slice(1,period+1).map((x,j)=>x.close-bars[j].close); avgG=mean(ds.map(x=>Math.max(0,x))); avgL=mean(ds.map(x=>Math.max(0,-x))); }
    else if (i>period) { avgG=(avgG*(period-1)+g)/period; avgL=(avgL*(period-1)+l)/period; }
    if (i<period) return null;
    return avgL===0?(avgG===0?50:100):100-100/(1+avgG/avgL);
  });
}
function buildFeatureSeries(bars) {
  const closes=bars.map(b=>b.close);
  const atrValues=atr(bars,14), e9=ema(closes,9), e21=ema(closes,21), e50=ema(closes,50), rsiValues=rsi(bars,14);
  const priorHigh=new Array(bars.length).fill(null), priorLow=new Array(bars.length).fill(null);
  for(let i=20;i<bars.length;i++){
    let hi=-Infinity,lo=Infinity;
    for(let j=i-20;j<i;j++){hi=Math.max(hi,bars[j].high);lo=Math.min(lo,bars[j].low);}
    priorHigh[i]=hi;priorLow[i]=lo;
  }
  return {atrValues,e9,e21,e50,rsiValues,priorHigh,priorLow};
}
function featuresAt(bars,i,series) {
  const b=bars[i],a=series.atrValues[i],e9=series.e9[i],e21=series.e21[i],e50=series.e50[i],rs=series.rsiValues[i];
  const hi=series.priorHigh[i],lo=series.priorLow[i];
  if (![a,e9,e21,e50,rs,hi,lo].every(finite)||a<=0) return null;
  const closeLoc=(b.close-b.low)/Math.max(1e-12,b.high-b.low);
  return {atr:a,e9,e21,e50,rsi:rs,priorHigh:hi,priorLow:lo,range:hi-lo,
    closeLoc,body:Math.abs(b.close-b.open),bar:b};
}
function candidate(strategy,direction,score,reasons,f,config) {
  const stop=f.atr*config.stopAtr, target=stop*config.rewardRisk;
  return {strategy,direction,score:Math.round(clamp(score,0,100)),entryReference:f.bar.close,
    stopDistance:round(stop),targetDistance:round(target),reasons};
}
function evaluateAt(bars,i,config,series) {
  const f=featuresAt(bars,i,series);
  if (!f) return {candidates:[],diagnostics:["INDICATOR_WARMUP"]};
  const b=f.bar, out=[], diag=[];
  const trendUp=f.e9>f.e21&&f.e21>f.e50&&b.close>f.e21;
  const trendDown=f.e9<f.e21&&f.e21<f.e50&&b.close<f.e21;
  // Trend pullback: established EMA stack, pullback near fast EMA, close resumes trend.
  if (trendUp&&b.low<=f.e9+0.2*f.atr&&b.close>f.e9&&b.close>b.open)
    out.push(candidate("TREND_PULLBACK","BUY",66+Math.min(20,(f.e9-f.e21)/f.atr*20)+Math.max(0,(f.closeLoc-.5)*20),["EMA9>EMA21>EMA50","pullback EMA9 puis clôture haussière"],f,config));
  if (trendDown&&b.high>=f.e9-0.2*f.atr&&b.close<f.e9&&b.close<b.open)
    out.push(candidate("TREND_PULLBACK","SELL",66+Math.min(20,(f.e21-f.e9)/f.atr*20)+Math.max(0,(.5-f.closeLoc)*20),["EMA9<EMA21<EMA50","pullback EMA9 puis clôture baissière"],f,config));
  // Liquidity sweep: breach prior range edge then reclaim inside it.
  if (b.low<f.priorLow&&b.close>f.priorLow&&f.closeLoc>.6&&f.rsi<48)
    out.push(candidate("LIQUIDITY_SWEEP","BUY",72+Math.min(15,(f.priorLow-b.low)/f.atr*10),["balayage du plus bas des 20 bougies","réintégration clôturée","RSI non suracheté"],f,config));
  if (b.high>f.priorHigh&&b.close<f.priorHigh&&f.closeLoc<.4&&f.rsi>52)
    out.push(candidate("LIQUIDITY_SWEEP","SELL",72+Math.min(15,(b.high-f.priorHigh)/f.atr*10),["balayage du plus haut des 20 bougies","réintégration clôturée","RSI non survendu"],f,config));
  // Breakout: close outside previous 20-bar range with range expansion.
  const expansion=(b.high-b.low)/f.atr;
  if (b.close>f.priorHigh&&b.close>b.open&&expansion>=.8)
    out.push(candidate("BREAKOUT","BUY",68+Math.min(18,(expansion-0.8)*12),["clôture au-dessus du range 20","range de cassure >= 0.8 ATR"],f,config));
  if (b.close<f.priorLow&&b.close<b.open&&expansion>=.8)
    out.push(candidate("BREAKOUT","SELL",68+Math.min(18,(expansion-0.8)*12),["clôture sous le range 20","range de cassure >= 0.8 ATR"],f,config));
  // Range reversion only when EMA spread is compressed and RSI is extreme.
  const emaCompression=Math.abs(f.e9-f.e50)/f.atr;
  if (emaCompression<.55&&f.rsi<30&&b.closeLoc>.55)
    out.push(candidate("RANGE_REVERSION","BUY",64+Math.min(20,(30-f.rsi)*1.2),["EMA compression","RSI<30","réintégration dans la moitié haute"],f,config));
  if (emaCompression<.55&&f.rsi>70&&b.closeLoc<.45)
    out.push(candidate("RANGE_REVERSION","SELL",64+Math.min(20,(f.rsi-70)*1.2),["EMA compression","RSI>70","réintégration dans la moitié basse"],f,config));
  if (!out.length) diag.push("NO_SETUP_MATCH");
  return {candidates:out.sort((a,b)=>b.score-a.score),diagnostics:diag,features:{atr:round(f.atr),rsi:round(f.rsi,2),ema9:round(f.e9),ema21:round(f.e21),ema50:round(f.e50),priorHigh:round(f.priorHigh),priorLow:round(f.priorLow)}};
}
const DEFAULTS=Object.freeze({stopAtr:1,rewardRisk:1.5,maxHoldBars:60,minScore:65,spreadFallback:0.2,slippagePerSide:0.05,commissionPerSide:0});
/**
 * Research-only independent strategy laboratory. Signals are evaluated on a
 * completed candle and simulated no earlier than the next candle open.
 * Input OHLC must be a single consistent price basis (preferably Bid).
 */
/**
 * Convert Dukascopy rows {ts,o,h,l,c,ao,ah,al,ac,v} into the lab's
 * explicit Bid/Ask OHLC schema. Timestamps remain UTC Unix seconds.
 */
export function normalizeDukascopyRows(rows=[]) {
  if (!Array.isArray(rows)) return {ok:false,status:"INVALID_ROWS",bars:[]};
  const bars=rows.map(r=>({
    time:Number(r.ts),open:Number(r.o),high:Number(r.h),low:Number(r.l),close:Number(r.c),
    askOpen:Number(r.ao),askHigh:Number(r.ah),askLow:Number(r.al),askClose:Number(r.ac),
    volume:Number(r.v)
  }));
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(![b.time,b.open,b.high,b.low,b.close,b.askOpen,b.askHigh,b.askLow,b.askClose].every(finite)||
      !Number.isInteger(b.time)||b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close,b.high)||
      b.askHigh<Math.max(b.askOpen,b.askClose,b.askLow)||b.askLow>Math.min(b.askOpen,b.askClose,b.askHigh)||
      b.askOpen<b.open||b.askClose<b.close||b.askHigh<b.high||b.askLow<b.low)
      return {ok:false,status:"INVALID_BID_ASK_OHLC",bars:[]};
    if(i&&b.time<=bars[i-1].time)return {ok:false,status:"UNSORTED_OR_DUPLICATE_TIME",bars:[]};
  }
  return {ok:true,status:"NORMALIZED_BID_ASK_OHLC",bars};
}
export function evaluatePredatorMultiStrategy(bars=[],options={}) {
  const config={...DEFAULTS,...options};
  const invalid=validBars(bars);
  if (invalid) return {ok:false,status:invalid,liveTrading:false,candidates:[],diagnostics:[invalid]};
  for(let i=1;i<bars.length;i++)if(bars[i].time-bars[i-1].time!==60)
    return {ok:false,status:"NON_CONTIGUOUS_INPUT",liveTrading:false,candidates:[],diagnostics:["NON_CONTIGUOUS_INPUT"]};
  const series=buildFeatureSeries(bars);
  const evaluated=evaluateAt(bars,bars.length-1,config,series);
  return {ok:true,status:evaluated.candidates.length?"CANDIDATES":"WAIT",instrument:options.instrument||"XAUUSD",
    evaluatedAt:bars.at(-1).time,closedCandleOnly:true,execution:"NEXT_BAR_OPEN_SIMULATION_ONLY",
    liveTrading:false,candidates:evaluated.candidates.filter(x=>x.score>=config.minScore),
    rejectedCandidates:evaluated.candidates.filter(x=>x.score<config.minScore),
    diagnostics:evaluated.diagnostics,features:evaluated.features||null,
    disclaimer:"Scores are heuristic evidence indices, not calibrated win probabilities or trade instructions."};
}
export function simulatePredatorTradeForResearch(bars,signalIndex,signal,options={}) {
  const config={...DEFAULTS,...options};
  const entryBar=bars[signalIndex+1];
  if (!entryBar) return null;
  const hasAsk=finite(entryBar.askOpen)&&finite(entryBar.askHigh)&&finite(entryBar.askLow)&&finite(entryBar.askClose);
  const spread=hasAsk?entryBar.askOpen-entryBar.open:(finite(entryBar.spread)?entryBar.spread:config.spreadFallback);
  const side=signal.direction==="BUY"?1:-1;
  const entry=(side===1?(hasAsk?entryBar.askOpen:entryBar.open+spread):entryBar.open)+side*config.slippagePerSide;
  const stop=entry-side*signal.stopDistance,target=entry+side*signal.targetDistance;
  // maxHoldBars counts executable M1 bars starting with the entry candle.
  const maxHoldEnd=signalIndex+Math.max(1,Math.floor(config.maxHoldBars));
  const end=Math.min(bars.length-1,maxHoldEnd);
  let exit=null,outcome="OPEN",exitIndex=null;
  for(let j=signalIndex+1;j<=end;j++){
    const bar=bars[j];
    const askComplete=finite(bar.askOpen)&&finite(bar.askHigh)&&finite(bar.askLow)&&finite(bar.askClose);
    const s=askComplete?bar.askOpen-bar.open:(finite(bar.spread)?bar.spread:config.spreadFallback);
    // Long exits execute on Bid; short exits execute on Ask.
    const exitHigh=side===1?bar.high:(askComplete?bar.askHigh:bar.high+s);
    const exitLow=side===1?bar.low:(askComplete?bar.askLow:bar.low+s);
    const executableOpen=side===1?bar.open:(askComplete?bar.askOpen:bar.open+s);
    const hitStop=side===1?exitLow<=stop:exitHigh>=stop;
    const hitTarget=side===1?exitHigh>=target:exitLow<=target;
    // A stop gapped through at the bar open must fill at the worse executable
    // open, not at the unavailable stop price. Target gaps remain conservatively
    // filled at the limit price (no assumed price improvement).
    const stopGap=side===1?executableOpen<stop:executableOpen>stop;
    // Conservative ordering when OHLC cannot reveal which level came first.
    if(hitStop){
      const stopFill=stopGap?executableOpen:stop;
      exit=stopFill-side*config.slippagePerSide;outcome=stopGap?"SL_GAP":"SL";exitIndex=j;break;
    }
    if(hitTarget){exit=target-side*config.slippagePerSide;outcome="TP";exitIndex=j;break;}
  }
  // Time-exit only when the full holding window exists. If the segment ends
  // earlier (market closure/data boundary), leave the position unresolved.
  if(exit===null&&maxHoldEnd<bars.length){
    const b=bars[end],askComplete=finite(b.askClose);
    const s=askComplete?b.askClose-b.close:(finite(b.spread)?b.spread:config.spreadFallback);
    exit=(side===1?b.close:b.close+s)-side*config.slippagePerSide;
    outcome="TIMEOUT";exitIndex=end;
  }
  if(exit===null)return null; // Still open at the segment boundary: do not recycle the slot.
  const gross=(exit-entry)*side;
  const net=gross-2*config.commissionPerSide;
  return {strategy:signal.strategy,direction:signal.direction,signalTime:bars[signalIndex].time,entryTime:entryBar.time,exitTime:bars[exitIndex].time,
    outcome,entry:round(entry),exit:round(exit),spread:round(spread),gross:round(gross),net:round(net),
    risk:signal.stopDistance,netR:round(net/signal.stopDistance),barsHeld:exitIndex-signalIndex,exitIndex};
}
function summarizeTrades(trades) {
  const wins=trades.filter(t=>t.net>0),losses=trades.filter(t=>t.net<0);
  const gp=wins.reduce((s,t)=>s+t.net,0),gl=Math.abs(losses.reduce((s,t)=>s+t.net,0));
  let equity=0,peak=0,maxDrawdown=0;
  for(const t of trades){equity+=t.netR;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);}
  return {trades:trades.length,wins:wins.length,losses:losses.length,timeouts:trades.filter(t=>t.outcome==="TIMEOUT").length,
    winRate:trades.length?round(wins.length/trades.length*100,2):null,net:round(trades.reduce((s,t)=>s+t.net,0)),
    expectancy:trades.length?round(trades.reduce((s,t)=>s+t.net,0)/trades.length):null,
    expectancyR:trades.length?round(trades.reduce((s,t)=>s+t.netR,0)/trades.length):null,
    profitFactor:gl?round(gp/gl,3):gp>0?"NO_LOSSES":null,maxDrawdownR:round(maxDrawdown),};
}
/**
 * Chronological walk-forward report. First 60% is development data, final
 * 40% is untouched holdout. This is a basic split, not proof of robustness.
 */
export function runPredatorMultiStrategyWalkForward(bars=[],options={}) {
  const config={...DEFAULTS,...options};
  if(!Array.isArray(bars)||bars.length<160)return {ok:false,status:"INSUFFICIENT_WALK_FORWARD_HISTORY",minimumBars:160,liveTrading:false};
  // Validate chronology and each row without fabricating candles over closures.
  for(let i=0;i<bars.length;i++){
    const b=bars[i],base=["time","open","high","low","close"];
    if(!b||!base.every(k=>finite(b[k]))||!Number.isInteger(b.time)||
      b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close,b.high))
      return {ok:false,status:"INVALID_OHLC",liveTrading:false};
    if(i&&b.time<=bars[i-1].time)return {ok:false,status:"UNSORTED_OR_DUPLICATE_TIME",liveTrading:false};
    if(b.spread!==undefined&&(!finite(b.spread)||b.spread<0))return {ok:false,status:"INVALID_SPREAD",liveTrading:false};
    const ak=["askOpen","askHigh","askLow","askClose"],n=ak.filter(k=>b[k]!==undefined).length;
    if(n!==0&&n!==4)return {ok:false,status:"INCOMPLETE_ASK_OHLC",liveTrading:false};
    if(n===4&&(!ak.every(k=>finite(b[k]))||b.askHigh<Math.max(b.askOpen,b.askClose,b.askLow)||
      b.askLow>Math.min(b.askOpen,b.askClose,b.askHigh)||b.askOpen<b.open||b.askClose<b.close||
      b.askHigh<b.high||b.askLow<b.low))return {ok:false,status:"INVALID_ASK_OHLC",liveTrading:false};
  }
  const split=Math.floor(bars.length*.6), splitTime=bars[split].time;
  const segments=[];let start=0;
  for(let i=1;i<=bars.length;i++){
    if(i===bars.length||bars[i].time-bars[i-1].time!==60){
      if(i-start>=80)segments.push({start,end:i,rows:bars.slice(start,i)});
      start=i;
    }
  }
  const all={TREND_PULLBACK:[],LIQUIDITY_SWEEP:[],BREAKOUT:[],RANGE_REVERSION:[]};
  const diagnostics={inputBars:bars.length,usableSegments:segments.length,usableBars:segments.reduce((n,x)=>n+x.rows.length,0),
    shortFragmentsExcluded:0,signals:0,overlapSignalsSuppressed:0,openAtSegmentEnd:0,splitBoundaryTradesExcluded:0};
  diagnostics.shortFragmentsExcluded=bars.length-diagnostics.usableBars;
  for(const segment of segments){
    const rows=segment.rows,series=buildFeatureSeries(rows);
    let nextAvailable=59;
    for(let i=59;i<rows.length-1;i++){
      const e=evaluateAt(rows,i,config,series);
      if(!e.candidates.length)continue;
      const eligible=e.candidates.filter(c=>c.score>=config.minScore);
      if(!eligible.length)continue;
      if(i<nextAvailable){diagnostics.overlapSignalsSuppressed++;continue;}
      const signal=eligible[0],trade=simulatePredatorTradeForResearch(rows,i,signal,config);
      diagnostics.signals++;
      if(!trade){diagnostics.openAtSegmentEnd++;nextAvailable=rows.length;break;}
      nextAvailable=trade.exitIndex+1;
      delete trade.exitIndex;
      all[signal.strategy].push(trade);
    }
  }
  const report={};
  for(const [name,trades] of Object.entries(all)){
    const train=trades.filter(t=>t.signalTime<splitTime&&t.exitTime<splitTime);
    const crossing=trades.filter(t=>t.signalTime<splitTime&&t.exitTime>=splitTime);
    const holdout=trades.filter(t=>t.signalTime>=splitTime);
    diagnostics.splitBoundaryTradesExcluded+=crossing.length;
    report[name]={development:summarizeTrades(train),holdout:summarizeTrades(holdout),
      evidence:holdout.length>=30?"MINIMUM_SAMPLE_REACHED":"INSUFFICIENT_HOLDOUT_SAMPLE"};
  }
  return {ok:true,status:"RESEARCH_ONLY",instrument:options.instrument||"XAUUSD",bars:bars.length,
    developmentBoundary:splitTime,holdoutBoundary:splitTime,segments:segments.length,
    costs:{spread:"actual Bid/Ask OHLC when available; otherwise per-bar spread or configured fallback",
      slippagePerSide:config.slippagePerSide,commissionPerSide:config.commissionPerSide},
    diagnostics,strategies:report,
    execution:"CLOSED_CANDLE_SIGNAL_NEXT_BAR_OPEN_SIMULATION",liveTrading:false,
    caveats:["Chronological 60/40 split; add rolling walk-forward and regime analysis before conclusions.",
      "Only contiguous M1 segments of at least 80 bars are tested; gaps are never synthesized or crossed by indicators/trades.",
      "At most one position is active per segment; later signals are suppressed until exit.",
      "Intrabar TP/SL collisions are conservatively counted as SL first.",
      "Dukascopy Bid/Ask history is not the user's broker execution feed; tick-level fills, commissions and slippage may differ.",
      "Heuristic scores are not probabilities. This module is not connected to production, brokers, Telegram or order execution."]};
}


// Build only fully closed, UTC-aligned higher-timeframe candles. Incomplete
// buckets and buckets spanning missing M1 minutes are discarded.
function aggregateClosedBars(m1, minutes) {
  const width=minutes*60, buckets=new Map();
  for(const b of m1){
    const start=Math.floor(b.time/width)*width;
    if(!buckets.has(start))buckets.set(start,[]);
    buckets.get(start).push(b);
  }
  const out=[];
  for(const [time,rows] of [...buckets.entries()].sort((a,b)=>a[0]-b[0])){
    if(rows.length!==minutes)continue;
    let contiguous=true;
    for(let i=1;i<rows.length;i++)if(rows[i].time-rows[i-1].time!==60)contiguous=false;
    if(!contiguous||rows[0].time!==time||rows.at(-1).time!==time+(minutes-1)*60)continue;
    out.push({time,open:rows[0].open,high:Math.max(...rows.map(x=>x.high)),
      low:Math.min(...rows.map(x=>x.low)),close:rows.at(-1).close});
  }
  return out;
}
function higherTimeframeState(bars) {
  const close=bars.map(b=>b.close),e9=ema(close,9),e21=ema(close,21),e50=ema(close,50);
  return bars.map((bar,i)=>({time:bar.time,close:bar.close,high:bar.high,low:bar.low,
    e9:e9[i],e21:e21[i],e50:e50[i]}));
}
function latestClosedIndex(series, m1CloseTime, minutes) {
  let lo=0,hi=series.length-1,found=-1;
  while(lo<=hi){const mid=(lo+hi)>>1;
    if(series[mid].time+minutes*60<=m1CloseTime){found=mid;lo=mid+1;}else hi=mid-1;
  }
  return found;
}

/**
 * Experimental M15 regime + M5 structure + M1 trigger filter.
 * It is intentionally a separate research replay: existing baseline stays
 * unchanged. All higher-timeframe candles must be fully closed before use.
 */
export function runPredatorMtfFilteredWalkForward(bars=[],options={}) {
  const config={...DEFAULTS,maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
    ...options};
  if(!Array.isArray(bars)||bars.length<160)
    return {ok:false,status:"INSUFFICIENT_WALK_FORWARD_HISTORY",liveTrading:false};
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(!b||![b.time,b.open,b.high,b.low,b.close].every(finite)||!Number.isInteger(b.time)||
      b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close,b.high)||
      (i&&b.time<=bars[i-1].time))
      return {ok:false,status:"INVALID_OR_UNSORTED_OHLC",liveTrading:false};
    const keys=["askOpen","askHigh","askLow","askClose"],n=keys.filter(k=>b[k]!==undefined).length;
    if(n!==0&&n!==4)return {ok:false,status:"INCOMPLETE_ASK_OHLC",liveTrading:false};
    if(n===4&&(!keys.every(k=>finite(b[k]))||b.askOpen<b.open||b.askClose<b.close||
      b.askHigh<b.high||b.askLow<b.low||b.askHigh<Math.max(b.askOpen,b.askClose,b.askLow)||
      b.askLow>Math.min(b.askOpen,b.askClose,b.askHigh)))
      return {ok:false,status:"INVALID_ASK_OHLC",liveTrading:false};
  }
  const split=Math.floor(bars.length*.6),splitTime=bars[split].time;
  const segments=[];let start=0;
  for(let i=1;i<=bars.length;i++)if(i===bars.length||bars[i].time-bars[i-1].time!==60){
    if(i-start>=80)segments.push(bars.slice(start,i));start=i;
  }
  const names=["TREND_PULLBACK","LIQUIDITY_SWEEP","BREAKOUT","RANGE_REVERSION"];
  const all=Object.fromEntries(names.map(n=>[n,[]]));
  const diagnostics={inputBars:bars.length,usableSegments:segments.length,signals:0,
    spreadRejected:0,volatilityRejected:0,m15Rejected:0,m5Rejected:0,
    overlapSuppressed:0,openAtSegmentEnd:0,splitBoundaryTradesExcluded:0};
  for(const rows of segments){
    const m1Series=buildFeatureSeries(rows);
    const m5=higherTimeframeState(aggregateClosedBars(rows,5));
    const m15=higherTimeframeState(aggregateClosedBars(rows,15));
    let nextAvailable=59;
    for(let i=59;i<rows.length-1;i++){
      const e=evaluateAt(rows,i,config,m1Series);
      const candidates=e.candidates.filter(c=>c.score>=config.minScore);
      if(!candidates.length)continue;
      if(i<nextAvailable){diagnostics.overlapSuppressed++;continue;}
      const signalBar=rows[i],entryBar=rows[i+1];
      const atrNow=m1Series.atrValues[i];
      if(!finite(atrNow)||atrNow<config.minAtr||atrNow>config.maxAtr){
        diagnostics.volatilityRejected++;continue;
      }
      const hasAsk=finite(entryBar.askOpen),spread=hasAsk?entryBar.askOpen-entryBar.open:
        (finite(entryBar.spread)?entryBar.spread:config.spreadFallback);
      if(!finite(spread)||spread>config.maxSpread||spread/atrNow>config.maxSpreadAtrRatio){
        diagnostics.spreadRejected++;continue;
      }
      const m5i=latestClosedIndex(m5,signalBar.time+60,5);
      const m15i=latestClosedIndex(m15,signalBar.time+60,15);
      const c5=m5[m5i],p5=m5[m5i-1],c15=m15[m15i];
      const m15Ready=c15&&[c15.e9,c15.e21,c15.e50].every(finite);
      const m5Ready=c5&&p5&&[c5.e9,c5.e21].every(finite);
      const passing=[];
      // Evaluate every strategy candidate independently. A higher heuristic
      // score must not veto a lower-scored candidate before its own MTF checks.
      for(const candidateSignal of candidates){
        const side=candidateSignal.direction==="BUY"?1:-1;
        const m15Aligned=m15Ready&&(side===1?
          c15.e9>c15.e21&&c15.e21>c15.e50&&c15.close>c15.e21:
          c15.e9<c15.e21&&c15.e21<c15.e50&&c15.close<c15.e21);
        if(!m15Aligned){diagnostics.m15Rejected++;continue;}
        const m5Aligned=m5Ready&&(side===1?
          c5.e9>c5.e21&&c5.close>c5.e21&&c5.close>p5.high:
          c5.e9<c5.e21&&c5.close<c5.e21&&c5.close<p5.low);
        if(!m5Aligned){diagnostics.m5Rejected++;continue;}
        passing.push({...candidateSignal,reasons:[...candidateSignal.reasons,
          "M15 regime aligned","M5 structure confirmed","spread and M1 ATR gates passed"]});
      }
      if(!passing.length)continue;
      passing.sort((a,b)=>b.score-a.score);
      const signal=passing[0];
      const trade=simulatePredatorTradeForResearch(rows,i,signal,config);diagnostics.signals++;
      if(!trade){diagnostics.openAtSegmentEnd++;nextAvailable=rows.length;break;}
      nextAvailable=trade.exitIndex+1;delete trade.exitIndex;all[signal.strategy].push(trade);
    }
  }
  const strategies={};
  for(const [name,trades] of Object.entries(all)){
    const development=trades.filter(t=>t.signalTime<splitTime&&t.exitTime<splitTime);
    const crossing=trades.filter(t=>t.signalTime<splitTime&&t.exitTime>=splitTime);
    const holdout=trades.filter(t=>t.signalTime>=splitTime);
    diagnostics.splitBoundaryTradesExcluded+=crossing.length;
    strategies[name]={development:summarizeTrades(development),holdout:summarizeTrades(holdout),
      evidence:holdout.length>=30?"MINIMUM_SAMPLE_REACHED":"INSUFFICIENT_HOLDOUT_SAMPLE"};
  }
  const hourlyBreakdown={};
  for(const [name,trades] of Object.entries(all)){
    hourlyBreakdown[name]=Array.from({length:24},(_,hour)=>{
      const sample=trades.filter(t=>t.signalTime>=splitTime&&new Date(t.signalTime*1000).getUTCHours()===hour);
      return {utcHour:hour,...summarizeTrades(sample)};
    }).filter(x=>x.trades>0);
  }
  return {ok:true,status:"RESEARCH_ONLY_MTF_FILTER_EXPERIMENT",instrument:options.instrument||"XAUUSD",
    bars:bars.length,developmentBoundary:splitTime,strategies,diagnostics,hourlyBreakdown,
    filters:{m15:"EMA9/21/50 regime alignment on last fully closed M15 candle",
      m5:"EMA9/21 alignment plus close beyond prior fully closed M5 candle high/low",
      m1:"existing closed-candle candidate trigger",
      spread:"entry spread <= configured maxSpread and <= maxSpreadAtrRatio * M1 ATR",
      volatility:"minAtr <= M1 ATR <= maxAtr"},
    costs:{slippagePerSide:config.slippagePerSide,commissionPerSide:config.commissionPerSide,
      maxSpread:config.maxSpread,maxSpreadAtrRatio:config.maxSpreadAtrRatio,
      minAtr:config.minAtr,maxAtr:config.maxAtr},
    execution:"CLOSED_CANDLE_MTF_FILTER_NEXT_BAR_OPEN_SIMULATION",liveTrading:false,
    caveats:["Research experiment only; thresholds are initial hypotheses, not optimized or broker-calibrated.",
      "M5/M15 candles are UTC-aligned aggregates of complete contiguous M1 bars; incomplete buckets are excluded.",
      "No higher-timeframe candle is used before its close; entry spread is sampled at next-bar open.",
      "Dukascopy history is not the user's broker feed; validate on broker-specific Bid/Ask data.",
      "The 60/40 holdout is already consumed from prior research and must not be used to tune these filters."]};
}


/**
 * Non-overlapping rolling development folds. The original final 40% of the
 * supplied history is excluded entirely. Each fold uses its first 60% only
 * as local indicator warm-up/development and scores its final 40%; fold
 * evaluation intervals are disjoint and all remain inside the global 60%.
 * This is a research diagnostic, not a final untouched forward test.
 */
export function runPredatorRollingDevelopmentFolds(bars=[],options={}) {
  if(!Array.isArray(bars)||bars.length<1000)
    return {ok:false,status:"INSUFFICIENT_ROLLING_HISTORY",liveTrading:false};
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    if(!b||![b.time,b.open,b.high,b.low,b.close].every(finite)||!Number.isInteger(b.time)||
      b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close,b.high)||
      (i&&b.time<=bars[i-1].time))
      return {ok:false,status:"INVALID_OR_UNSORTED_OHLC",liveTrading:false};
  }
  const globalDevEnd=Math.floor(bars.length*0.6);
  const dev=bars.slice(0,globalDevEnd);
  const foldCount=Math.max(3,Math.min(6,Math.floor(options.foldCount||5)));
  const folds=[];
  for(let k=0;k<foldCount;k++){
    const start=Math.floor(k*dev.length/foldCount);
    const end=Math.floor((k+1)*dev.length/foldCount);
    const window=dev.slice(start,end);
    if(window.length<500)return {ok:false,status:"FOLD_TOO_SHORT",liveTrading:false};
    const localSplit=Math.floor(window.length*0.6);
    const testStart=window[localSplit].time;
    const testEnd=window.at(-1).time+60;
    const baseline=runPredatorMultiStrategyWalkForward(window,options);
    const mtf=runPredatorMtfFilteredWalkForward(window,options);
    if(!baseline.ok||!mtf.ok)return {ok:false,status:"FOLD_REPLAY_FAILED",fold:k+1,
      baselineStatus:baseline.status,mtfStatus:mtf.status,liveTrading:false};
    const strategies={};
    for(const name of Object.keys(baseline.strategies)){
      strategies[name]={baseline:baseline.strategies[name].holdout,
        mtf:mtf.strategies[name].holdout};
    }
    folds.push({fold:k+1,windowStart:window[0].time,windowEnd:window.at(-1).time,
      warmupBars:localSplit,evaluationStart:testStart,evaluationEndExclusive:testEnd,
      evaluationBars:window.length-localSplit,strategies,
      mtfDiagnostics:mtf.diagnostics,mtfHourlyBreakdown:mtf.hourlyBreakdown});
  }
  return {ok:true,status:"DEVELOPMENT_ONLY_ROLLING_FOLDS",instrument:options.instrument||"XAUUSD",
    totalBars:bars.length,globalDevelopmentEnd:dev.at(-1).time,
    excludedFinalHoldoutBars:bars.length-globalDevEnd,foldCount:folds.length,folds,
    liveTrading:false,
    caveats:["All evaluation windows are disjoint and lie strictly before the global 60/40 development boundary.",
      "Each fold's first 60% is local warm-up/development; its last 40% is scored.",
      "This is development-only model research, not a fresh final holdout or proof of profitability.",
      "Do not tune against the previously consumed global holdout.",
      "Dukascopy history is not broker-specific execution data."]};
}
