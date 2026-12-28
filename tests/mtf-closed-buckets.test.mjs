import test from "node:test";
import assert from "node:assert/strict";
import { buildClosedUtcTrendSeries } from "../src/mtf-closed-buckets.js";

function minuteRows(bucketCount, start, base = 2300) {
  const rows=[];
  for(let bucket=0;bucket<bucketCount;bucket++){
    for(let minute=0;minute<5;minute++){
      const close=base+bucket*5+minute;
      rows.push({ts:start+bucket*300+minute*60,o:close-0.1,h:close+0.2,l:close-0.2,c:close});
    }
  }
  return rows;
}

test("closed UTC M5 buckets produce EMA direction only after warm-up",()=>{
  const rows=minuteRows(30,0);
  const trend=buildClosedUtcTrendSeries(rows,5);
  assert.equal(trend.size,9);
  assert.equal(trend.get(21*300),"BUY");
});

test("missing UTC bucket resets EMA warm-up instead of bridging sessions",()=>{
  const first=minuteRows(30,0);
  const second=minuteRows(23,31*300,2500);
  const trend=buildClosedUtcTrendSeries([...first,...second],5);
  assert.equal(trend.has(30*300),false);
  assert.equal(trend.has(31*300+20*300),false);
  assert.equal(trend.get(31*300+21*300),"BUY");
});

test("an incomplete UTC bucket also breaks the EMA segment",()=>{
  const first=minuteRows(30,0);
  const incomplete=minuteRows(1,30*300).slice(0,3);
  const second=minuteRows(22,31*300,2500);
  const trend=buildClosedUtcTrendSeries([...first,...incomplete,...second],5);
  assert.equal(trend.has(31*300),false);
  assert.equal(trend.get(31*300+21*300),"BUY");
});

test("invalid bucket sizes are rejected",()=>{
  assert.throws(()=>buildClosedUtcTrendSeries([],0),TypeError);
});
