import path from 'node:path';
import {atomic,json,read} from './files.mjs';

// Keep two bounded, numeric snapshots. The callback has no access to request
// bodies, provider names, headers or error text. Never block relay traffic on IO.
const fields=['started','time','active','total','bytes','limit','peakActive','peakBytes','failed',
  'rejected','cancelled','heapUsed','rss','arrayBuffers','peakHeapUsed','peakRss'];
function numericSample(row) {
  if(!row||!fields.every(key=>Number.isSafeInteger(row[key])&&row[key]>=0))return null;
  const item=Object.fromEntries(fields.map(key=>[key,row[key]]));
  if(Number.isSafeInteger(row.lastError?.time)&&row.lastError.time>=0&&
    Number.isInteger(row.lastError.status)&&row.lastError.status>=400&&row.lastError.status<=599)
    item.lastError={time:row.lastError.time,status:row.lastError.status};
  return item;
}

export async function relayHealth(dir,bridge) {
  const file=path.join(dir,'relay-health.json');
  let previous=null,peakHeapUsed=0,peakRss=0,writing,lastTotal=0,dirty=false,writeFailed=false;
  const started=Date.now();
  try{previous=numericSample(JSON.parse(await read(file,8192))?.current);}catch{}
  function sample(){
    const {heapUsed,rss,arrayBuffers}=process.memoryUsage();
    peakHeapUsed=Math.max(peakHeapUsed,heapUsed);peakRss=Math.max(peakRss,rss);
    return numericSample({started,time:Date.now(),...bridge.stats(),heapUsed,rss,arrayBuffers,peakHeapUsed,peakRss});
  }
  function persist() {
    if(writing)return writing;
    const current=sample();
    if(!dirty&&!current.active&&lastTotal===current.total)return;
    lastTotal=current.total;dirty=!!current.active;
    writing=atomic(file,json({current,previous}))
      .then(()=>{writeFailed=false;},()=>{writeFailed=true;dirty=true;})
      .finally(()=>{writing=null;});
    return writing;
  }
  const timer=setInterval(persist,10000);
  timer.unref();
  return {
    snapshot:()=>({listening:!!bridge.port(),current:sample(),previous,writeFailed}),
    async close(){clearInterval(timer);await writing;await persist();}
  };
}
