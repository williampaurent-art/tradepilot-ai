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
    if (i && (b.time <= bars[i-1].time || b.time-bars[i-1].time !== 60)) return "NON_CONTIGUOUS_OR_UNSORTED";
    if (b.spread !== undefined && (!finite(b.spread) || b.spread < 0)) return "INVALID_SPREAD";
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
export function evaluatePredatorMultiStrategy(bars=[],options={}) {
  const config={...DEFAULTS,...options};
  const invalid=validBars(bars);
  if (invalid) return {ok:false,status:invalid,liveTrading:false,candidates:[],diagnostics:[invalid]};
  const series=buildFeatureSeries(bars);
  const evaluated=evaluateAt(bars,bars.length-1,config,series);
  return {ok:true,status:evaluated.candidates.length?"CANDIDATES":"WAIT",instrument:options.instrument||"XAUUSD",
    evaluatedAt:bars.at(-1).time,closedCandleOnly:true,execution:"NEXT_BAR_OPEN_SIMULATION_ONLY",
    liveTrading:false,candidates:evaluated.candidates.filter(x=>x.score>=config.minScore),
    rejectedCandidates:evaluated.candidates.filter(x=>x.score<config.minScore),
    diagnostics:evaluated.diagnostics,features:evaluated.features||null,
    disclaimer:"Scores are heuristic evidence indices, not calibrated win probabilities or trade instructions."};
}
function simulateOne(bars,signalIndex,signal,config) {
  const entryBar=bars[signalIndex+1];
  if (!entryBar) return null;
  const spread=finite(entryBar.spread)?entryBar.spread:config.spreadFallback;
  const side=signal.direction==="BUY"?1:-1;
  const entry=entryBar.open+(side===1?spread:0)+side*config.slippagePerSide;
  const stop=entry-side*signal.stopDistance,target=entry+side*signal.targetDistance;
  const end=Math.min(bars.length-1,signalIndex+1+config.maxHoldBars);
  let exit=null,outcome="OPEN",exitIndex=null;
  for(let j=signalIndex+1;j<=end;j++){
    const bar=bars[j], exitSpread=finite(bar.spread)?bar.spread:config.spreadFallback;
    const hitStop=side===1?bar.low<=stop:bar.high+exitSpread>=stop;
    const hitTarget=side===1?bar.high>=target:bar.low+exitSpread<=target;
    if(hitStop){exit=stop-side*config.slippagePerSide;outcome="SL";exitIndex=j;break;}
    if(hitTarget){exit=target-side*config.slippagePerSide;outcome="TP";exitIndex=j;break;}
  }
  if(exit===null&&end<bars.length-1){const b=bars[end],s=finite(b.spread)?b.spread:config.spreadFallback;exit=b.close+(side===1?0:s)-side*config.slippagePerSide;outcome="TIMEOUT";exitIndex=end;}
  if(exit===null)return null;
  const gross=(exit-entry)*side;
  // Bid/Ask spread is already embedded in executable entry/exit prices:
  // BUY enters Ask and exits Bid; SELL enters Bid and exits Ask.
  // Subtracting spread again would double-count it.
  // Slippage is already embedded in executable entry/exit prices; only
  // commissions remain to be deducted here.
  const executionCosts=2*config.commissionPerSide;
  const net=gross-executionCosts;
  return {strategy:signal.strategy,direction:signal.direction,signalTime:bars[signalIndex].time,entryTime:entryBar.time,exitTime:bars[exitIndex].time,
    outcome,entry:round(entry),exit:round(exit),spread:round(spread),gross:round(gross),net:round(net),
    risk:signal.stopDistance,netR:round(net/signal.stopDistance),barsHeld:exitIndex-signalIndex};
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
  const invalid=validBars(bars);
  if(invalid)return {ok:false,status:invalid,liveTrading:false};
  const split=Math.floor(bars.length*.6);
  if(split<80||bars.length-split<80)return {ok:false,status:"INSUFFICIENT_WALK_FORWARD_HISTORY",minimumBars:160,liveTrading:false};
  const series=buildFeatureSeries(bars);
  const all={TREND_PULLBACK:[],LIQUIDITY_SWEEP:[],BREAKOUT:[],RANGE_REVERSION:[]};
  const diagnostics={evaluated:0,noSetup:0,belowThreshold:0,signals:0};
  for(let i=59;i<bars.length-1;i++){
    const e=evaluateAt(bars,i,config,series); diagnostics.evaluated++;
    if(!e.candidates.length){diagnostics.noSetup++;continue;}
    const eligible=e.candidates.filter(c=>c.score>=config.minScore);
    if(!eligible.length){diagnostics.belowThreshold++;continue;}
    // One candidate per candle avoids counting correlated setups as independent trades.
    const s=eligible[0];diagnostics.signals++;
    const trade=simulateOne(bars,i,s,config);
    if(trade)all[s.strategy].push(trade);
  }
  const report={};
  for(const [name,trades] of Object.entries(all)){
    const train=trades.filter(t=>t.signalTime<bars[split].time);
    const holdout=trades.filter(t=>t.signalTime>=bars[split].time);
    report[name]={development:summarizeTrades(train),holdout:summarizeTrades(holdout),
      evidence:holdout.length>=30?"MINIMUM_SAMPLE_REACHED":"INSUFFICIENT_HOLDOUT_SAMPLE"};
  }
  return {ok:true,status:"RESEARCH_ONLY",instrument:options.instrument||"XAUUSD",bars:bars.length,
    developmentBoundary:bars[split].time,holdoutBoundary:bars[split].time,
    costs:{spread:"per-bar spread if supplied; otherwise configured fallback",slippagePerSide:config.slippagePerSide,
      commissionPerSide:config.commissionPerSide},diagnostics,strategies:report,
    execution:"CLOSED_CANDLE_SIGNAL_NEXT_BAR_OPEN_SIMULATION",liveTrading:false,
    caveats:["One chronological 60/40 split only; use rolling walk-forward and multiple instruments before conclusions.",
      "Intrabar TP/SL collisions are conservatively counted as SL first.",
      "OHLC cannot reconstruct tick-level execution, queue position or true variable Bid/Ask without source data.",
      "Heuristic scores are not probabilities. This module is not connected to production, brokers, Telegram or order execution."]};
}
