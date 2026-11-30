import test from "node:test";
import assert from "node:assert/strict";
import { buildLiquidityMap } from "../src/liquidity-engine.js";

function candle(time,open,high,low,close){return{time,open,high,low,close};}
function frame(timeframe,candles){
  return{timeframe,ok:true,analysis:{dataQuality:{ok:true},indicators:{atr14:1},
    structure:{bos:null,choch:null},candles}};
}
const base=Array.from({length:30},(_,i)=>candle(1800000000000+i*300000,100,101,99,100));
const results=["M5","M15","H1"].map(tf=>frame(tf,base));

test("liquidity map detects clustered confirmed highs and lows",()=>{
  const bars=[...base];
  // Deliberately reverse price order vs time order inside the same cluster.
  bars[10]=candle(bars[10].time,100,103.05,99,101);
  bars[15]=candle(bars[15].time,100,103,99,101);
  bars[20]=candle(bars[20].time,100,101,97,99);
  bars[24]=candle(bars[24].time,100,101,97.05,99);
  const result=buildLiquidityMap({results:["M5","M15","H1"].map(tf=>frame(tf,bars)),marketOpen:false});
  assert.ok(result.pools.some(x=>x.type==="BUY_SIDE_LIQUIDITY"));
  assert.ok(result.pools.some(x=>x.type==="SELL_SIDE_LIQUIDITY"));
  const highPool=result.pools.find(x=>x.type==="BUY_SIDE_LIQUIDITY");
  assert.equal(highPool.firstSeen,bars[10].time);
  assert.equal(highPool.lastSeen,bars[15].time);
  assert.equal(result.liveTrading,false);
});

test("sell-side sweep with reclaim is observed as bullish reversal candidate",()=>{
  const bars=[...base];
  bars[26]=candle(bars[26].time,100,101,98,100);
  bars[27]=candle(bars[27].time,100,101,98.6,100);
  bars[28]=candle(bars[28].time,100,101,98.7,100);
  bars[29]=candle(bars[29].time,100,101,97.5,100.8);
  const result=buildLiquidityMap({results:["M5","M15","H1"].map(tf=>frame(tf,bars)),marketOpen:false});
  assert.ok(result.recentSweeps.some(x=>x.type==="SELL_SIDE_SWEEP"));
  assert.equal(result.reversalHunter.direction,"HAUSSIER");
  assert.notEqual(result.reversalHunter.stage,"CHOCH_BOS_CONFIRME");
});

test("missing live quote keeps the liquidity map observational",()=>{
  const result=buildLiquidityMap({results,marketOpen:false});
  assert.equal(result.priceSource,"LAST_CLOSED_M5");
  assert.ok(result.blockers.includes("Cotation live non confirmée : carte en observation"));
  assert.equal(result.execution,"SIGNALS ONLY · NO REAL ORDERS");
});

test("liquidity map preserves the selected instrument label",()=>{
  const result=buildLiquidityMap({results,quote:{mid:100,bid:99.9,ask:100.1,quoteAgeSeconds:1,marketState:"open"},marketOpen:true,instrument:"BTCUSD"});
  assert.equal(result.instrument,"BTCUSD");
});
