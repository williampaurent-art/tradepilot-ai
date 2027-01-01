import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { runPredatorMultiStrategyWalkForward, runPredatorMtfFilteredWalkForward, runPredatorRollingDevelopmentFolds } from "../src/predator-multistrategy-lab.js";

const input=process.env.HISTORY_GZ;
const output=process.env.REPORT_JSON || "predator-history-report.json";
if(!input || !fs.existsSync(input)) throw new Error("Historical .json.gz input is missing");
console.log("Reading compressed historical Bid/Ask M1 archive...");
const compressed=fs.readFileSync(input);
const json=zlib.gunzipSync(compressed).toString("utf8");
const rows=JSON.parse(json);
console.log("Rows loaded:",rows.length);
const bars=rows.map(r=>({
  time:Number(r.ts),open:Number(r.o),high:Number(r.h),low:Number(r.l),close:Number(r.c),
  askOpen:Number(r.ao),askHigh:Number(r.ah),askLow:Number(r.al),askClose:Number(r.ac),
  volume:Number(r.v)
}));
const scenarios=[
  {name:"BASELINE",minScore:65,stopAtr:1,rewardRisk:1.5,maxHoldBars:60,slippagePerSide:0.05,commissionPerSide:0},
  {name:"HIGHER_SLIPPAGE",minScore:65,stopAtr:1,rewardRisk:1.5,maxHoldBars:60,slippagePerSide:0.10,commissionPerSide:0},
  {name:"SLIPPAGE_AND_COMMISSION",minScore:65,stopAtr:1,rewardRisk:1.5,maxHoldBars:60,slippagePerSide:0.10,commissionPerSide:0.02}
];
const reports=[];
for(const scenario of scenarios){
  const {name,...options}=scenario;
  console.log("Running scenario:",name);
  const started=Date.now();
  const result=runPredatorMultiStrategyWalkForward(bars,{...options,instrument:"XAUUSD"});
  if(!result.ok) throw new Error(name+" failed: "+result.status);
  reports.push({scenario:name,options,result,elapsedSeconds:Math.round((Date.now()-started)/1000)});
  console.log(name,"complete in",reports.at(-1).elapsedSeconds,"seconds");
}
console.log("Running M15/M5/M1 filtered experiment (research only)...");
const mtfStarted=Date.now();
const mtfResult=runPredatorMtfFilteredWalkForward(bars,{
  minScore:65,stopAtr:1,rewardRisk:1.5,maxHoldBars:60,
  slippagePerSide:0.05,commissionPerSide:0,
  maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
  instrument:"XAUUSD"
});
if(!mtfResult.ok)throw new Error("MTF_FILTERED experiment failed: "+mtfResult.status);
const mtfReport={scenario:"M15_M5_M1_FILTERED_EXPERIMENT",result:mtfResult,
  elapsedSeconds:Math.round((Date.now()-mtfStarted)/1000)};
console.log("MTF experiment complete in",mtfReport.elapsedSeconds,"seconds");
for(const [strategy,data] of Object.entries(mtfResult.strategies))
  console.log("MTF",strategy,JSON.stringify({development:data.development,holdout:data.holdout,evidence:data.evidence}));
console.log("MTF DIAGNOSTICS",JSON.stringify(mtfResult.diagnostics));
console.log("Running non-overlapping rolling folds inside development data only...");
const rollingStarted=Date.now();
const rollingResult=runPredatorRollingDevelopmentFolds(bars,{
  foldCount:5,minScore:65,stopAtr:1,rewardRisk:1.5,maxHoldBars:60,
  slippagePerSide:0.05,commissionPerSide:0,
  maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
  instrument:"XAUUSD"
});
if(!rollingResult.ok)throw new Error("ROLLING_DEVELOPMENT_FOLDS failed: "+rollingResult.status);
const rollingReport={scenario:"ROLLING_DEVELOPMENT_FOLDS",result:rollingResult,
  elapsedSeconds:Math.round((Date.now()-rollingStarted)/1000)};
console.log("Rolling folds complete in",rollingReport.elapsedSeconds,"seconds");
for(const fold of rollingResult.folds){
  console.log("ROLLING FOLD",fold.fold,JSON.stringify(fold.strategies));
  console.log("ROLLING FILTER DIAGNOSTICS",JSON.stringify(fold.mtfDiagnostics));
}
console.log("Running spread-threshold sensitivity on development-only rolling folds...");
const spreadSensitivity=[];
for(const variant of [
  {name:"STRICT_080_025",maxSpread:0.8,maxSpreadAtrRatio:0.25},
  {name:"BALANCED_100_035",maxSpread:1.0,maxSpreadAtrRatio:0.35},
  {name:"WIDE_120_050",maxSpread:1.2,maxSpreadAtrRatio:0.50}
]){
  const started=Date.now();
  const result=runPredatorRollingDevelopmentFolds(bars,{
    foldCount:5,minScore:65,stopAtr:1,rewardRisk:1.5,maxHoldBars:60,
    slippagePerSide:0.05,commissionPerSide:0,
    maxSpread:variant.maxSpread,maxSpreadAtrRatio:variant.maxSpreadAtrRatio,
    minAtr:0.05,maxAtr:8,instrument:"XAUUSD"
  });
  if(!result.ok)throw new Error("SPREAD_SENSITIVITY "+variant.name+" failed: "+result.status);
  spreadSensitivity.push({scenario:variant.name,options:variant,result,
    elapsedSeconds:Math.round((Date.now()-started)/1000)});
  console.log("SPREAD SENSITIVITY",variant.name,JSON.stringify(result.folds.map(f=>({
    fold:f.fold,trend:f.strategies.TREND_PULLBACK.mtf,breakout:f.strategies.BREAKOUT.mtf,
    diagnostics:f.mtfDiagnostics
  }))));
}
console.log("Running reward/risk sensitivity on development-only rolling folds...");
const rewardRiskSensitivity=[];
for(const rewardRisk of [0.75,1.0,1.25,1.5,2.0]){
  const started=Date.now();
  const result=runPredatorRollingDevelopmentFolds(bars,{
    foldCount:5,minScore:65,stopAtr:1,rewardRisk,maxHoldBars:60,
    slippagePerSide:0.05,commissionPerSide:0,
    maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
    instrument:"XAUUSD"
  });
  if(!result.ok)throw new Error("REWARD_RISK_SENSITIVITY "+rewardRisk+" failed: "+result.status);
  rewardRiskSensitivity.push({scenario:"RR_"+rewardRisk,result,
    elapsedSeconds:Math.round((Date.now()-started)/1000)});
  console.log("REWARD/RISK SENSITIVITY",rewardRisk,JSON.stringify(result.folds.map(f=>({
    fold:f.fold,trend:f.strategies.TREND_PULLBACK.mtf,
    breakout:f.strategies.BREAKOUT.mtf,
    diagnostics:f.mtfDiagnostics
  }))));
}
console.log("Running joint stop-distance / reward-risk grid on development-only rolling folds...");
const stopRewardGrid=[];
for(const stopAtr of [0.6,0.8,1.0,1.2,1.5]){
  for(const rewardRisk of [0.75,1.0,1.25,1.5,2.0]){
    const started=Date.now();
    const result=runPredatorRollingDevelopmentFolds(bars,{
      foldCount:5,minScore:65,stopAtr,rewardRisk,maxHoldBars:60,
      slippagePerSide:0.05,commissionPerSide:0,
      maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
      instrument:"XAUUSD"
    });
    if(!result.ok)throw new Error("STOP_RR_GRID "+stopAtr+"_"+rewardRisk+" failed: "+result.status);
    stopRewardGrid.push({scenario:"STOP_ATR_"+stopAtr+"_RR_"+rewardRisk,
      options:{stopAtr,rewardRisk},result,
      elapsedSeconds:Math.round((Date.now()-started)/1000)});
    console.log("STOP/RR GRID",stopAtr,rewardRisk,JSON.stringify(result.folds.map(f=>({
      fold:f.fold,trend:f.strategies.TREND_PULLBACK.mtf,
      breakout:f.strategies.BREAKOUT.mtf
    }))));
  }
}
console.log("Running focused breakout validation with UTC-hour diagnostics and cost stress...");
const breakoutFocus=[];
for(const cost of [
  {name:"BASE_COST",slippagePerSide:0.05,commissionPerSide:0},
  {name:"HIGH_COST",slippagePerSide:0.10,commissionPerSide:0.02}
]){
  const started=Date.now();
  const result=runPredatorRollingDevelopmentFolds(bars,{
    foldCount:5,minScore:65,stopAtr:1.5,rewardRisk:2.0,maxHoldBars:60,
    slippagePerSide:cost.slippagePerSide,commissionPerSide:cost.commissionPerSide,
    maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
    instrument:"XAUUSD"
  });
  if(!result.ok)throw new Error("BREAKOUT_FOCUS "+cost.name+" failed: "+result.status);
  breakoutFocus.push({scenario:cost.name,options:cost,result,
    elapsedSeconds:Math.round((Date.now()-started)/1000)});
  console.log("BREAKOUT FOCUS",cost.name,JSON.stringify(result.folds.map(f=>({
    fold:f.fold,breakout:f.strategies.BREAKOUT.mtf,
    hourly:f.mtfHourlyBreakdown?.BREAKOUT||[]
  }))));
}
console.log("Running one-time chronological confirmation on the previously unoptimized candidate...");
const finalCandidateHoldout=[];
for(const cost of [
  {name:"BASE_COST",slippagePerSide:0.05,commissionPerSide:0},
  {name:"HIGH_COST",slippagePerSide:0.10,commissionPerSide:0.02}
]){
  const started=Date.now();
  const result=runPredatorMtfFilteredWalkForward(bars,{
    minScore:65,stopAtr:1.5,rewardRisk:2.0,maxHoldBars:60,
    slippagePerSide:cost.slippagePerSide,commissionPerSide:cost.commissionPerSide,
    maxSpread:0.8,maxSpreadAtrRatio:0.25,minAtr:0.05,maxAtr:8,
    instrument:"XAUUSD"
  });
  if(!result.ok)throw new Error("FINAL_CANDIDATE_HOLDOUT "+cost.name+" failed: "+result.status);
  finalCandidateHoldout.push({scenario:cost.name,options:cost,result,
    elapsedSeconds:Math.round((Date.now()-started)/1000)});
  console.log("FINAL CANDIDATE HOLDOUT",cost.name,JSON.stringify({
    breakout:result.strategies.BREAKOUT,
    diagnostics:result.diagnostics
  }));
}
const manifest={
  schema:"TRADEPILOT_PREDATOR_HISTORICAL_BACKTEST_V1",
  source:"Dukascopy Bid/Ask M1 archive; not broker-specific execution data",
  archiveRows:rows.length,
  firstTimestamp:bars[0]?.time,lastTimestamp:bars.at(-1)?.time,
  scenarios:reports,
  mtfExperiment:mtfReport, 
  rollingDevelopment:rollingReport,
  spreadSensitivity,
  rewardRiskSensitivity,
  stopRewardGrid,
  breakoutFocus,
  finalCandidateHoldout
};
fs.writeFileSync(output,JSON.stringify(manifest,null,2));
console.log("REPORT_WRITTEN",output);
for(const report of reports){
  console.log("\nSCENARIO",report.scenario);
  for(const [strategy,data] of Object.entries(report.result.strategies)){
    console.log(strategy,JSON.stringify({development:data.development,holdout:data.holdout,evidence:data.evidence}));
  }
  console.log("DIAGNOSTICS",JSON.stringify(report.result.diagnostics));
}
