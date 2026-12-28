/**
 * Build closed, UTC-aligned MTF EMA direction maps from M1 Bid candles.
 * Incomplete buckets are discarded; every missing bucket starts a fresh EMA warm-up.
 */
export function buildClosedUtcTrendSeries(rows, size) {
  if (!Array.isArray(rows) || !Number.isInteger(size) || size < 1) {
    throw new TypeError("rows and a positive integer bucket size are required");
  }
  const seconds=size*60;
  const groups=new Map();
  for(let i=0;i<rows.length;i++){
    const bucket=Math.floor(rows[i].ts/seconds)*seconds;
    if(!groups.has(bucket))groups.set(bucket,[]);
    groups.get(bucket).push(i);
  }
  const completed=[];
  for(const [bucket,indices] of groups){
    if(indices.length!==size)continue;
    let contiguous=true;
    for(let j=1;j<indices.length;j++){
      if(indices[j]!==indices[j-1]+1||rows[indices[j]].ts-rows[indices[j-1]].ts!==60){contiguous=false;break;}
    }
    if(!contiguous||rows[indices[0]].ts!==bucket||rows[indices.at(-1)].ts!==bucket+seconds-60)continue;
    completed.push({bucket,close:rows[indices.at(-1)].c});
  }
  completed.sort((a,b)=>a.bucket-b.bucket);
  const trends=new Map();
  let segment=[];
  const flushSegment=()=>{
    if(segment.length<22){segment=[];return;}
    let fast=segment.slice(0,9).reduce((sum,item)=>sum+item.close,0)/9;
    let slow=segment.slice(0,21).reduce((sum,item)=>sum+item.close,0)/21;
    for(let i=9;i<segment.length;i++){
      fast=segment[i].close*(2/10)+fast*(8/10);
      if(i>=21){
        slow=segment[i].close*(2/22)+slow*(21/22);
        const close=segment[i].close;
        trends.set(segment[i].bucket,fast>slow&&close>fast?"BUY":fast<slow&&close<fast?"SELL":null);
      }
    }
    segment=[];
  };
  for(const item of completed){
    if(segment.length&&item.bucket-segment.at(-1).bucket!==seconds)flushSegment();
    segment.push(item);
  }
  flushSegment();
  return trends;
}
