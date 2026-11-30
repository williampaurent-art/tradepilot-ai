import test from "node:test";
import assert from "node:assert/strict";
import { buildRollingOutOfSample } from "../src/forecast-oos.js";

const horizon = 15;
const step = horizon * 60_000;
const base = 1_800_000_000_000;
const row = (index, actual="HAUSSIER", predicted="HAUSSIER", delay=step) => ({
  horizon_minutes:horizon,
  anchor_time_ms:base+index*step,
  evaluated_at_ms:base+index*step+delay,
  actual_direction:actual,
  predicted_direction:predicted,
  direction_correct:actual===predicted?1:0
});

test("rolling OOS scores only after 30 matured prior outcomes",()=>{
  const rows=Array.from({length:31},(_,i)=>row(i));
  const result=buildRollingOutOfSample(rows)["15"];
  assert.equal(result.evaluated,1);
  assert.equal(result.oracleAccuracy,100);
  assert.equal(result.rollingBaselineAccuracy,100);
  assert.equal(result.skillVsRollingBaseline,0);
  assert.equal(result.minimumPriorMaturedObservations,30);
});

test("does not use a prior forecast whose outcome matured after the test anchor",()=>{
  const rows=Array.from({length:30},(_,i)=>row(i));
  // Last historical forecast has not matured when the next forecast is made.
  rows[29].evaluated_at_ms=base+31*step;
  rows.push(row(30));
  const result=buildRollingOutOfSample(rows)["15"];
  assert.equal(result.evaluated,0);
  assert.equal(result.oracleAccuracy,null);
});

test("deduplicates observations inside the same horizon bucket",()=>{
  const rows=Array.from({length:32},(_,i)=>row(i));
  rows.push({...row(31,"BAISSIER","BAISSIER"),anchor_time_ms:base+31*step+1000});
  const result=buildRollingOutOfSample(rows)["15"];
  assert.equal(result.evaluated,5);
});

test("does not emit a benchmark for unsupported directions",()=>{
  const rows=Array.from({length:35},(_,i)=>row(i));
  rows.push({...row(35),actual_direction:"UNKNOWN"});
  const result=buildRollingOutOfSample(rows)["15"];
  assert.equal(result.evaluated,1);
});
