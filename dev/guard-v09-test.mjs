import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';
import {simultaneous,windowFor,minute} from '../codex-model-guard/shared/work.mjs';
import {runRound,parallelRound} from '../codex-model-guard/backend/engine.mjs';
import {advance} from '../codex-model-guard/shared/rules.mjs';
const t={native:true,agent:'codex',scheduled:true,autoBlock:true,threshold:95,floor:30,rule:'expected',required:2,
  provider:'lab',interval:30,timeout:300,expected:'gpt-6.3-astra',model:'nyoya-gpt-6.3-astra',work:{hours:2,recovery:75}};
const concurrent={...t,work:{...t.work,parallel:true}};
const samples=JSON.parse(await readFile(new URL('../codex-model-guard/backend/vendor/examples.json',import.meta.url))).models[t.expected].samples;
test('Existing work rules use sequential sampling, only an explicit boolean enables concurrency',()=>{
  assert(!simultaneous(t));assert(!simultaneous({...t,work:{...t.work,parallel:'true'}}));
  assert(!simultaneous({...concurrent,agent:'other'}));assert(simultaneous(concurrent));
  assert.equal(windowFor(t),47*minute);assert.equal(windowFor(concurrent),37*minute);
  for(const task of [t,concurrent]){
    const time=Date.now(),result=advance(task,{status:'error',timeout:true},time,true);
    assert.equal(result.strikes,0);assert(!result.blocked);assert.equal(result.nextAt,time+30*minute);
  }
});
test('Serial pacing and parallel mode use the same three inputs in order, with identical calibration',async()=>{
  const results=[];
  for(const parallel of [false,true]){
    let open=0,peak=0,n=0;
    const run=parallel?parallelRound:runRound;
    const result=await run(t,new AbortController().signal,()=>{},samples,async row=>{
      open++;peak=Math.max(peak,open);n++;
      await delay((3-samples.indexOf(row))*8);
      open--;return row;
    });
    assert.equal(n,3);assert.equal(peak,parallel?3:1);assert.equal(result.status,'match');
    results.push([result.candidate,result.expectedProbability,result.confidence,result.expectedRank]);
  }
  assert.deepEqual(results[0],results[1]);
});
test('A sequential failure never pays for a fallback group, retry or speculative third request',async()=>{
  let count=0;
  await assert.rejects(runRound(t,new AbortController().signal,()=>{},samples,async row=>{
    if(++count===2)throw Error('test timeout');return row;
  }),/timeout/);
  assert.equal(count,2);
});
