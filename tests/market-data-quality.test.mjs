import test from "node:test";
import assert from "node:assert/strict";
import { inspectMarketDataQuality, inspectSourceCandleSequence } from "../src/market-data-quality.js";

const interval=60_000;
function series({count=40,now=Date.parse("2026-12-17T12:00:00Z"),gapAt=-1,misalignAt=-1}={}) {
  const end=Math.floor(now/interval)*interval;
  return Array.from({length:count},(_,i)=>{
    const step=i>=gapAt&&gapAt>=0?i+1:i;
    const time=end-(count-i)*interval+(i===misalignAt?10000:0);
    return {time:time+(step-i)*interval,open:100,high:101,low:99,close:100.5};
  });
}

test("accepts a fresh, aligned and continuous M1 candle series",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const result=inspectMarketDataQuality(series({now}),"M1",now);
 assert.equal(result.ok,true);
 assert.equal(result.status,"QUALITE_VALIDEE");
 assert.equal(result.gapCount,0);
 assert.equal(result.lastCandleOpen,false);
});

test("rejects stale candles and future candle timestamps",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const stale=series({now}).map(c=>({...c,time:c.time-10*interval}));
 assert.equal(inspectMarketDataQuality(stale,"M1",now).fresh,false);
 const future=series({now}).map(c=>({...c}));
 future[future.length-1].time=now+interval;
 assert.equal(inspectMarketDataQuality(future,"M1",now).fresh,false);
});

test("accepts stale but structurally valid candles only when the market is explicitly closed",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const stale=series({now}).map(c=>({...c,time:c.time-10*interval}));
 const ordinary=inspectMarketDataQuality(stale,"M1",now);
 assert.equal(ordinary.ok,false);
 const closed=inspectMarketDataQuality(stale,"M1",now,{allowStale:true});
 assert.equal(closed.ok,true);
 assert.equal(closed.fresh,false);
 assert.equal(closed.staleAllowed,true);
 assert.equal(closed.status,"CONTEXTE_HISTORIQUE_MARCHE_FERME");
 const future=stale.map(c=>({...c}));
 future[future.length-1].time=now+interval;
 assert.equal(inspectMarketDataQuality(future,"M1",now,{allowStale:true}).ok,false);
});

test("rejects a feed that has missed a complete candle interval",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const bars=series({now}).map(c=>({...c,time:c.time-3*interval}));
 const result=inspectMarketDataQuality(bars,"M1",now);
 assert.equal(result.fresh,false);
 assert.equal(result.ok,false);
 assert.ok(result.issues.some(issue=>issue.includes("trop ancienne")));
});

test("rejects an explicitly open final candle and malformed final OHLC",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const open=series({now}).map(c=>({...c}));
 open[open.length-1].isOpen=true;
 const openResult=inspectMarketDataQuality(open,"M1",now);
 assert.equal(openResult.lastCandleOpen,true);
 assert.equal(openResult.fresh,false);
 assert.equal(openResult.ok,false);
 const malformed=series({now}).map(c=>({...c}));
 malformed[malformed.length-1].open=0;
 const malformedResult=inspectMarketDataQuality(malformed,"M1",now);
 assert.equal(malformedResult.invalidCount,1);
 assert.equal(malformedResult.fresh,false);
 assert.equal(malformedResult.ok,false);
});

test("rejects gaps, invalid OHLC, duplicate and out-of-order candles",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const bars=series({now});
 bars[20]={...bars[20],time:bars[20].time+3*interval};
 bars[25]={...bars[25],high:98};
 const result=inspectMarketDataQuality(bars,"M1",now);
 assert.equal(result.ok,false);
 assert.ok(result.invalidCount>0);
 assert.ok(result.gapCount>0);
 const duplicate=[...series({now})];
 duplicate[10]={...duplicate[10],time:duplicate[9].time};
 assert.ok(inspectMarketDataQuality(duplicate,"M1",now).duplicateCount>0);
 const reversed=[...series({now})];
 [reversed[10],reversed[11]]=[reversed[11],reversed[10]];
 assert.ok(inspectMarketDataQuality(reversed,"M1",now).outOfOrderCount>0);
});

test("rejects timestamps misaligned to the requested timeframe",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const bars=series({now}).map(c=>({...c}));
 bars[12].time+=10000;
 assert.ok(inspectMarketDataQuality(bars,"M1",now).misalignedCount>0);
});

test("fails closed for unsupported timeframe and insufficient history",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 assert.equal(inspectMarketDataQuality(series({count:10,now}),"M1",now).ok,false);
 assert.equal(inspectMarketDataQuality(series({now}),"M2",now).ok,false);
});

test("preserves source anomalies detected before normalization",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const bars=series({now});
 bars.sourceIntegrity={invalidCount:1,duplicateCount:2,outOfOrderCount:1,sourceRows:44};
 const result=inspectMarketDataQuality(bars,"M1",now);
 assert.equal(result.invalidCount,1);
 assert.equal(result.duplicateCount,2);
 assert.equal(result.outOfOrderCount,1);
 assert.equal(result.ok,false);
});

test("accepts a consistently reverse-chronological source feed",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const descending=series({now}).reverse();
 const integrity=inspectSourceCandleSequence(descending);
 assert.equal(integrity.sourceOrder,"DESCENDING");
 assert.equal(integrity.outOfOrderCount,0);
 assert.equal(integrity.invalidCount,0);
});

test("accepts a consistently ascending source feed",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const integrity=inspectSourceCandleSequence(series({now}));
 assert.equal(integrity.sourceOrder,"ASCENDING");
 assert.equal(integrity.outOfOrderCount,0);
});

test("rejects mixed source ordering while keeping duplicates separate",()=>{
 const now=Date.parse("2026-12-17T12:00:00Z");
 const mixed=series({now});
 mixed[10]={...mixed[10],time:mixed[8].time};
 const integrity=inspectSourceCandleSequence(mixed);
 assert.ok(integrity.outOfOrderCount>0);
 assert.equal(integrity.duplicateCount,1);
});
