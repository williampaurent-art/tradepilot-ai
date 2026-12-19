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


test("surfaces a strong live M1 displacement before the next M5 candle closes",()=>{
  const m1=frame("M1",60000,base,"NEUTRE",1);
  const last=m1.analysis.candles.at(-1);
  const now=base+40*60000+30000;
  const liveQuote={...quote,mid:last.close+1.1,spread:0.1,quoteAgeSeconds:2};
  const result=buildOracleFutureRadar({results:[m1,...results],quote:liveQuote,marketOpen:true,dailyVision:vision,now});
  assert.equal(result.liveImpulseRadar.available,true);
  assert.equal(result.liveImpulseRadar.direction,"HAUSSIER");
  assert.equal(result.liveImpulseRadar.status,"IMPULSION_LIVE");
  assert.equal(result.liveImpulseRadar.context.higherTimeframeConflict,false);
  assert.match(result.nextWatch,/confirmation M5 encore nécessaire/i);
  assert.equal(result.liveTrading,false);
});

test("rejects a live impulse when the quote spread is excessive relative to M1 ATR",()=>{
  const m1=frame("M1",60000,base,"NEUTRE",1);
  const last=m1.analysis.candles.at(-1);
  const now=base+40*60000+30000;
  const liveQuote={...quote,mid:last.close+1.2,spread:0.8,quoteAgeSeconds:2};
  const result=buildOracleFutureRadar({results:[m1,...results],quote:liveQuote,marketOpen:true,dailyVision:vision,now});
  assert.equal(result.liveImpulseRadar.available,false);
  assert.equal(result.liveImpulseRadar.reason,"SPREAD_NON_EXPLOITABLE");
});

test("does not compute a live impulse when the market is closed",()=>{
  const m1=frame("M1",60000,base,"NEUTRE",1);
  const last=m1.analysis.candles.at(-1);
  const now=base+40*60000+30000;
  const result=buildOracleFutureRadar({results:[m1,...results],quote:{...quote,mid:last.close+2,spread:0.1},marketOpen:false,dailyVision:vision,now});
  assert.equal(result.liveImpulseRadar.available,false);
  assert.equal(result.liveImpulseRadar.direction,"NEUTRE");
});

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


test("surfaces a liquidity sweep as an early reversal watch without overstating confirmation",()=>{
  const reversalHunter={direction:"HAUSSIER",stage:"SWEEP_REINTEGRE_A_SURVEILLER",score:64,event:{type:"SELL_SIDE_SWEEP",timeframe:"M5",level:1998,candleTime:base+39*300000,reclaimConfirmed:true,followThroughConfirmed:false},structureConfirmations:[],interpretation:"Balayage et réintégration détectés."};
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:{...liquidity,reversalHunter},now:base+40*300000});
  assert.equal(result.liquidityReversalRadar.direction,"HAUSSIER");
  assert.equal(result.liquidityReversalRadar.level,1998);
  assert.equal(result.liquidityReversalRadar.reclaimConfirmed,true);
  assert.equal(result.liquidityReversalRadar.stage,"SWEEP_REINTEGRE_A_SURVEILLER");
  assert.match(result.nextWatch,/rejet précoce à surveiller/i);
  assert.equal(result.liveTrading,false);
});

test("prioritizes follow-through and structural confirmation after a liquidity sweep",()=>{
  const reversalHunter={direction:"BAISSIER",stage:"CHOCH_BOS_CONFIRME",score:88,event:{type:"BUY_SIDE_SWEEP",timeframe:"M15",level:2010,candleTime:base+39*300000,reclaimConfirmed:true,followThroughConfirmed:true},structureConfirmations:["M15","H1"],interpretation:"Confirmation structurelle."};
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:{...liquidity,reversalHunter},now:base+40*300000});
  assert.equal(result.liquidityReversalRadar.direction,"BAISSIER");
  assert.deepEqual(result.liquidityReversalRadar.structureConfirmations,["M15","H1"]);
  assert.match(result.nextWatch,/CHOCH\/BOS/i);
});

test("does not invent a liquidity reversal when no reversal hunter evidence exists",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,liquidityMap:liquidity});
  assert.equal(result.liquidityReversalRadar.direction,"NEUTRE");
  assert.equal(result.liquidityReversalRadar.stage,"AUCUN_SWEEP_RECENT");
});


test("ignores an old liquidity sweep instead of presenting it as a live reversal",()=>{
  const reversalHunter={direction:"HAUSSIER",stage:"CHOCH_BOS_CONFIRME",score:90,
    event:{type:"SELL_SIDE_SWEEP",timeframe:"M5",level:1998,candleTime:base,reclaimConfirmed:true,followThroughConfirmed:true},
    structureConfirmations:["M15","H1"],interpretation:"Ancien balayage."};
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,
    liquidityMap:{...liquidity,reversalHunter},now:base+4*60*60*1000});
  assert.equal(result.liquidityReversalRadar.direction,"NEUTRE");
  assert.equal(result.liquidityReversalRadar.stage,"SWEEP_TROP_ANCIEN");
  assert.equal(result.liquidityReversalRadar.stale,true);
  assert.match(result.liquidityReversalRadar.interpretation,/trop ancien/i);
});

test("fails closed when a reversal event has no timestamp or supported timeframe",()=>{
  const reversalHunter={direction:"BAISSIER",stage:"CHOCH_BOS_CONFIRME",score:90,
    event:{type:"BUY_SIDE_SWEEP",timeframe:"UNKNOWN",level:2010,reclaimConfirmed:true,followThroughConfirmed:true},
    structureConfirmations:["M15","H1"]};
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision,
    liquidityMap:{...liquidity,reversalHunter},now:base+40*300000});
  assert.equal(result.liquidityReversalRadar.direction,"NEUTRE");
  assert.equal(result.liquidityReversalRadar.stale,true);
});

test("detects an upper false breakout that closes back inside the range after an ATR-sized sweep",()=>{
  const m5=frame("M5",300000,base);
  const c=m5.analysis.candles;
  const upper=Math.max(...c.slice(-22,-2).map(x=>x.high));
  c[c.length-2].close=upper+0.4;c[c.length-2].high=upper+0.8;
  c[c.length-1].open=upper+0.2;c[c.length-1].high=upper+0.5;c[c.length-1].low=upper-0.8;c[c.length-1].close=upper-0.5;
  const result=buildOracleFutureRadar({results:[m5,...results.slice(1)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.falseBreakoutRadar.direction,"BAISSIER");
  assert.equal(result.falseBreakoutRadar.status,"FAUSSE_CASSURE_A_CONFIRMER");
  assert.match(result.nextWatch,/Fausse cassure/i);
});

test("detects a lower liquidity trap with follow-through",()=>{
  const m5=frame("M5",300000,base);
  const c=m5.analysis.candles;
  const lower=Math.min(...c.slice(-22,-2).map(x=>x.low));
  c[c.length-2].open=lower-0.6;c[c.length-2].close=lower-0.4;c[c.length-2].low=lower-0.8;c[c.length-2].high=lower-0.3;
  c[c.length-1].open=lower-0.2;c[c.length-1].low=lower-0.5;c[c.length-1].high=lower+0.8;c[c.length-1].close=lower+0.5;
  const result=buildOracleFutureRadar({results:[m5,...results.slice(1)],quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.falseBreakoutRadar.direction,"HAUSSIER");
  assert.equal(result.falseBreakoutRadar.status,"PIEGE_AVEC_FOLLOW_THROUGH");
  assert.equal(result.falseBreakoutRadar.followThrough,true);
});

test("does not label ordinary range action as a false breakout",()=>{
  const result=buildOracleFutureRadar({results,quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.falseBreakoutRadar.status,"AUCUN_FAUX_BREAKOUT");
  assert.equal(result.falseBreakoutRadar.direction,"NEUTRE");
});


test("detects directional pressure inside a compressed M5 range before breakout",()=>{
  const m5=frame("M5",300000,base);
  const candles=m5.analysis.candles;
  const start=2003.18;
  candles.splice(-8,8,...Array.from({length:8},(_,i)=>{
    const open=start+i*0.08,close=open+0.07;
    return {time:base+(32+i)*300000,open,high:open+0.16,low:open-0.64,close};
  }));
  const rows=[m5,frame("M15",900000,base,"HAUSSIER"),frame("H1",3600000,base,"HAUSSIER"),frame("H4",14400000,base)];
  const result=buildOracleFutureRadar({results:rows,quote,marketOpen:true,dailyVision:vision});
  assert.equal(result.preExpansionRadar.status,"PRESSION_PRE_EXPANSION");
  assert.equal(result.preExpansionRadar.direction,"HAUSSIER");
  assert.equal(result.preExpansionRadar.breakout,false);
  assert.match(result.nextWatch,/Pré-expansion haussier/i);
});

test("does not call an already broken range a pre-expansion",()=>{
  const m5=frame("M5",300000,base);
  const candles=m5.analysis.candles;
  candles.splice(-8,8,...Array.from({length:8},(_,i)=>{
    const open=2004.2+i*0.3,close=open+0.25;
    return {time:base+(32+i)*300000,open,high:close+0.1,low:open-0.1,close};
  }));
  const result=buildOracleFutureRadar({results:[m5,...results.slice(1)],quote,marketOpen:true,dailyVision:vision});
  assert.notEqual(result.preExpansionRadar.status,"PRESSION_PRE_EXPANSION");
  assert.equal(result.preExpansionRadar.status,"CASSURE_DEJA_ENGAGEE");
});
