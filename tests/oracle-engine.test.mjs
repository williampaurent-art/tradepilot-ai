import test from "node:test";
import assert from "node:assert/strict";
import { buildOracleForecast, recordOracleSnapshot, readLatestOracleForecast } from "../src/oracle-engine.js";

const candle=(time,close)=>({time,open:close-.2,high:close+.4,low:close-.4,close});
function frame(timeframe,base,trend="HAUSSIER"){
  return {timeframe,ok:true,analysis:{
    dataQuality:{ok:true},trend:{direction:trend},regime:{regime:"TREND"},
    indicators:{atr14:2},candles:Array.from({length:30},(_,i)=>candle(base+i*300000,2000+i*.1))
  }};
}
const results=[frame("M1",1800000000000),frame("M5",1800000000000),frame("M15",1800000000000),
  frame("H1",1800000000000),frame("H4",1800000000000),frame("D1",1800000000000)];
const quote={mid:2003,bid:2002.9,ask:2003.1,quoteAgeSeconds:2};
const m5Forecast={agents:Array.from({length:12},(_,i)=>({name:"Agent "+i,score:i<8?30:-20,available:true,evidence:["preuve"]}))};
const dailyVision={scenarios:[
  {direction:"HAUSSIER",score:60},{direction:"BAISSIER",score:25},{direction:"NEUTRE",score:15}
],evidence:["contexte H1"]};
const liquidityMap={nearestBuySide:{price:2010},nearestSellSide:{price:1990},
  reversalHunter:{direction:"HAUSSIER",stage:"REINTEGRATION_AVEC_DISPLACEMENT",score:72,structureConfirmations:["M5"]}};

test("Oracle builds three conditional scenarios with no probability claims",()=>{
  const result=buildOracleForecast({results,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,liquidityMap,now:1800000000000});
  assert.equal(result.status,"SCENARIOS_CONDITIONNELS");
  assert.equal(result.scenarios.length,3);
  assert.equal(result.dominantBias,"HAUSSIER");
  assert.equal(result.agentCoverage.available,12);
  assert.match(result.scenarioMethodology,/pas une probabilité calibrée/);
  assert.equal(result.liveTrading,false);
  assert.equal(result.reference.anchorPrice,2002.9);
  assert.equal(result.liquidityContext.nearestBuySide,2010);
  assert.equal(result.liquidityContext.reversalDirection,"HAUSSIER");
});



test("Oracle rejects distant H1 extremes as near-term targets and falls back to a reachable M5 level",()=>{
  const distorted=results.map(row=>row.timeframe==="H1"
    ? {...row,analysis:{...row.analysis,candles:Array.from({length:30},(_,i)=>candle(1800000000000+i*3600000,1900+i*.1))}}
    : row);
  const result=buildOracleForecast({results:distorted,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  const bearish=result.scenarios.find(x=>x.direction==="BAISSIER");
  assert.equal(bearish.targetSource,"M5");
  assert.equal(bearish.targetPrice,2000.6);
  assert.ok(bearish.targetDistanceAtr<=4);
  assert.notEqual(bearish.targetPrice,1900.1);
});

test("Oracle reports transparent per-timeframe quality scores and reasons",()=>{
  const result=buildOracleForecast({results,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  assert.equal(result.dataQuality.status,"FIABLE");
  assert.equal(result.dataQuality.score,100);
  assert.equal(result.dataQuality.timeframes.length,6);
  assert.ok(result.dataQuality.timeframes.every(frame=>frame.status==="FIABLE"&&frame.score===100));
  assert.match(result.dataQuality.methodology,/ne mesure ni la direction/);
});

test("Oracle marks malformed candles and unordered timestamps as insufficient quality",()=>{
  const damaged=results.map(row=>row.timeframe==="M5"?{...row,analysis:{...row.analysis,candles:[
    candle(1800000000000,2000),candle(1800000000000,2001),{...candle(1800000300000,2002),high:1900}
  ]}}:row);
  const result=buildOracleForecast({results:damaged,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  const m5Quality=result.dataQuality.timeframes.find(frame=>frame.timeframe==="M5");
  assert.equal(m5Quality.status,"INSUFFISANT");
  assert.equal(m5Quality.checks.validOhlc,false);
  assert.equal(m5Quality.checks.orderedTimestamps,false);
  assert.ok(m5Quality.reasons.length>=2);
  assert.equal(result.liveTrading,false);
});

test("Oracle fails closed when live data is missing",()=>{
  const result=buildOracleForecast({results,marketOpen:false,m5Forecast,dailyVision});
  assert.equal(result.status,"OBSERVATION_SEULEMENT");
  assert.equal(result.dominantBias,"NEUTRE");
  assert.ok(result.blockers.includes("Marché live non confirmé"));
  assert.equal(result.scenarios.every(x=>x.trigger===null),true);
});


test("Oracle scenario ranking adapts to a dominant range without inventing a directional probability",()=>{
  const rangeResults=results.map(row=>({...row,analysis:{...row.analysis,regime:{regime:"RANGE",phase:"MILIEU_RANGE"}}}));
  const result=buildOracleForecast({results:rangeResults,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  assert.equal(result.regimeContext.dominant,"RANGE");
  assert.equal(result.regimeContext.counts.RANGE,5);
  const neutral=result.scenarios.find(x=>x.direction==="NEUTRE");
  const bullish=result.scenarios.find(x=>x.direction==="HAUSSIER");
  assert.equal(neutral.regimeFit.adjustment,7);
  assert.equal(bullish.regimeFit.adjustment,-4);
  assert.equal(neutral.regimeFit.label,"Mieux adapté au régime");
  assert.match(result.scenarioMethodology,/ajustement borné/);
  assert.equal(result.liveTrading,false);
});

test("Oracle gives a bounded preference to a confirmed breakout and penalizes the failed breakout direction",()=>{
  const breakoutResults=results.map(row=>({...row,analysis:{...row.analysis,regime:{
    regime:"TENDANCE",phase:"CASSURE_HAUSSIERE",
    breakoutState:row.timeframe==="M5"?"CONFIRMEE":"AUCUNE",
    breakoutDirection:row.timeframe==="M5"?"HAUSSIER":"NEUTRE"
  }}}));
  const result=buildOracleForecast({results:breakoutResults,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  const bullish=result.scenarios.find(x=>x.direction==="HAUSSIER");
  const bearish=result.scenarios.find(x=>x.direction==="BAISSIER");
  assert.equal(result.regimeContext.breakoutDirection,"HAUSSIER");
  assert.equal(result.regimeContext.breakoutTimeframes.includes("M5"),true);
  assert.equal(bullish.regimeFit.adjustment,12);
  assert.equal(bearish.regimeFit.adjustment,-12);
});

test("Oracle treats mixed regime coverage as neutral and keeps its ranking adjustment at zero",()=>{
  const mixed=results.map((row,index)=>({...row,analysis:{...row.analysis,regime:{
    regime:index<2?"RANGE":index<4?"TENDANCE":"TRANSITION"
  }}}));
  const result=buildOracleForecast({results:mixed,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  assert.equal(result.regimeContext.dominant,"MIXTE");
  assert.ok(result.scenarios.every(x=>x.regimeFit.adjustment===0));
});

test("Oracle snapshot is idempotent for a closed M5 anchor",async()=>{
  const calls=[];
  const db={prepare(sql){return{bind(...args){return{async run(){calls.push({sql,args});return{meta:{changes:1}};},async first(){return null;}};}};}};
  const forecast=buildOracleForecast({results,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  const result=await recordOracleSnapshot(db,forecast);
  assert.equal(result.recorded,true);
  assert.ok(calls[0].sql.includes("INSERT OR IGNORE"));
  assert.match(result.forecastId,/oracle-core-v2/);
});

test("Oracle latest read returns empty safely",async()=>{
  const db={prepare(){return{async first(){return null;}};}};
  const result=await readLatestOracleForecast(db);
  assert.equal(result.ok,true);
  assert.equal(result.forecast,null);
});

test("Oracle exposes a multi-horizon conflict instead of hiding opposing trends",()=>{
  const mixed=[frame("M1",1800000000000,"HAUSSIER"),frame("M5",1800000000000,"HAUSSIER"),
    frame("M15",1800000000000,"HAUSSIER"),frame("H1",1800000000000,"BAISSIER"),
    frame("H4",1800000000000,"BAISSIER"),frame("D1",1800000000000,"BAISSIER")];
  const result=buildOracleForecast({results:mixed,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  assert.equal(result.decisionMatrix.mode,"CONFLIT_MULTI_HORIZON");
  assert.equal(result.decisionMatrix.operationalBias,"NEUTRE");
  assert.ok(result.decisionMatrix.conflicts.length>=1);
  assert.match(result.decisionMatrix.interpretation,/se contredisent/);
});
test("Oracle reports aligned horizons when all available trends agree",()=>{
  const result=buildOracleForecast({results,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  assert.equal(result.decisionMatrix.mode,"ALIGNEMENT_MULTI_HORIZON");
  assert.equal(result.decisionMatrix.operationalBias,"HAUSSIER");
});
