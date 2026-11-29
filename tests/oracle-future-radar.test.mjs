import test from "node:test";
import assert from "node:assert/strict";
import { buildOracleFutureRadar } from "../src/oracle-future-radar.js";

function candle(time,close,range=2){
  return {time,open:close-range*.2,high:close+range*.5,low:close-range*.5,close};
}
function frame(timeframe,interval,base,trend="HAUSSIER",range=2){
  const candles=Array.from({length:40},(_,i)=>candle(base+i*interval,2000+i*.1,range));
  return {timeframe,ok:true,analysis:{dataQuality:{ok:true},trend:{direction:trend},indicators:{atr14:range},candles}};
}
const base=1800000000000;
const results=[frame("M5",300000,base),frame("M15",900000,base),frame("H1",3600000,base),frame("H4",14400000,base)];
const quote={mid:2004,bid:2003.9,ask:2004.1,quoteAgeSeconds:2,marketState:"open"};
const vision={status:"SCENARIO_PROVISOIRE",bias:"HAUSSIER"};
const liquidity={pools:[
  {type:"BUY_SIDE_LIQUIDITY",price:2012,sourceTimeframes:["H1","H4"]},
  {type:"SELL_SIDE_LIQUIDITY",price:1995,sourceTimeframes:["M15"]}
]};

test("builds multi-horizon volatility envelopes and liquidity-aware path",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:liquidity,instrument:"BTCUSD",now:base});
  assert.equal(result.instrument,"BTCUSD");
  assert.equal(result.status,"SCENARIOS_CONDITIONNELS");
  assert.deepEqual(result.projectedRanges.map(x=>x.id),["15M","1H","4H","24H"]);
  assert.ok(result.projectedRanges.every(x=>x.range && x.range.low<2004 && x.range.high>2004));
  assert.equal(result.liquidityTargets.withBias.price,2012);
  assert.equal(result.liquidityTargets.againstBias.price,1995);
  assert.equal(result.liveTrading,false);
  assert.match(result.methodology,/ni des probabilités/);
});

test("fails closed when live quote or M5/M15 context is missing",()=>{
  const result=buildOracleFutureRadar({results:[frame("H1",3600000,base)],quote:null,marketOpen:null,dailyVision:vision});
  assert.equal(result.status,"OBSERVATION_SEULEMENT");
  assert.ok(result.blockers.some(x=>x.includes("M5")));
  assert.ok(result.blockers.some(x=>x.toLowerCase().includes("cotation live")));
  assert.equal(result.projectedRanges[0].range,null);
});

test("reports a closed-candle range break without claiming a prediction",()=>{
  const m5=frame("M5",300000,base);
  const prior=m5.analysis.candles.slice(0,-1);
  const upper=Math.max(...prior.map(x=>x.high));
  const last=m5.analysis.candles.at(-1);
  last.open=upper+.5;last.close=upper+1;last.high=upper+1.5;last.low=upper+.3;
  const result=buildOracleFutureRadar({results:[m5,frame("M15",900000,base),frame("H1",3600000,base),frame("H4",14400000,base)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.breakout.state,"CASSURE_EN_CLOTURE");
  assert.equal(result.breakout.direction,"HAUSSIER");
  assert.match(result.nextWatch,/ret(e|e)st|confirmation/i);
});
