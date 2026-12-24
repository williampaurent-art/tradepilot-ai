import test from "node:test";
import assert from "node:assert/strict";
import { forecastNextM5 } from "../src/m5-forecast-engine.js";

function healthyFrames() {
  return ["M1","M5","M15","H1","H4","D1"].map(timeframe => ({
    timeframe, ok:true, analysis:{
      dataQuality:{ok:true}, trend:{direction:"HAUSSIER"},
      structure:{}, liquidity:{}, reversalSignals:{},
      volatility:{status:"NORMAL"},
      indicators:{
        rsi14:50, macd:{histogram:0,previousHistogram:0},
        plusDI:10, minusDI:10, price:100,
        bollinger:{lower:90,upper:110}, stochastic:{k:50}, atr14:1
      },
      candles:[{time:Date.parse("2026-12-01T12:00:00Z"),open:100,high:101,low:99,close:100}]
    }
  }));
}

const quote={mid:100,bid:99.9,ask:100.1,quoteAgeSeconds:1};
const calendar={riskLevel:"FAIBLE",stale:false};
const now=Date.parse("2026-12-01T12:02:00Z");

test("historical learning does not alter M5 agent scores below 30 matured outcomes",()=>{
  const result=forecastNextM5({
    results:healthyFrames(),quote,marketOpen:true,calendar,now,
    learningProfile:{available:true,instrument:"XAUUSD",agents:[
      {name:"Trend & régime",horizonMinutes:15,evaluated:29,accuracy:80,weight:1.15,eligible:false}
    ]}
  });
  const trend=result.agents.find(agent=>agent.name==="Trend & régime");
  assert.equal(trend.learning,undefined);
  assert.equal(result.learning.status,"COLLECTE_INSUFFISANTE");
  assert.equal(result.learning.adjustments.length,0);
});

test("historical learning applies a bounded weight only after 100 outcomes with a significant edge",()=>{
  const baseline=forecastNextM5({results:healthyFrames(),quote,marketOpen:true,calendar,now});
  const result=forecastNextM5({
    results:healthyFrames(),quote,marketOpen:true,calendar,now,
    learningProfile:{available:true,instrument:"XAUUSD",agents:[
      {name:"Trend & régime",horizonMinutes:15,evaluated:100,accuracy:70,weight:1.15,eligible:true,reliabilityLevel:"VALIDATION_STATISTIQUE",confidence95:{low:60,high:78},edge:"POSITIF"}
    ]}
  });
  const original=baseline.agents.find(agent=>agent.name==="Trend & régime");
  const adjusted=result.agents.find(agent=>agent.name==="Trend & régime");
  assert.equal(adjusted.learning.evaluated,100);
  assert.equal(adjusted.learning.weight,1.15);
  assert.ok(adjusted.score>original.score);
  assert.equal(result.learning.status,"ADAPTATION_ACTIVE");
  assert.equal(result.learning.adjustments.length,1);
});

test("high-looking agent accuracy is ignored before the statistical sample threshold",()=>{
  const baseline=forecastNextM5({results:healthyFrames(),quote,marketOpen:true,calendar,now});
  const result=forecastNextM5({
    results:healthyFrames(),quote,marketOpen:true,calendar,now,
    learningProfile:{available:true,instrument:"XAUUSD",agents:[
      {name:"Trend & régime",horizonMinutes:15,evaluated:99,accuracy:85,weight:1.15,eligible:false}
    ]}
  });
  const original=baseline.agents.find(agent=>agent.name==="Trend & régime");
  const adjusted=result.agents.find(agent=>agent.name==="Trend & régime");
  assert.equal(adjusted.learning,undefined);
  assert.equal(adjusted.score,original.score);
  assert.equal(result.learning.adjustments.length,0);
});
