#!/usr/bin/env node
/**
 * Five-year point-in-time Predator replay on paired Dukascopy Bid/Ask M1 OHLC.
 * BUY fills at next Ask open and exits on Bid; SELL fills next Bid open and exits on Ask.
 * Fixed +5/-5 price-unit barriers; stop wins when both barriers touch in one candle.
 * Signals are evaluated only on closed M1 bars. One position at a time; max hold 240 bars.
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
const raw = JSON.parse(gunzipSync(await readFile(input)).toString("utf8"));
if (!Array.isArray(raw) || raw.length < 1000) throw new Error("Historical dataset is missing or too small.");
const rows = raw;
const closes = [];
const bars = [];
const outcomes = [];
const folds = [];
const trainEnd = Math.floor(rows.length * 0.6);
const validationEnd = Math.floor(rows.length * 0.8);
let cursor = 0;
const splitAt = i => i < trainEnd ? "train" : i < validationEnd ? "validation" : "test";

function trendDirection(values) {
  if (values.length < 40) return null;
  let fast = values.slice(0, 9).reduce((a,b)=>a+b,0)/9;
  let slow = values.slice(0, 21).reduce((a,b)=>a+b,0)/21;
  for (let i=9;i<values.length;i++) fast = values[i]*(2/10)+fast*(8/10);
  for (let i=21;i<values.length;i++) slow = values[i]*(2/22)+slow*(21/22);
  return fast > slow && values.at(-1) > fast ? "BUY"
    : fast < slow && values.at(-1) < fast ? "SELL" : null;
}
function summarize(list) {
  const tp = list.filter(x=>x.result==="TP").length;
  const sl = list.filter(x=>x.result==="SL").length;
  const expired = list.filter(x=>x.result==="EXPIRED").length;
  const closed = tp+sl+expired;
  const net = list.reduce((s,x)=>s+x.net,0);
  const grossWins = list.reduce((s,x)=>s+Math.max(0,x.net),0);
  const grossLoss = list.reduce((s,x)=>s+Math.max(0,-x.net),0);
  return { trades:list.length,tp,sl,expired,tpRateOfAll:closed?+(100*tp/closed).toFixed(2):null,
    tpBeforeSlRate:tp+sl?+(100*tp/(tp+sl)).toFixed(2):null,
    slRateOfAll:closed?+(100*sl/closed).toFixed(2):null,
    meanNetPerTrade:list.length?+(net/list.length).toFixed(4):null,
    profitFactor:grossLoss?+(grossWins/grossLoss).toFixed(3):grossWins?null:0,
    netPriceUnits:+net.toFixed(2) };
}

for (let i=0;i<rows.length;i++) {
  const r=rows[i];
  const bar={time:r.ts,open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v};
  bars.push(bar); closes.push(r.c);
  if (i<250 || i>=rows.length-1) continue;
  // Do not open a new position while a previous one is unresolved.
  if (cursor>i) continue;
  const recent=bars.slice(Math.max(0,i-199),i+1);
  // Build higher-timeframe bars using only fully completed M1 candles up to this decision.
  const aggregate=(size)=>{
    const count=Math.floor((i+1)/size);
    const values=[];
    for(let k=Math.max(0,count-200);k<count;k++){
      const part=bars.slice(k*size,(k+1)*size);
      if(part.length!==size) continue;
      values.push({open:part[0].open,high:Math.max(...part.map(x=>x.high)),low:Math.min(...part.map(x=>x.low)),close:part.at(-1).close});
    }
    return values;
  };
  const m5=trendDirection(aggregate(5).map(x=>x.close));
  const m15=trendDirection(aggregate(15).map(x=>x.close));
  const signal=analyzePredator(recent,{minScore:threshold,timeframeContext:{m5,m15}});
  if(signal.signal==="WAIT") continue;
  const entryIndex=i+1;
  const entryRow=rows[entryIndex];
  const direction=signal.signal;
  const entry=direction==="BUY"?entryRow.ao:entryRow.o;
  const tp=direction==="BUY"?entry+5:entry-5;
  const sl=direction==="BUY"?entry-5:entry+5;
  let result="EXPIRED",exit=entry,exitIndex=Math.min(rows.length-1,entryIndex+maxHold);
  for(let k=entryIndex;k<=Math.min(rows.length-1,entryIndex+maxHold-1);k++){
    const q=rows[k];
    const high=direction==="BUY"?q.h:q.ah;
    const low=direction==="BUY"?q.l:q.al;
    const open=direction==="BUY"?q.o:q.ao;
    const stopHit=direction==="BUY"?low<=sl:high>=sl;
    const targetHit=direction==="BUY"?high>=tp:low<=tp;
    if(stopHit){
      result="SL";
      exit=direction==="BUY"?Math.min(sl,open):Math.max(sl,open);
      exitIndex=k; break;
    }
    if(targetHit){result="TP";exit=tp;exitIndex=k;break;}
    if(k===Math.min(rows.length-1,entryIndex+maxHold-1)){
      exit=direction==="BUY"?q.c:q.ac; exitIndex=k;
    }
  }
  const net=direction==="BUY"?exit-entry:entry-exit;
  outcomes.push({signalIndex:i,entryIndex,exitIndex,split:splitAt(i),direction,result,entry,exit,net,score:signal.score});
  cursor=exitIndex;
}
for(const split of ["train","validation","test"]) folds.push({split,...summarize(outcomes.filter(x=>x.split===split))});
const report={
  schema:"TRADEPILOT_PREDATOR_REPLAY_V1",
  source:"Dukascopy XAUUSD M1 paired Bid/Ask",
  dateRange:{fromInclusive:"2021-12-28",toExclusive:"2026-12-28"},
  bars:rows.length,
  firstTimestamp:rows[0].ts,lastTimestamp:rows.at(-1).ts,
  rules:{completedM1Only:true,entry:"next M1 open; BUY Ask / SELL Bid",exit:"BUY Bid / SELL Ask",takeProfit:5,stopLoss:5,maxHoldM1:maxHold,onePositionAtATime:true,stopWinsSameBar:true,extraCosts:"No additional commission/slippage added; observed spread is embedded in Bid/Ask prices.",scoreThreshold:threshold,scoreIsProbability:false},
  methodology:"Chronological 60/20/20 splits; identical fixed rules in all splits; no random shuffling. Final test is untouched by parameter selection in this run.",
  overall:summarize(outcomes),folds,
  caution:"Research result, not a calibrated probability or guarantee. Data feed differs from the user's broker. The module's M5/M15 alignment is computed from completed bars only."
};
await writeFile(output,JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report,null,2));
