import test from "node:test";
import assert from "node:assert/strict";
import { updateOracleOutcomeMemory, readOracleRegimePerformance } from "../src/oracle-outcomes.js";

const anchor=1_800_000_000_000;
const forecast={
  dominantBias:"HAUSSIER",
  regimeContext:{dominant:"RANGE"},
  reference:{atrM5:1.2}
};

function makeDb({pending=[],existing=[],metrics=[]}={}) {
  const writes=[];
  return {
    writes,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() {
              if (sql.includes("FROM oracle_forecast_snapshots")) return {results:pending};
              if (sql.includes("SELECT horizon_minutes")) return {results:existing};
              if (sql.includes("GROUP BY model_version")) return {results:metrics};
              return {results:[]};
            },
            async run() { writes.push({sql,args}); return {meta:{changes:1}}; },
            async first() { return null; }
          };
        }
      };
    }
  };
}

test("Oracle outcomes resolve a matured horizon and preserve the forecast regime",async()=>{
  const db=makeDb({pending:[{
    forecast_id:"XAUUSD:1800000000000:oracle-core-v2",instrument:"XAUUSD",
    model_version:"oracle-core-v2",anchor_time_ms:anchor,anchor_price:200,
    payload_json:JSON.stringify(forecast)
  }]});
  const results=[{
    timeframe:"M5",ok:true,analysis:{dataQuality:{ok:true},candles:[
      {time:anchor+10*60_000,close:201}
    ]}
  }];
  const result=await updateOracleOutcomeMemory(db,results,"XAUUSD");
  assert.equal(result.available,true);
  assert.equal(result.evaluated,1);
  assert.equal(db.writes.length,1);
  assert.match(db.writes[0].sql,/INSERT OR IGNORE INTO oracle_forecast_outcomes/);
  assert.equal(db.writes[0].args[5],"RANGE");
  assert.equal(db.writes[0].args[6],"HAUSSIER");
  assert.equal(db.writes[0].args[7],"HAUSSIER");
});

test("Oracle regime performance labels small samples as insufficient",async()=>{
  const db=makeDb({metrics:[{
    model_version:"oracle-core-v2",horizon_minutes:15,dominant_regime:"TENDANCE",
    evaluated:8,correct:6,last_evaluated:"2026-12-02T10:00:00Z"
  }]});
  const result=await readOracleRegimePerformance(db,"XAUUSD");
  assert.equal(result.ok,true);
  assert.equal(result.groups[0].directionalAccuracy,75);
  assert.equal(result.groups[0].reliabilityLevel,"INSUFFISANT");
  assert.match(result.methodology,/Exactitude directionnelle uniquement/);
});
