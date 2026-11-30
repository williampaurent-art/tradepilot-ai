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

test("detects an early bullish acceleration before the range breakout",()=>{
  const m5=frame("M5",300000,base);
  const candles=m5.analysis.candles;
  candles.splice(-3,3,
    {time:base+41*300000,open:2000,high:2001.6,low:1999.2,close:2001.4},
    {time:base+42*300000,open:2001.4,high:2003,low:2000.6,close:2002.8},
    {time:base+43*300000,open:2002.8,high:2004.4,low:2002,close:2004.2}
  );
  const rows=[m5,frame("M15",900000,base),frame("H1",3600000,base),frame("H4",14400000,base)];
  const result=buildOracleFutureRadar({results:rows,quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.momentumRadar.status,"ACCELERATION_PRECOCE");
  assert.equal(result.momentumRadar.direction,"HAUSSIER");
  assert.equal(result.momentumRadar.breakout,false);
  assert.match(result.nextWatch,/avant cassure confirmée/i);
});

test("does not label a large candle as directional momentum without follow-through",()=>{
  const m5=frame("M5",300000,base);
  const last=m5.analysis.candles.at(-1);
  last.open=2004;last.low=2003;last.high=2010;last.close=2004.2;
  const result=buildOracleFutureRadar({results:[m5,frame("M15",900000,base),frame("H1",3600000,base),frame("H4",14400000,base)],quote,marketOpen:true,dailyVision:vision});
  assert.notEqual(result.momentumRadar.status,"ACCELERATION_PRECOCE");
  assert.equal(result.momentumRadar.direction,"NEUTRE");
});

test("fails closed for early momentum when closed-candle history is too short",()=>{
  const m5=frame("M5",300000,base);
  m5.analysis.candles=m5.analysis.candles.slice(-10);
  const result=buildOracleFutureRadar({results:[m5,frame("M15",900000,base),frame("H1",3600000,base),frame("H4",14400000,base)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.momentumRadar.status,"DONNEES_INSUFFISANTES");
  assert.equal(result.momentumRadar.direction,"NEUTRE");
});

test("marks an early M5 impulse as countertrend when M15 or H1 disagrees",()=>{
  const m5=frame("M5",300000,base);
  const candles=m5.analysis.candles;
  candles.splice(-3,3,
    {time:base+41*300000,open:2000,high:2001.6,low:1999.2,close:2001.4},
    {time:base+42*300000,open:2001.4,high:2003,low:2000.6,close:2002.8},
    {time:base+43*300000,open:2002.8,high:2004.4,low:2002,close:2004.2}
  );
  const rows=[m5,frame("M15",900000,base,"BAISSIER"),frame("H1",3600000,base,"HAUSSIER"),frame("H4",14400000,base)];
  const result=buildOracleFutureRadar({results:rows,quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.momentumRadar.status,"ACCELERATION_PRECOCE");
  assert.equal(result.momentumRadar.direction,"HAUSSIER");
  assert.equal(result.momentumRadar.context.status,"CONFLIT_MULTI_HORIZON");
  assert.deepEqual(result.momentumRadar.context.opposedTimeframes,["M15"]);
  assert.match(result.nextWatch,/contre-tendance/i);
});

test("shows full higher-timeframe alignment when M15 and H1 support early momentum",()=>{
  const m5=frame("M5",300000,base);
  m5.analysis.candles.splice(-3,3,
    {time:base+41*300000,open:2000,high:2001.6,low:1999.2,close:2001.4},
    {time:base+42*300000,open:2001.4,high:2003,low:2000.6,close:2002.8},
    {time:base+43*300000,open:2002.8,high:2004.4,low:2002,close:2004.2}
  );
  const result=buildOracleFutureRadar({results:[m5,frame("M15",900000,base,"HAUSSIER"),frame("H1",3600000,base,"HAUSSIER"),frame("H4",14400000,base)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.momentumRadar.context.status,"ALIGNE_M15_H1");
  assert.deepEqual(result.momentumRadar.context.alignedTimeframes,["M15","H1"]);
});


test("detects an early bullish RSI/MACD divergence without confirming a reversal",()=>{
  const m5=frame("M5",300000,base);
  m5.analysis.structure={bullishDivergence:true,bearishDivergence:false,bullishMacdDivergence:true,bearishMacdDivergence:false,choch:"AUCUN",bos:"AUCUN"};
  const result=buildOracleFutureRadar({results:[m5,frame("M15",900000,base,"HAUSSIER"),frame("H1",3600000,base,"HAUSSIER"),frame("H4",14400000,base)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.exhaustionRadar.status,"DIVERGENCE_HAUSSIERE_PRECOCE");
  assert.equal(result.exhaustionRadar.direction,"HAUSSIER");
  assert.equal(result.exhaustionRadar.divergenceCount,2);
  assert.equal(result.exhaustionRadar.structureConfirmed,false);
  assert.match(result.exhaustionRadar.interpretation,/pas un retournement confirmé/i);
});

test("detects bearish divergence and flags higher-timeframe conflict",()=>{
  const m5=frame("M5",300000,base);
  m5.analysis.structure={bullishDivergence:false,bearishDivergence:true,bullishMacdDivergence:false,bearishMacdDivergence:true,choch:"AUCUN",bos:"AUCUN"};
  const result=buildOracleFutureRadar({results:[m5,frame("M15",900000,base,"HAUSSIER"),frame("H1",3600000,base,"HAUSSIER"),frame("H4",14400000,base)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.exhaustionRadar.status,"DIVERGENCE_BAISSIERE_PRECOCE");
  assert.equal(result.exhaustionRadar.direction,"BAISSIER");
  assert.equal(result.exhaustionRadar.higherTimeframeConflict,true);
  assert.equal(result.exhaustionRadar.structureConfirmed,false);
});

test("does not invent divergence when pivot evidence is unavailable",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.exhaustionRadar.status,"AUCUN_ESSOUFFLEMENT_CONVERGENT");
  assert.equal(result.exhaustionRadar.direction,"NEUTRE");
  assert.equal(result.exhaustionRadar.divergenceCount,0);
});


test("prioritizes a fresh sell-side sweep reclaim as an early bullish reversal watch",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:{reversalHunter:{
    direction:"HAUSSIER",stage:"REINTEGRATION_AVEC_DISPLACEMENT",score:78,
    event:{type:"SELL_SIDE_SWEEP",timeframe:"M5",level:1998,candleTime:base+39*300000,reclaimConfirmed:true,displacement:true,followThroughConfirmed:false},
    structureConfirmations:[]
  }},now:base+40*300000});
  assert.equal(result.sweepReversalRadar.status,"SWEEP_REINTEGRE_A_CONFIRMER");
  assert.equal(result.sweepReversalRadar.direction,"HAUSSIER");
  assert.equal(result.sweepReversalRadar.level,1998);
  assert.equal(result.sweepReversalRadar.structureConfirmed,false);
  assert.match(result.nextWatch,/attendre BOS\/CHOCH/i);
});

test("requires structure confirmation before labeling a sweep reversal confirmed",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:{reversalHunter:{
    direction:"BAISSIER",stage:"CHOCH_BOS_CONFIRME",score:92,
    event:{type:"BUY_SIDE_SWEEP",timeframe:"M15",level:2010,candleTime:base+39*300000,reclaimConfirmed:true,displacement:true,followThroughConfirmed:true},
    structureConfirmations:["M15","H1"]
  }},now:base+40*300000});
  assert.equal(result.sweepReversalRadar.status,"SWEEP_ET_STRUCTURE_CONFIRMES");
  assert.equal(result.sweepReversalRadar.direction,"BAISSIER");
  assert.deepEqual(result.sweepReversalRadar.structureConfirmations,["M15","H1"]);
  assert.match(result.nextWatch,/retest/i);
});

test("ignores stale sweep events in current Oracle reversal context",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:{reversalHunter:{
    direction:"HAUSSIER",stage:"REINTEGRATION_AVEC_FOLLOW_THROUGH",score:80,
    event:{type:"SELL_SIDE_SWEEP",timeframe:"M5",level:1998,candleTime:base,reclaimConfirmed:true,displacement:true,followThroughConfirmed:true},
    structureConfirmations:[]
  }},now:base+8*60*60*1000});
  assert.equal(result.sweepReversalRadar.status,"AUCUN_SWEEP_ACTIF");
  assert.equal(result.sweepReversalRadar.stale,true);
  assert.equal(result.sweepReversalRadar.direction,"NEUTRE");
});
