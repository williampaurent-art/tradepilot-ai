import test from "node:test";
import assert from "node:assert/strict";
import { updateForecastMemory, readForecastPerformance, readForecastLearningProfile, buildScenarioScoreCalibration } from "../src/forecast-memory.js";

const candle=(time,close)=>({time,open:close-0.1,high:close+0.2,low:close-0.2,close});
const baseTime=1_800_000_000_000;
const results=(closes=[2000,2000.4,2000.8,2001])=>[{
  timeframe:"M5",ok:true,analysis:{
    dataQuality:{ok:true},
    candles:closes.map((p,i)=>candle(baseTime+i*300_000,p))
  }
}];
const vision={version:"daily-market-vision-v1",status:"SCENARIO_PROVISOIRE",scenarios:[
  {id:"HAUSSE",direction:"HAUSSIER",score:55},
  {id:"CONSOLIDATION",direction:"NEUTRE",score:25},
  {id:"BAISSE",direction:"BAISSIER",score:20}
]};

function fakeDb({pending=[]}={}) {
  const calls=[];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run(){calls.push({sql,args});return {meta:{changes:1}};},
            async all(){
              calls.push({sql,args,kind:"all"});
              if(sql.includes("GROUP BY horizon_minutes")) return {results:[{
                horizon_minutes:15,evaluated:10,correct:6,actual_bullish:4,actual_bearish:3,actual_neutral:3,
                average_absolute_move:1.25,last_evaluated:"2026-01-02"
              }]};
              return {results:pending};
            },
            async first(){return {total:2,bullish:1,bearish:0,neutral:1,first_forecast:"2026-01-01",last_forecast:"2026-01-02"};}
          };
        }
      };
    }
  };
}

test("records a directional forecast anchored to a closed M5 candle",async()=>{
  const DB=fakeDb();
  const result=await updateForecastMemory({DB},vision,results(),"XAUUSD",{version:"m5-forecast-v1",status:"PAS_D_AVANTAGE_NET",agents:[{name:"Trend & régime",score:24,available:true,evidence:["M5 hausse"]},{name:"Volatilité & ATR",score:0,available:true}]});
  assert.equal(result.available,true);
  assert.equal(result.recorded,true);
  assert.equal(result.predictedDirection,"HAUSSIER");
  assert.match(result.forecastId,/XAUUSD:/);
  assert.ok(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_forecasts")));
  assert.equal(result.agentVotesRecorded,1);
  assert.ok(DB.calls.some(x=>x.sql.includes("market_vision_agent_snapshots")));
});

test("records neutral daily scenarios instead of discarding them",async()=>{
  const DB=fakeDb();
  const neutral={...vision,status:"SCENARIO_A_CONSTRUIRE",scenarios:[
    {id:"CONSOLIDATION",direction:"NEUTRE",score:45},
    {id:"HAUSSE",direction:"HAUSSIER",score:30},
    {id:"BAISSE",direction:"BAISSIER",score:25}
  ]};
  const result=await updateForecastMemory({DB},neutral,results());
  assert.equal(result.recorded,true);
  assert.equal(result.predictedDirection,"NEUTRE");
  assert.ok(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_forecasts")));
});

test("does not store observation-only or missing-candle forecasts",async()=>{
  const DB=fakeDb();
  const result=await updateForecastMemory({DB},{...vision,status:"OBSERVATION_SEULEMENT"},results());
  assert.equal(result.recorded,false);
  assert.equal(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_forecasts")),false);
  const missing=await updateForecastMemory({DB},vision,[]);
  assert.equal(missing.recorded,false);
  assert.equal(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_forecasts")),false);
});

test("evaluates matured forecasts at 15m, 60m and 4h and scores every scenario",async()=>{
  const anchor=baseTime+4*300_000;
  const bars=Array.from({length:55},(_,i)=>candle(anchor-4*300_000+i*300_000,2000+i*0.025));
  const pending=[15,60,240,1440].map(horizon=>({
    forecast_id:"XAUUSD:test",anchor_time_ms:anchor,anchor_price:2000,
    neutral_threshold:0.15,predicted_direction:"HAUSSIER",
    scenarios_json:JSON.stringify(vision.scenarios),votes_json:JSON.stringify([{name:"Trend & régime",direction:"HAUSSIER",score:24}]),horizon_minutes:horizon
  }));
  const h1Bars=Array.from({length:30},(_,i)=>candle(anchor-3_600_000+i*3_600_000,2000+i*0.5));
  const DB=fakeDb({pending});
  const result=await updateForecastMemory({DB},{...vision,status:"OBSERVATION_SEULEMENT"},[{
    timeframe:"M5",ok:true,analysis:{dataQuality:{ok:true},candles:bars}
  },{
    timeframe:"H1",ok:true,analysis:{dataQuality:{ok:true},candles:h1Bars}
  }]);
  assert.equal(result.evaluated,4);
  const pendingQuery=DB.calls.find(x=>x.sql.includes("LEFT JOIN market_vision_forecast_expirations"));
  assert.match(pendingQuery.sql,/f\.anchor_time_ms >= \?/);
  assert.equal(pendingQuery.args[1],pendingQuery.args[0]-26*60*60*1000);
  const inserts=DB.calls.filter(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_horizon_outcomes"));
  assert.equal(inserts.length,4);
  assert.ok(inserts.some(x=>x.args[2]===1440));
  const agentInserts=DB.calls.filter(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_agent_outcomes"));
  assert.equal(agentInserts.length,4);
  const scenarioJson=inserts[0].args[10];
  assert.equal(JSON.parse(scenarioJson).length,3);
});

test("does not score an outcome when the first available candle is too late",async()=>{
  const anchor=baseTime;
  const pending=[{
    forecast_id:"XAUUSD:late",anchor_time_ms:anchor,anchor_price:2000,
    neutral_threshold:0.15,predicted_direction:"HAUSSIER",
    scenarios_json:JSON.stringify(vision.scenarios),votes_json:"[]",horizon_minutes:15
  }];
  // Target is anchor + 15m. The first available close is anchor + 25m:
  // a 10m delay, greater than the M5 observation tolerance of 5m.
  const bars=[
    candle(anchor+20*60_000,2001),
    candle(anchor+25*60_000,2002)
  ];
  const DB=fakeDb({pending});
  const result=await updateForecastMemory({DB},{...vision,status:"OBSERVATION_SEULEMENT"},[{
    timeframe:"M5",ok:true,analysis:{dataQuality:{ok:true},candles:bars}
  }]);
  assert.equal(result.evaluated,0);
  assert.equal(result.expired,1);
  assert.equal(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_horizon_outcomes")),false);
  const expiry=DB.calls.find(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_forecast_expirations"));
  assert.ok(expiry);
  assert.equal(expiry.args[3],"OBSERVATION_WINDOW_MISSED");
});

test("performance reports neutral counts and four-hour sample",async()=>{
  const DB=fakeDb();
  const result=await readForecastPerformance({DB});
  assert.equal(result.ok,true);
  assert.equal(result.forecasts.total,2);
  assert.equal(result.forecasts.neutral,1);
  assert.equal(result.horizons["240"].directionalAccuracy,null);
  assert.equal(result.horizons["1440"].directionalAccuracy,null);
  assert.equal(result.horizons["15"].reliabilityLevel,"ECHANTILLON_INSUFFISANT");
  assert.equal(result.horizons["15"].reliabilityLabel,"Données insuffisantes (<30)");
  assert.equal(result.horizons["15"].baseline.alwaysNeutralAccuracy,30);
  assert.equal(result.horizons["15"].baseline.hindsightMajorityAccuracy,40);
  assert.equal(result.horizons["15"].skillVsAlwaysNeutral,30);
  assert.equal(result.horizons["15"].skillVsHindsightMajority,20);
  assert.equal(result.horizons["15"].baseline.sampleSize,10);
  assert.match(result.horizons["15"].baseline.interpretation,/pas une stratégie prédictive/);
  assert.equal(result.learningStatus.minimumProvisionalSample,30);
  assert.equal(result.learningStatus.minimumValidatedSample,100);
  assert.equal(result.learningStatus.validatedHorizons,0);
  assert.match(result.methodology,/première clôture H1/);
});

test("bootstraps the forecast-expiration D1 table before pending outcome queries",async()=>{
  const DB=fakeDb();
  const result=await updateForecastMemory({DB},vision,results(),"BTCUSD");
  assert.equal(result.available,true);
  const createIndex=DB.calls.findIndex(x=>x.sql.includes("CREATE TABLE IF NOT EXISTS market_vision_forecast_expirations"));
  const pendingQuery=DB.calls.findIndex(x=>x.sql.includes("LEFT JOIN market_vision_forecast_expirations"));
  assert.ok(createIndex>=0,"expiration table must be created idempotently");
  assert.ok(DB.calls.some(x=>x.sql.includes("CREATE INDEX IF NOT EXISTS idx_market_vision_forecast_expirations_lookup")));
  assert.ok(pendingQuery>createIndex,"schema must exist before pending forecast query");
});


test("does not repeat D1 pending scans for the same closed M5 candle",async()=>{
  const DB=fakeDb();
  const first=await updateForecastMemory({DB},vision,results(),"XAUUSD");
  const second=await updateForecastMemory({DB},vision,results(),"XAUUSD");
  assert.equal(first.available,true);
  assert.equal(second.available,true);
  assert.equal(second.evaluationSkipped,"SAME_CLOSED_M5");
  assert.equal(DB.calls.filter(x=>x.sql.includes("LEFT JOIN market_vision_forecast_expirations")).length,1);
});

test("missing D1 binding fails closed without throwing",async()=>{
  const result=await updateForecastMemory({},vision,results());
  assert.equal(result.available,false);
  assert.equal(result.reason,"D1_BINDING_UNAVAILABLE");
});


test("rolling learning profile is instrument-scoped and waits for 30 outcomes", async()=>{
  const DB={
    prepare(sql){
      assert.match(sql,/WHERE f\.instrument=\?/);
      assert.match(sql,/rn<=200/);
      assert.match(sql,/sample_bucket/);
      assert.match(sql,/bucket_rank=1/);
      assert.match(sql,/o\.horizon_minutes>0/);
      return {bind(instrument){assert.equal(instrument,"BTCUSD");return {async all(){return {results:[
        {agent_name:"Trend & régime",horizon_minutes:15,evaluated:29,correct:23},
        {agent_name:"Momentum RSI",horizon_minutes:15,evaluated:40,correct:30}
      ]};}};}};
    }
  };
  const profile=await readForecastLearningProfile({DB},"BTCUSD");
  assert.equal(profile.available,true);
  const trend=profile.agents.find(x=>x.name==="Trend & régime");
  const momentum=profile.agents.find(x=>x.name==="Momentum RSI");
  assert.equal(trend.eligible,false);
  assert.equal(trend.weight,1);
  assert.equal(momentum.eligible,true);
  assert.equal(momentum.accuracy,75);
  assert.equal(momentum.smoothedAccuracy,70);
  assert.equal(momentum.weight,1.15);
  assert.match(profile.sampling,/non chevauchants/);
  assert.match(profile.smoothing,/10 pseudo-observations/);
});


test("scenario score calibration reports observed historical hit rates, not live probabilities",()=>{
  const rows=[
    ...Array.from({length:40},(_,i)=>({
      horizon_minutes:15,predicted_direction:"HAUSSIER",
      actual_direction:i<28?"HAUSSIER":"BAISSIER",
      scenarios_json:JSON.stringify([{direction:"HAUSSIER",score:75},{direction:"BAISSIER",score:15},{direction:"NEUTRE",score:10}])
    })),
    {horizon_minutes:15,predicted_direction:"BAISSIER",actual_direction:"BAISSIER",
      scenarios_json:JSON.stringify([{direction:"BAISSIER",score:55},{direction:"HAUSSIER",score:30},{direction:"NEUTRE",score:15}])},
    {horizon_minutes:60,predicted_direction:"NEUTRE",actual_direction:"NEUTRE",
      scenarios_json:JSON.stringify([{direction:"NEUTRE",score:95},{direction:"HAUSSIER",score:3},{direction:"BAISSIER",score:2}])}
  ];
  const result=buildScenarioScoreCalibration(rows);
  const band75=result.horizons["15"].find(x=>x.scoreBand==="70–79");
  const band55=result.horizons["15"].find(x=>x.scoreBand==="50–59");
  const band95=result.horizons["60"].find(x=>x.scoreBand==="90–100");
  assert.equal(band75.observations,40);
  assert.equal(band75.correct,28);
  assert.equal(band75.observedAccuracy,70);
  assert.ok(band75.confidence95.low<70&&band75.confidence95.high>70);
  assert.equal(band75.usableForCalibration,false);
  assert.equal(band55.observedAccuracy,100);
  assert.equal(band95.observedAccuracy,100);
  assert.equal(result.horizons["240"].every(x=>x.observations===0),true);
  assert.match(result.method,/ne modifient pas les scores live/);
});
