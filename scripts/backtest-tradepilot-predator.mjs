#!/usr/bin/env node
/**
 * Five-year point-in-time Predator replay on paired Dukascopy Bid/Ask M1 OHLC.
 * BUY fills at next Ask open and exits on Bid; SELL fills next Bid open and exits on Ask.
 * Fixed +5/-5 price-unit barriers; stop wins when both barriers touch in one candle.
 */
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { analyzePredator } from "../src/tradepilot-predator.js";

const args = Object.fromEntries(process.argv.slice(2).reduce((out, value, index, all) => {
  if (value.startsWith("--")) out.push([value.slice(2), all[index + 1]]);
  return out;
}, []));
const input = args.input || "data/dukascopy/xauusd-m1-2021-12-28-2026-12-28.json.gz";
const output = args.output || "tradepilot-predator-five-year.json";
const maxHold = Number(args.maxHold || 240);
const threshold = Number(args.threshold || 70);
const rows = JSON.parse(gunzipSync(await readFile(input)).toString("utf8"));
if (!Array.isArray(rows) || rows.length < 1000) throw new Error("Historical dataset is missing or too small.");
for (let i=0;i<rows.length;i++) {
  const r=rows[i];
  if (!Number.isFinite(r.ts) || (i && r.ts<=rows[i-1].ts) ||
      ![r.o,r.h,r.l,r.c,r.ao,r.ah,r.al,r.ac].every(Number.isFinite) ||
      r.h<Math.max(r.o,r.c,r.l) || r.l>Math.min(r.o,r.c,r.h) ||
      r.ah<Math.max(r.ao,r.ac,r.al) || r.al>Math.min(r.ao,r.ac,r.ah) ||
      r.ao<r.o || r.ac<r.c) throw new Error("Invalid Bid/Ask candle at row "+i);
}
const bars=rows.map(r=>({time:r.ts,open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v}));
const trainEnd=Math.floor(rows.length*0.6), validationEnd=Math.floor(rows.length*0.8);
const splitAt=i=>i<trainEnd?"train":i<validationEnd?"validation":"test";
function makeTrendSeries(size){
  const values=[];
  for(let end=size;end<=bars.length;end+=size){
    const group=bars.slice(end-size,end);
    values.push(group.at(-1).close);
  }
  const out=Array(values.length).fill(null);
  if(values.length<40)return out;
  let fast=values.slice(0,9).reduce((a,b)=>a+b,0)/9;
  let slow=values.slice(0,21).reduce((a,b)=>a+b,0)/21;
  for(let i=9;i<values.length;i++) fast=values[i]*(2/10)+fast*(8/10);
  for(let i=21;i<values.length;i++){
    slow=values[i]*(2/22)+slow*(21/22);
    out[i]=fast>slow&&values[i]>fast?"BUY":fast<slow&&values[i]<fast?"SELL":null;
  }
  return out;
}
const m5Trend=makeTrendSeries(5),m15Trend=makeTrendSeries(15);
function summarize(list){
  const tp=list.filter(x=>x.result==="TP").length,sl=list.filter(x=>x.result==="SL").length;
  const expired=list.filter(x=>x.result==="EXPIRED").length,net=list.reduce((s,x)=>s+x.net,0);
  const grossWins=list.reduce((s,x)=>s+Math.max(0,x.net),0),grossLoss=list.reduce((s,x)=>s+Math.max(0,-x.net),0);
  const closed=tp+sl+expired;
  return {trades:list.length,tp,sl,expired,tpRateOfAll:closed?+(100*tp/closed).toFixed(2):null,
    tpBeforeSlRate:tp+sl?+(100*tp/(tp+sl)).toFixed(2):null,
    slRateOfAll:closed?+(100*sl/closed).toFixed(2):null,
    meanNetPerTrade:list.length?+(net/list.length).toFixed(4):null,
    profitFactor:grossLoss?+(grossWins/grossLoss).toFixed(3):grossWins?null:0,netPriceUnits:+net.toFixed(2)};
}
const outcomes=[];
let nextFreeIndex=0;
for(let i=250;i<rows.length-1;i++){
  const split=splitAt(i);
  const splitEnd=split==="train"?trainEnd:split==="validation"?validationEnd:rows.length;
  if(i<nextFreeIndex)continue;
  const entryIndex=i+1;
  if(entryIndex>=splitEnd)continue;
  const recent=bars.slice(Math.max(0,i-199),i+1);
  const m5=m5Trend[Math.floor((i+1)/5)-1]??null;
  const m15=m15Trend[Math.floor((i+1)/15)-1]??null;
  const signal=analyzePredator(recent,{minScore:threshold,timeframeContext:{m5,m15}});
  if(signal.signal==="WAIT")continue;
  const direction=signal.signal,q=rows[entryIndex];
  const entry=direction==="BUY"?q.ao:q.o;
  const tp=direction==="BUY"?entry+5:entry-5,sl=direction==="BUY"?entry-5:entry+5;
  const finalIndex=Math.min(rows.length-1,entryIndex+maxHold-1,splitEnd-1);
  let result="EXPIRED",exit=entry,exitIndex=finalIndex;
  for(let k=entryIndex;k<=finalIndex;k++){
    const c=rows[k],high=direction==="BUY"?c.h:c.ah,low=direction==="BUY"?c.l:c.al;
    const open=direction==="BUY"?c.o:c.ao;
    const stopHit=direction==="BUY"?low<=sl:high>=sl;
    const targetHit=direction==="BUY"?high>=tp:low<=tp;
    if(stopHit){result="SL";exit=direction==="BUY"?Math.min(sl,open):Math.max(sl,open);exitIndex=k;break;}
    if(targetHit){result="TP";exit=tp;exitIndex=k;break;}
    if(k===finalIndex)exit=direction==="BUY"?c.c:c.ac;
  }
  const net=direction==="BUY"?exit-entry:entry-exit;
  outcomes.push({signalIndex:i,entryIndex,exitIndex,split,direction,result,entry,exit,net,score:signal.score});
  nextFreeIndex=exitIndex;
}
const folds=["train","validation","test"].map(split=>({split,...summarize(outcomes.filter(x=>x.split===split))}));
const report={schema:"TRADEPILOT_PREDATOR_REPLAY_V1",source:"Dukascopy XAUUSD M1 paired Bid/Ask",
  dateRange:{fromInclusive:"2021-12-28",toExclusive:"2026-12-28"},bars:rows.length,
  firstTimestamp:rows[0].ts,lastTimestamp:rows.at(-1).ts,
  rules:{completedM1Only:true,entry:"next M1 open; BUY Ask / SELL Bid",exit:"BUY Bid / SELL Ask",
    takeProfit:5,stopLoss:5,maxHoldM1:maxHold,onePositionAtATime:true,stopWinsSameBar:true,
    extraCosts:"Observed spread embedded in Bid/Ask; no additional commission/slippage added.",
    scoreThreshold:threshold,scoreIsProbability:false},
  methodology:"Chronological 60/20/20 splits. Every trade's entry and entire outcome horizon are constrained to its own split. No random shuffling.",
  overall:summarize(outcomes),folds,
  caution:"Research result, not a calibrated probability or guarantee. Feed differs from the user's broker. All M1/M5/M15 inputs use completed bars only."};
await writeFile(output,JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report,null,2));
