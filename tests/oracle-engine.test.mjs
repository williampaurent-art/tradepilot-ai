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

test("Oracle fails closed when live data is missing",()=>{
  const result=buildOracleForecast({results,marketOpen:false,m5Forecast,dailyVision});
  assert.equal(result.status,"OBSERVATION_SEULEMENT");
  assert.equal(result.dominantBias,"NEUTRE");
  assert.ok(result.blockers.includes("Marché live non confirmé"));
  assert.equal(result.scenarios.every(x=>x.trigger===null),true);
});

test("Oracle snapshot is idempotent for a closed M5 anchor",async()=>{
  const calls=[];
  const db={prepare(sql){return{bind(...args){return{async run(){calls.push({sql,args});return{meta:{changes:1}};},async first(){return null;}};}};}};
  const forecast=buildOracleForecast({results,quote,marketOpen:true,calendar:{stale:true},m5Forecast,dailyVision,now:1800000000000});
  const result=await recordOracleSnapshot(db,forecast);
  assert.equal(result.recorded,true);
  assert.ok(calls[0].sql.includes("INSERT OR IGNORE"));
  assert.match(result.forecastId,/oracle-core-v1/);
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
