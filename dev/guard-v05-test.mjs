import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {score,example,comparePrevious,runRound} from '../codex-model-guard/backend/engine.mjs';
import {decodeDetector,decompress} from '../codex-model-guard/backend/vendor/dubias.mjs';
import {start} from '../codex-model-guard/backend/index.mjs';
import {advance,evaluate,simulate,day,resultName} from '../codex-model-guard/shared/rules.mjs';
import {validation} from '../codex-model-guard/shared/validation.mjs';
import {marks} from '../codex-model-guard/page/marks.mjs';

const dir=new URL('../codex-model-guard/backend/vendor/',import.meta.url);
const data=JSON.parse(await readFile(new URL('examples.json',dir)));
const samples=data.models['gpt-5.5'].samples;
const expected='gpt-6.3-astra';
const policy={id:'a',model:expected,rule:'expected',expected,threshold:95,floor:75,required:1,autoBlock:true,interval:30};
const getEvent=(r,ts=100)=>({...r,id:'a',expected,model:expected,time:ts,type:'probe'});
test('Local examples are results of the actual pinned ranker, including uncertainty, same-family substitution and repeated data',()=>{
  assert.equal(example('match').candidate,expected);
  const ambiguous=example('ambiguous');
  assert.equal(ambiguous.candidate,'gemini-4-carbon');assert.equal(ambiguous.expected,'gemini-4-argon');
  assert(ambiguous.scored&&ambiguous.confidence>.51&&ambiguous.confidence<.52);
  assert.equal(ambiguous.stats.used,3);
  const wrong=example('different');
  assert.equal(wrong.candidate,'gpt-5.5');assert.equal(wrong.status,'severe');
  assert(advance(policy,wrong,10).blocked);
  const copy=example('replay');
  assert.equal(copy.status,'replay');assert(copy.replay.exact);
  assert(!copy.scored&&!copy.stats.calibrated);
  assert(!advance(policy,copy,10).blocked);
  assert(!advance({...policy,rule:'top'},copy,20).blocked);
  assert(copy.detail.rows.every(row=>row.probability===null));
  assert.throws(()=>example('unrecognized'));
});
test('Reference-copy detection uses actual bank data. Near copies cannot authorize a block either',async()=>{
  const bank=JSON.parse(await readFile(new URL('bank.json',dir)));
  const packed=Buffer.concat(await Promise.all(bank.parts.map(async f=>Buffer.from(await readFile(new URL(f,dir),'ascii'),'base64'))));
  const decoded=decodeDetector(decompress(packed));
  const row=decoded.rerank[0],count=row[1],digits=row.slice(2,2+count);
  const inputs=[{text:digits.join(', '),expected_count:digits.length},...samples.slice(1)];
  const exact=score(inputs,expected);
  assert(exact.replay.references.length);assert(exact.replay.exact);
  assert.equal(exact.status,'replay');assert(!exact.scored);
  digits[39]=digits[39]===39?40:39;
  const near=score([{...inputs[0],text:digits.join(' ')},...inputs.slice(1)],expected);
  assert.equal(near.replay.references[0].edits,1);assert.equal(near.replay.exact,false);
  assert.equal(near.status,'replay');
  for(const rule of ['expected','top','severe'])assert.equal(evaluate({...policy,rule},near).hit,false);
});
test('Cross-round replay only matches a reply to a different prompt. Shared same-round challenges are legal',()=>{
  const result=example('different');
  assert.equal(comparePrevious(result,[result]),result);
  const last=structuredClone(result);last.time=100;
  last.detail.groups[0].prompt='unrelated challenge';
  const checked=comparePrevious(result,[last]);
  assert.deepEqual(checked.replay.prior,[{sample:1,previousSample:1,time:100}]);
  assert.equal(checked.confidence,null);
  assert(checked.top.every(item=>item.probability===null));
  assert.notEqual(result.confidence,null);
  assert(!advance(policy,checked,110).blocked);
});
test('Credential-free progress reports and safe simulated decision history',async()=>{
  const states=[];
  const report=await runRound(policy,new AbortController().signal,(done,tokens,stats)=>states.push({done,tokens,...stats}),samples,
    async current=>({...current,tokens:800,ms:64}));
  assert.equal(report.status,'severe');
  assert.deepEqual(states.map(s=>s.done),[0,1,2,3]);assert.equal(states[3].tokens,2400);
  assert(!JSON.stringify(states).includes(samples[0].text));
  assert.equal(states[2].samples.length,2);assert.equal(states[3].stage,'scoring');
  const valid=getEvent(report);
  const rows=[{...valid,time:400},{...valid,time:300},{...valid,time:200,status:'error',scored:false},valid];
  const sim=simulate({...policy,required:2},rows);
  assert.equal(sim.usable,3);assert.equal(sim.hits,3);assert.equal(sim.first.time,400);
  assert.equal(simulate({...policy,rule:'top'},rows).hits,0);
  assert.equal(simulate({...policy,targetSince:350},rows).hits,1);
  assert.equal(simulate({...policy,model:'changed'},rows).hits,0);
  assert.equal(simulate({...policy,required:2},[{...valid,time:4*day},valid]).first,null);
  assert.equal(simulate({...policy,rule:'severe',threshold:100},[valid]).hits,0);
});
async function lab(t,over={}) {
  const home=await mkdtemp(path.join(tmpdir(),'v05-'));
  const choices=[expected,'gpt-5.5','gpt-5.4-mini'];
  const group={binding:'local',agent:'codex',agentName:'Codex',provider:'local',
    models:choices.map(id=>({id,label:id}))};
  const client={close(){},groups:async()=>({items:[{id:'codex',name:'Codex'}]}),list:async()=>group,probe:async()=>example('different'),...over};
  const m={};let clock=1000000;
  const stop=await start({handle:(key,fn)=>{m[key]=fn;},dataDir:home},{client,now:()=>clock,tickMs:60000});
  t.after(async()=>{await stop();await rm(home,{recursive:true,force:true});});
  const idle=async()=>{for(let i=0;i<200;i++){if(!(await m.status()).active)return;await delay(20);}assert.fail('timeout');};
  const items=choices.map(model=>({agent:'codex',binding:'local',model}));
  return {m,items,idle,move:n=>clock+=n,home};
}
test('Policy changes are atomic across tasks. They leave schedules and unrelated task fields intact',async t=>{
  const {m,items}=await lab(t);
  await m.quick({items,run:false});
  await m.schedule({...((await m.status()).tasks[0]),scheduled:true});
  const old=await m.status(),tasks=old.tasks,plan={...policy,items:tasks.slice(0,2),autoBlock:false,required:3,floor:70};
  await assert.rejects(m.setPolicy(plan),/批量/);
  plan.confirmBatch=true;
  await assert.rejects(m.setPolicy({...plan,items:tasks}),/精确/);
  await assert.rejects(m.setPolicy({...plan,autoBlock:true}),/接入/);
  await assert.rejects(m.setPolicy({...plan,items:[tasks[0],tasks[0]]}));
  await assert.rejects(m.setPolicy({...plan,items:[tasks[0],{...tasks[1],revision:'old'}]}));
  assert.deepEqual(await m.status(),old);
  const saved=await m.setPolicy(plan);
  assert.equal(saved.count,2);
  const after=await m.status();
  assert.equal(after.tasks[0].dueAt,old.tasks[0].dueAt);assert.equal(after.tasks[0].required,3);
  assert.equal(after.tasks[1].floor,70);assert.deepEqual(after.tasks[2],old.tasks[2]);
  assert.equal(after.events[0].type,'policy');
  await m.setTimeout({...after.tasks[0],timeout:300});
  const original=(await m.status()).tasks[0];
  assert.equal(original.timeout,300);assert.equal(original.dueAt,tasks[0].dueAt);
  await assert.rejects(m.setTimeout({...original,timeout:10}));
});
test('Idle status is compact. A run exposes real group stages, a common batch ID and ordered results',async t=>{
  const {m,idle,items,move}=await lab(t,{probe:async(task,signal,progress)=>{
    progress(1,305,{stage:'sampling',wanted:301,samples:[{count:318,wanted:318,ms:2010}]});await delay(120);
    return score(samples,task.expected);
  }});
  const empty=await m.status();
  assert((await m.status({since:empty.cursor})).unchanged);
  await m.quick({items:items.slice(0,2),run:true});
  const start=await m.status({since:empty.cursor});assert(start.active);
  assert.equal(start.active.done,1);assert.equal(start.active.wanted,301);
  assert(!JSON.stringify(start).includes(samples[0].prompt));
  await idle();
  const end=await m.status({since:start.cursor});
  assert.equal(end.active,null);assert.equal(end.batch,null);
  const rows=end.events.filter(e=>e.type==='probe');
  assert.equal(rows.length,2);assert.equal(rows[0].batchId,rows[1].batchId);
  assert.equal(rows[0].batchIndex,2);assert.equal(rows[1].batchIndex,1);
  assert.equal(rows[0].batchTotal,2);
  assert((await m.status({since:end.cursor})).unchanged);
  move(8*day);const expired=await m.status({since:end.cursor});
  assert(!expired.unchanged&&!expired.events[0].hasDetail);
});
test('Offline analysis and demos never persist user text, create history or trigger a probe',async t=>{
  const {m,home}=await lab(t);
  const empty=await m.status();
  const demo=await m.example({mode:'different'});
  const scored=await m.analyze({outputs:samples.map(x=>({...x,prompt:'not-stored',text:x.text+' private text'})),expected});
  assert.equal(demo.status,scored.status);
  assert(!JSON.stringify(scored).includes('not-stored'));
  assert(!JSON.stringify(scored).includes('private text'));
  assert.deepEqual(await m.status(),empty);await assert.rejects(readFile(path.join(home,'guard.json')));
});

test('Fixed palette, anonymous calibration counts and local logo path geometry',()=>{
  const gpt=example('different');
  const map=Buffer.from(gpt.palette,'base64');
  assert.equal(map.length,432);
  assert.equal(map.subarray(0,6).toString('hex'),'908fd8c5e0ed');
  assert.equal(score(samples,'gpt-5.5').palette,gpt.palette);
  assert.notEqual(example('match').palette,gpt.palette);
  assert(!example('replay').palette);
  assert.equal(validation.version,gpt.detectorVersion);
  assert.equal(validation.total,168);assert.equal(validation.usable,128);
  assert.equal(validation.expected.findLast(([f])=>f<=750)[1],15);
  assert.equal(validation.top.findLast(([f])=>f<=750)[1],13);
  assert.equal(Object.keys(marks).length,12);
  for(const paths of Object.values(marks))assert(paths.every(d=>/^[MLHVQCSTAZ0-9e .,\-]+$/i.test(d)));
  assert.equal(resultName(advance(policy,gpt,2250).latest),'severe');
});

test('Preparing, active, failed and cancelled snapshots cross the Host strict JSON boundary',async t=>{
  let rejectProbe,step;
  const {m,idle,items}=await lab(t,{probe:async(task,signal,progress)=>{
    step=progress;
    await new Promise((resolve,reject)=>{
      rejectProbe=reject;
      signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
    });
  }});
  const serializable=obj=>JSON.stringify(obj,(key,value)=>{
    assert(value!==undefined);assert(typeof value!=='number'||Number.isFinite(value));return value;
  });
  await m.quick({items:[items[0]],run:true});
  const active=await m.status();
  assert.equal(active.active.stage,'preparing');assert.equal(active.active.wanted,null);
  serializable(active);
  step(1,35,{stage:'sampling',wanted:311,samples:[{count:304,wanted:304,ms:undefined}]});
  serializable(await m.status());
  rejectProbe(new Error('do not display any arbitrary messages'));await idle();
  const failed=await m.status();
  assert.equal(failed.tasks[0].latest.status,'error');
  assert(!serializable(failed).includes('arbitrary messages'));
  serializable(await m.historyDetail({eventId:failed.events[0].eventId}));
  await m.run(failed.tasks[0]);await m.cancel({id:failed.tasks[0].id});await idle();
  const stopped=await m.status();serializable(stopped);
  assert.equal(stopped.tasks[0].latest.status,'cancelled');
});

test('Stale quick-run confirmation cannot run with a changed policy or spend quota',async t=>{
  const {m,items}=await lab(t);
  await m.quick({items:items.slice(0,2),run:false});
  const {tasks}=await m.status();
  const voted=items.slice(0,2).map((x,i)=>({...x,revision:tasks[i].revision}));
  await m.setPolicy({...policy,floor:60,autoBlock:false,items:[tasks[1]]});
  await assert.rejects(m.quick({items:voted,run:true}),/设置已变化/);
  const after=await m.status();
  assert(!after.active&&!after.batch);
  assert(after.tasks.every(t=>t.remaining===t.limit));
});

test('All incomplete or replayed rounds break a percentage streak, including after restart',()=>{
  const path={...policy,required:2};
  const first=advance(path,example('different'),100);
  assert.equal(first.strikes,1);
  for(const sample of [example('replay'),{status:'error'},{status:'cancelled'},
    {...example('different'),scored:false,status:'uncertain'}]){
    const saved=JSON.parse(JSON.stringify(advance(first,sample,200)));
    assert.equal(saved.strikes,0);assert(!saved.blocked);
    const retry=advance(saved,example('different'),300);
    assert.equal(retry.strikes,1);assert(!retry.blocked);
  }
});
