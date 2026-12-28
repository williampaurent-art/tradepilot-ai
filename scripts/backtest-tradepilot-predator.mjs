#!/usr/bin/env node
/**
 * Five-year point-in-time Predator replay on paired Dukascopy Bid/Ask M1 OHLC.
 * M1 lookbacks and holding periods must be contiguous; quote gaps end the position.
 */
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { analyzePredator } from "../src/tradepilot-predator.js";
import { buildClosedUtcTrendSeries } from "../src/mtf-closed-buckets.js";
const args=Object.fromEntries(process.argv.slice(2).reduce((a,v,i,x)=>{if(v.startsWith("--"))a.push([v.slice(2),x[i+1]]);return a;},[]));
const input=args.input||"data/dukascopy/xauusd-m1-2021-12-28-2026-12-28.json.gz",output=args.output||"tradepilot-predator-five-year.json",maxHold=Number(args.maxHold||240),threshold=Number(args.threshold||70);
const rows=JSON.parse(gunzipSync(await readFile(input)).toString("utf8"));
if(!Array.isArray(rows)||rows.length<1000)throw new Error("Historical dataset is missing or too small.");
for(let i=0;i<rows.length;i++){const r=rows[i];if(!Number.isFinite(r.ts)||(i&&r.ts<=rows[i-1].ts)||![r.o,r.h,r.l,r.c,r.ao,r.ah,r.al,r.ac].every(Number.isFinite)||r.h<Math.max(r.o,r.c,r.l)||r.l>Math.min(r.o,r.c,r.h)||r.ah<Math.max(r.ao,r.ac,r.al)||r.al>Math.min(r.ao,r.ac,r.ah)||r.ao<r.o||r.ac<r.c)throw new Error("Invalid Bid/Ask candle at row "+i);}
const bars=rows.map(r=>({time:r.ts,open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v}));
const trainEnd=Math.floor(rows.length*.6),validationEnd=Math.floor(rows.length*.8),splitAt=i=>i<trainEnd?"train":i<validationEnd?"validation":"test";
const m5=buildClosedUtcTrendSeries(rows,5),m15=buildClosedUtcTrendSeries(rows,15);
function summarize(list){const tp=list.filter(x=>x.result==="TP").length,sl=list.filter(x=>x.result==="SL").length,expired=list.filter(x=>x.result==="EXPIRED").length,net=list.reduce((s,x)=>s+x.net,0),wins=list.reduce((s,x)=>s+Math.max(0,x.net),0),loss=list.reduce((s,x)=>s+Math.max(0,-x.net),0);return {trades:list.length,tp,sl,expired,tpBeforeSlRate:tp+sl?+(100*tp/(tp+sl)).toFixed(2):null,meanNetPerTrade:list.length?+(net/list.length).toFixed(4):null,profitFactor:loss?+(wins/loss).toFixed(3):wins?null:0,netPriceUnits:+net.toFixed(2)};}
const outcomes=[];let nextFreeIndex=0,skippedAfterGap=0,signalsWaitedForWarmup=0,gapTerminatedTrades=0;
for(let i=0;i<rows.length-1;i++){
 const split=splitAt(i),splitEnd=split==="train"?trainEnd:split==="validation"?validationEnd:rows.length;if(i<nextFreeIndex)continue;
 const entryIndex=i+1;if(entryIndex>=splitEnd)continue;
 if(rows[entryIndex].ts!==rows[i].ts+60){skippedAfterGap++;continue;}
 let start=i;while(start>0&&i-start<199&&rows[start].ts-rows[start-1].ts===60)start--;
 const recent=bars.slice(start,i+1);if(recent.length<40){signalsWaitedForWarmup++;continue;}
 const decisionTime=rows[i].ts+60,m5Bucket=Math.floor((decisionTime-1)/300)*300,m15Bucket=Math.floor((decisionTime-1)/900)*900;
 const signal=analyzePredator(recent,{minScore:threshold,timeframeContext:{m5:m5.get(m5Bucket)??null,m15:m15.get(m15Bucket)??null}});
 if(signal.signal==="WAIT")continue;
 const direction=signal.signal,q=rows[entryIndex],entry=direction==="BUY"?q.ao:q.o,tp=direction==="BUY"?entry+5:entry-5,sl=direction==="BUY"?entry-5:entry+5;
 let result="EXPIRED",exit=entry,exitIndex=entryIndex,held=0,terminatedByGap=false;
 for(let k=entryIndex;k<splitEnd&&held<maxHold;k++){
  if(k>entryIndex&&rows[k].ts-rows[k-1].ts!==60){result="EXPIRED";exitIndex=k-1;exit=direction==="BUY"?rows[k-1].c:rows[k-1].ac;terminatedByGap=true;break;}
  held++;const c=rows[k],high=direction==="BUY"?c.h:c.ah,low=direction==="BUY"?c.l:c.al,open=direction==="BUY"?c.o:c.ao,stopHit=direction==="BUY"?low<=sl:high>=sl,targetHit=direction==="BUY"?high>=tp:low<=tp;
  if(stopHit){result="SL";exit=direction==="BUY"?Math.min(sl,open):Math.max(sl,open);exitIndex=k;break;}
  if(targetHit){result="TP";exit=tp;exitIndex=k;break;}
  exit=direction==="BUY"?c.c:c.ac;exitIndex=k;
 }
 if(terminatedByGap)gapTerminatedTrades++;
 const net=direction==="BUY"?exit-entry:entry-exit;outcomes.push({signalIndex:i,entryIndex,exitIndex,split,direction,result,entry,exit,net,score:signal.score,heldM1:held,terminatedByGap});nextFreeIndex=exitIndex;
}
const folds=["train","validation","test"].map(split=>({split,...summarize(outcomes.filter(x=>x.split===split))}));
const report={schema:"TRADEPILOT_PREDATOR_REPLAY_GAP_AWARE_V2",source:"Dukascopy XAUUSD M1 paired Bid/Ask",dateRange:{fromInclusive:"2021-12-28",toExclusive:"2026-12-28"},bars:rows.length,firstTimestamp:rows[0].ts,lastTimestamp:rows.at(-1).ts,rules:{completedM1Only:true,contiguousM1Lookback:true,entry:"next contiguous M1 open; BUY Ask / SELL Bid",exit:"BUY Bid / SELL Ask",takeProfit:5,stopLoss:5,maxHoldContiguousM1:maxHold,onePositionAtATime:true,stopWinsSameBar:true,extraCosts:"Observed spread embedded in Bid/Ask; no additional commission/slippage added.",scoreThreshold:threshold,scoreIsProbability:false},dataQuality:{skippedSignalsAtQuoteGaps:skippedAfterGap,signalsSkippedForLessThan40ContiguousM1Bars:signalsWaitedForWarmup,tradesTerminatedAtQuoteGaps:gapTerminatedTrades},methodology:"Chronological 60/20/20 splits by row. Signals require a contiguous M1 suffix. Entries require next-minute continuity. Holding duration counts contiguous M1 candles only; a quote gap closes the position at the last available executable close. Every trade is constrained to its split. M5/M15 buckets must be complete, UTC-aligned, and their EMA warm-up restarts after missing buckets.",overall:summarize(outcomes),folds,caution:"Research result, not calibrated probability or guarantee. Feed differs from user's broker. Spread is included, but additional commission, slippage and latency are not."};
await writeFile(output,JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report,null,2));
