import test from "node:test";
import assert from "node:assert/strict";
import { updateForecastMemory, readForecastPerformance } from "../src/forecast-memory.js";

const candle=(time,close)=>({time,open:close-0.1,high:close+0.2,low:close-0.2,close});
const results=(closes=[2000,2000.4,2000.8,2001])=>[{
  timeframe:"M5",ok:true,analysis:{
    dataQuality:{ok:true},
    candles:closes.map((p,i)=>candle(1_800_000_000_000+i*300_000,p))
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
            async all(){return {results:pending};},
            async first(){return {total:2,bullish:2,bearish:0,first_forecast:"2026-01-01",last_forecast:"2026-01-02"};}
          };
        }
      };
    }
  };
}

test("forecast memory records one directional forecast anchored to a closed M5 candle",async()=>{
  const DB=fakeDb();
  const result=await updateForecastMemory({DB},vision,results());
  assert.equal(result.available,true);
  assert.equal(result.recorded,true);
  assert.equal(result.predictedDirection,"HAUSSIER");
  assert.match(result.forecastId,/XAUUSD:/);
  assert.ok(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_forecasts")));
});

test("forecast memory does not store observation-only or missing candle forecasts",async()=>{
  const DB=fakeDb();
  const result=await updateForecastMemory({DB},{...vision,status:"OBSERVATION_SEULEMENT"},results());
  assert.equal(result.recorded,false);
  assert.equal(DB.calls.length,0);
  const missing=await updateForecastMemory({DB},vision,[]);
  assert.equal(missing.recorded,false);
});

test("matured forecasts are evaluated only after a future closed M5 candle",async()=>{
  const anchor=1_800_000_000_000+4*300_000;
  const DB=fakeDb({pending:[{
    forecast_id:"XAUUSD:test",anchor_time_ms:anchor,anchor_price:2000,
    neutral_threshold:0.15,predicted_direction:"HAUSSIER",horizon_minutes:15
  }]});
  const bars=[candle(anchor-4*300_000,2000),candle(anchor,2000.1),candle(anchor+15*60_000,2001)];
  const result=await updateForecastMemory({DB},{...vision,status:"OBSERVATION_SEULEMENT"},[{
    timeframe:"M5",ok:true,analysis:{dataQuality:{ok:true},candles:bars}
  }]);
  assert.equal(result.evaluated,1);
  assert.ok(DB.calls.some(x=>x.sql.includes("INSERT OR IGNORE INTO market_vision_outcomes")));
});

test("performance endpoint clearly reports empty samples and methodology",async()=>{
  const result=await readForecastPerformance({DB:fakeDb()});
  assert.equal(result.ok,true);
  assert.equal(result.forecasts.total,2);
  assert.equal(result.horizons["15"].directionalAccuracy,null);
  assert.match(result.methodology,/Exactitude directionnelle uniquement/);
});

test("missing D1 binding fails closed without throwing",async()=>{
  const result=await updateForecastMemory({},vision,results());
  assert.equal(result.available,false);
  assert.equal(result.reason,"D1_BINDING_UNAVAILABLE");
});
