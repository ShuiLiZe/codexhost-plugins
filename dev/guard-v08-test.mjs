import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {advance,evaluate,due,quota,simulate,day} from '../codex-model-guard/shared/rules.mjs';
import {incident,minute,windowFor,canReview,workIssue,incidentSummary} from '../codex-model-guard/shared/work.mjs';
import {workSessions,resumeMessage} from '../codex-model-guard/backend/work-sessions.mjs';
import {parallelRound} from '../codex-model-guard/backend/engine.mjs';
import {start} from '../codex-model-guard/backend/index.mjs';

const model='nyoya-gpt-6.3-astra',expected='gpt-6.3-astra',other='gpt-5.5';
const base={native:true,agent:'codex',id:'t',provider:'lab',binding:'same',expected,model,interval:30,scheduled:true,
  attempts:[],limit:48,timeout:120,rule:'expected',floor:30,threshold:95,autoBlock:true,required:2,work:{recovery:75,hours:2},
  blocked:false,blockedAt:0,blockReason:'',strikes:0};
const bad={scored:true,status:'severe',expectedProbability:.01,confidence:.99,candidate:other,expectedRank:4,family:'gpt'};
const good={scored:true,status:'match',expectedProbability:.92,confidence:.92,candidate:expected,expectedRank:1,family:'gpt'};
const weak={...bad,status:'mismatch',confidence:.8,expectedProbability:.12};
const T=Date.now(),step=30*minute;
const progress=(t,r,when=T,ready=true)=>advance(t,{...r,eventId:randomUUID()},when,ready);
const pair=()=>progress(progress(base,bad),bad,T+step);
const waiting=()=>{const t=pair();return {...t,incident:{...t.incident,phase:'waiting'}};};
test('Work protection leaves every paid interval intact, including warnings, strong evidence and recovery',()=>{
  for(const input of [weak,bad,good,{status:'error'},{status:'cancelled'}, {...bad,replay:{}}, {...bad,scored:false}]){
    const r=progress(base,input);
    assert.equal(r.nextAt,T+step);
    assert(!due(r,T+step-1));
    assert(due(r,T+step));
    const review=progress(waiting(),input,T+2*step);
    assert.equal(review.nextAt,T+3*step);
    assert(!due(review,T+3*step-1));
    assert(due(review,T+3*step));
  }
  const t=progress(base,weak);
  assert(t.latest.policy.warning&&!t.latest.policy.hit);
  assert(!progress(t,weak,T+step).blocked);
  const cap={...waiting(),attempts:Array(48).fill(T)};
  assert(!due(cap,T+day-1));assert(due(cap,T+day));assert.equal(quota(cap,T).remaining,0);
});
test('Exact model, same candidate, strength and freshness are all required before stopping',()=>{
  const t=progress(base,bad);
  assert.equal(t.strikes,1);
  assert(pair().blocked);assert.equal(pair().incident.phase,'stopping');
  for(const sample of [{...bad,candidate:'gpt-5.6-luna'},{...bad,candidate:expected},{...bad,confidence:.94999},
      {...bad,expectedProbability:.05001},{...bad,scored:false},{...bad,replay:{}},{status:'error'},{status:'cancelled'}]){
    assert(!progress(t,sample,T+step).blocked);
  }
  assert(!progress(t,bad,T+step,false).blocked);
  assert(!progress(t,bad,T+windowFor(t)+1).blocked);
  assert(!progress(t,bad,T-1000).blocked);
  assert(progress(t,{...bad,confidence:.95,expectedProbability:.05},T+step).blocked);
  assert(!evaluate({...base,threshold:99},{...bad,confidence:.98}).hit);
  assert(workIssue({...base,agent:'other'}));
  assert(workIssue({...base,required:1}));assert(workIssue({...base,floor:75},75));
});
test('Policy preview matches real evidence streaks, including a same-family change and stale observations',()=>{
  const history=[];
  let t=base,first;
  let time=T;
  for(const r of [bad,{...bad,candidate:'gpt-5.6-luna'},weak,bad,bad,good,bad,bad]){
    time+=history.length===4?step*5:step;
    history.unshift({...r,type:'probe',time,id:t.id,model,expected,eventId:randomUUID()});
    t=progress(t,r,time);
    if(t.blocked&&!first)first=time;
    assert.equal(simulate(base,history).first?.time,first);
  }
  assert(first);
});
test('Only two fresh strong healthy matches can recover, untrusted hooks and a manual block stay locked',()=>{
  const review=waiting();
  const one=progress(review,good,T+2*step);
  assert.equal(one.incident.healthy,1);
  for(const sample of [weak,bad,{...good,expectedProbability:.7499},{...good,expectedRank:2},
    {...good,candidate:other},{...good,scored:false},{...good,replay:{}},{status:'error'},{status:'cancelled'}]){
    const reset=progress(one,sample,T+3*step);
    assert(reset.blocked);assert.equal(reset.incident.healthy,0);
    assert(progress(reset,good,T+4*step).blocked);
  }
  assert(progress(one,good,T+3*step,false).blocked);
  assert(progress(one,good,T+4*step).blocked);
  const recovered=progress(one,{...good,expectedProbability:.75},T+3*step);
  assert(!recovered.blocked&&recovered.latest.recovered);assert.equal(recovered.incident.phase,'finished');
  const manual=progress(progress({...base,blocked:true},good),good,T+step);
  assert(manual.blocked&&!canReview(manual)&&!manual.nextAt);
});

function fixture(n=1,mutate={}) {
  const c=new AbortController();
  const rows=Array.from({length:n},(_,i)=>({threadId:randomUUID(),turnId:randomUUID(),harnessId:'codex',
    model,cwd:path.resolve(os.tmpdir(),'private-workspace-'+i),status:'running',turnCount:3,turnStartedAt:new Date(T-60000).toISOString()}));
  const calls=[];
  let watch={watches:[]},groups={rooms:[]},waiting=false,live=true;
  const ctx={activity:{read:async()=>({sessions:rows.map(r=>({threadId:r.threadId,harness:{id:r.harnessId},state:waiting?'waiting':r.status}))})}};
  const cli=async(args,signal)=>{
    signal.throwIfAborted();
    const [kind,op,id]=args;
    const row=rows.find(r=>r.threadId===id);
    calls.push(args);
    if(kind==='group')return groups;
    if(op==='list'){
      const index=args.indexOf('--cursor');
      const list=rows.map(r=>({...r,status:r.status==='interrupted'?'completed':r.status}));
      if(mutate.pages&&!args.includes('--cwd'))return index<0?{threads:list.slice(0,1),nextCursor:'next'}:{threads:list.slice(1)};
      return {threads:list};
    }
    if(op==='watches')return watch;
    if(op==='read'){
      assert.deepEqual(args.slice(3),['--view','messages','--from','9999999']);
      mutate.read?.(row);
      return {threadId:id,harnessId:row.harnessId,cwd:row.cwd,status:row.status,totalTurns:row.turnCount,
        turn:{turnId:row.turnId,status:row.status},pendingQuestions:row.questions??[],turns:[]};
    }
    if(op==='cancel'){
      row.status=mutate.after||'interrupted';
      return {threadId:id,turnId:mutate.wrong?randomUUID():row.turnId,harnessId:row.harnessId,cancelled:!mutate.rejected};
    }
    if(op==='send'){
      assert.deepEqual(args.slice(3),['--watch','false','--message',resumeMessage]);
      if(mutate.timeout)throw Error('INTERNAL_SECRET');
      row.turnId=randomUUID();row.turnCount++;row.status='running';
      return {threadId:id,turnId:row.turnId,harnessId:row.harnessId,status:'running'};
    }
    throw Error('Unexpected command');
  };
  const sessions=workSessions(ctx,cli,c.signal,{now:()=>T+step+500,pollMs:1});
  const t=pair();
  const perform=(task=t)=>sessions.perform(task,()=>live);
  const resume=tickets=>perform({...t,blocked:false,incident:{...t.incident,phase:'resuming',tickets}});
  return {rows,perform,resume,calls,sessions,close:()=>c.abort(),setWatch:v=>watch=v,setGroups:v=>groups=v,setWaiting:()=>waiting=true,
    withdraw:()=>live=false,only:op=>calls.filter(a=>a[1]===op).map(a=>a[2])};
}
test('Across workspaces, stop only active exact Codex model IDs and resume only the confirmed original turns',async()=>{
  const f=fixture(7,{pages:true});
  const [a,b,c,d,e,g,h]=f.rows;
  b.harnessId='other';c.model=expected;d.model+='-more';e.status='completed';
  g.turnStartedAt=new Date(T+step+1).toISOString();
  assert.equal((await f.sessions.active()).get(model),3);
  const result=await f.perform();
  assert.equal(result.skipped,1);
  assert.deepEqual(f.only('cancel').sort(),[a.threadId,h.threadId].sort());
  assert.equal(result.tickets.length,2);
  assert(!JSON.stringify(result.tickets).includes('private-workspace'));
  assert(!JSON.stringify(incidentSummary({...pair().incident,tickets:result.tickets},T,base)).includes(a.threadId));
  const done=await f.resume(result.tickets);assert.equal(done.resumed,2);
  assert.deepEqual(f.only('send').sort(),[a.threadId,h.threadId].sort());
  assert.equal((await f.resume(result.tickets)).resumed,0);
  assert.equal(f.only('send').length,2);
});
test('Never touch group chats, pending questions, approval, watch sets, user cancellations or unverified turns',async()=>{
  for(const setup of [
    f=>f.setWatch({watches:[],watchSets:[{members:[{threadId:f.rows[0].threadId}]}]}),
    f=>f.setGroups({rooms:[{}]}),f=>f.setWaiting(),f=>f.withdraw(),f=>f.rows[0].questions=[{}],
    f=>f.rows[0].turnCount=0,f=>f.rows[0].status='interrupted',f=>f.rows[0].threadId='--host',
    f=>f.rows[0].turnId='?',f=>f.rows[0].cwd='relative'
  ]){
    const f=fixture();setup(f);
    assert.deepEqual((await f.perform()).tickets,[]);assert.equal(f.only('cancel').length,0);
  }
  for(const opts of [{after:'completed'},{after:'running'},{wrong:true},{rejected:true}]){
    const f=fixture(1,opts);
    assert.deepEqual((await f.perform()).tickets,[]);assert.equal(f.only('cancel').length,1);
  }
  let n=0;
  const f=fixture(1,{read(row){if(++n===2)row.turnId=randomUUID();}});
  assert.equal((await f.perform()).tickets.length,0);assert.equal(f.only('cancel').length,0);
});
test('Never restart after takeover, changed model, different workspace, lost relation, manual stop, or a new instruction',async()=>{
  for(const edit of [r=>r.turnId=randomUUID(),r=>r.model+='-other',r=>r.harnessId='other',r=>r.cwd=os.homedir(),
    r=>r.turnCount++,r=>r.status='completed',r=>r.status='running',r=>r.questions=[{}],(_r,f)=>f.withdraw(),
    (_r,f)=>f.setWaiting(),(_r,f)=>f.setWatch({watches:[{notifyThreadId:f.rows[0].threadId}]})]){
    const f=fixture();
    const {tickets}=await f.perform();assert.equal(tickets.length,1);edit(f.rows[0],f);
    assert.equal((await f.resume(tickets)).resumed,0);assert.equal(f.only('send').length,0);
  }
  const f=fixture(1,{timeout:true});
  const {tickets}=await f.perform();assert.equal((await f.resume(tickets)).skipped,1);assert.equal(f.only('send').length,1);
  f.close();await assert.rejects(f.perform());
});
test('Parallel samples report real completion order, keep challenge order and abort siblings on failure',async()=>{
  const questions=[{i:0,expected_count:300},{i:1,expected_count:300},{i:2,expected_count:300}];
  const signals=[],updates=[];
  await assert.rejects(parallelRound(base,new AbortController().signal,(n,t,s)=>updates.push([n,t,s]),questions,async(q,signal)=>{
    signals.push(signal);
    if(q.i===0)await wait(100,0,{signal});
    if(q.i===1){await wait(10);throw Error('timeout');}
    return {text:'1 2 3',tokens:123,expected_count:300};
  }),/timeout/);
  assert.equal(signals.length,3);assert(signals.every(s=>s.aborted));
  assert.equal(updates[1][0],1);assert.equal(updates[1][2].samples[2].count,3);
});

async function harness(test,{initial=true,tick=20000}={}){
  const root=await mkdtemp(path.join(os.tmpdir(),'guard-work-'));
  const dataDir=path.join(root,'plugin'),home=path.join(root,'codex-home'),file=path.join(home,'hooks.json');
  await mkdir(home);
  const catalog={agent:'codex',agentName:'Codex',provider:'lab',binding:'same',models:[{id:model,label:model}]};
  const actions=[],inputs=[],timeline=[];
  const ticket={threadId:randomUUID(),turnId:randomUUID(),count:2,space:'a'.repeat(64)};
  let time=T,stop,trusted=true,hookChanged=false,timeout=false,gate,scans=0;
  const db=path.join(dataDir,'guard.json'),blocked=path.join(dataDir,'blocked-models.json');
  const json=async f=>JSON.parse(await readFile(f,'utf8'));
  const m={};
  const client={home:async()=>home,list:async()=>({...catalog,binding:hookChanged?'different':'same'}),
    hooks:async()=>[{eventName:'userPromptSubmit',command:(await json(file)).hooks.UserPromptSubmit[0].hooks[0].command,
      source:'user',sourcePath:file,handlerType:'command',async:false,enabled:true,trustStatus:trusted?'trusted':'untrusted'}],
    close(){},probe:async()=>{
      scans++;
      return inputs.shift()??{status:'error',reason:'missing test data'};
    },
    sessions:{active:async()=>new Map([[model,3]]),async perform(t,live){
      const phase=t.incident.phase;
      if(gate)await gate;
      if(!live())throw Error('cancelled');
      actions.push(phase);
      timeline.push([(await json(db)).tasks[0].incident?.phase,await json(blocked)]);
      if(timeout)throw Error('INTERNAL_SECRET');
      return phase==='stopping'?{tickets:[ticket],skipped:0,resumed:0}:{tickets:[],skipped:0,resumed:1};
    }}};
  const boot=async()=>{
    stop=await start({dataDir,handle:(name,fn)=>m[name]=fn},{client,now:()=>time,tickMs:tick});
  };
  test.after(async()=>{if(stop)await stop();await rm(root,{recursive:true,force:true});});
  await boot();
  await m.quick({items:[{agent:'codex',model,binding:catalog.binding}],run:false});
  const p=await m.hookPreview();await m.hookApply({install:true,digest:p.digest,consent:true});
  const get=async()=>(await m.status()).tasks[0];
  const call=async(method,opts={})=>{const {id,revision}=await get();return m[method]({id,revision,...opts});};
  const enable=(opts={})=>call('setWork',{enabled:true,consent:true,recovery:75,hours:2,...opts});
  await m.save({...await get(),expected:'',rule:'expected',floor:30,interval:30,limit:48,required:2,autoBlock:true,scheduled:true});
  if(initial)await enable();
  const until=async cond=>{
    for(let i=0;i<250;i++){
      const s=await m.status(),t=s.tasks[0];
      if(cond(t,s))return t;
      await wait(8);
    }
    throw Error('Timed out waiting for local guard worker');
  };
  const idle=async()=>until((t,s)=>!s.active&&!['stopping','resuming'].includes(t.incident?.phase));
  const run=async(r,waitForIdle=true)=>{
    inputs.push(r);
    await call('run');
    return waitForIdle?idle():null;
  };
  const fault=async phase=>{
    await stop();
    const x=await json(db);
    x.tasks[0].incident.phase=phase;
    await writeFile(db,JSON.stringify(x));
    await boot();
  };
  return {m,call,get,run,until,idle,inputs,timeline,actions,ticket,enable,fault,elapsed:ms=>time+=ms,scans:()=>scans,
    restart:async()=>{await stop();await boot();},db:()=>json(db),list:()=>json(blocked),
    trusted:v=>trusted=v,changed:()=>hookChanged=true,fail:()=>timeout=true,gate:g=>gate=g};
}
test('Guard commits the hook first and journals before CLI effects, survives a clean restart and never exposes tickets',async t=>{
  const h=await harness(t);
  await h.run(bad);h.elapsed(step);
  const paused=await h.run(bad);
  assert(paused.blocked&&paused.incident.waiting===1);
  assert.deepEqual(h.timeline,[['stopping',[model]]]);
  assert.equal((await h.db()).tasks[0].incident.tickets[0].threadId,h.ticket.threadId);
  assert(!JSON.stringify(await h.m.status()).includes(h.ticket.threadId));
  await h.restart();
  h.elapsed(step);
  const one=await h.run(good);assert(one.blocked&&one.incident.healthy===1);
  h.elapsed(step);
  const two=await h.run(good);assert(!two.blocked&&two.incident.resumed===1);
  assert.deepEqual(h.timeline,[['stopping',[model]],['resuming',[]]]);
  assert(!(await h.db()).tasks[0].incident.tickets.length);
  await h.restart();
  assert.deepEqual(h.actions,['stopping','resuming']);
  assert.equal((await h.get()).remaining,44);
});
test('Saving work mode preserves the existing cadence, rejects invalid combinations and does not retroactively interrupt',async t=>{
  const h=await harness(t,{initial:false});
  const orig=await h.get();
  for(const opts of [{consent:false},{recovery:38},{recovery:NaN},{hours:0},{hours:100},{recovery:101}]){
    await assert.rejects(h.enable(opts));
  }
  assert.equal((await h.get()).revision,orig.revision);
  await h.run(bad);await h.run(bad);
  assert((await h.get()).blocked);
  await h.run(good);
  await assert.rejects(h.enable(),/原有自动禁用/);
  await h.enable({reviewExisting:true});
  const start=await h.get();assert(start.incident.legacy&&start.incident.healthy===0&&start.blocked);
  assert.equal(start.dueAt,T+step);assert((await h.run(good)).blocked);
  assert(!(await h.run(good)).blocked);assert.deepEqual(h.actions,[]);
  await h.call('block',{blocked:true});
  await h.run(good);await h.run(good);const manual=await h.get();
  assert(manual.blocked&&!manual.automated&&!manual.dueAt);
  await h.call('block',{blocked:false});
  const before=await h.get();
  await h.enable({hours:6});assert.equal((await h.get()).dueAt,before.dueAt);
  assert.equal((await h.get()).remaining,before.remaining);
});
test('Inactivity, busy local work and warnings never accelerate scheduled checks or bypass quota',async t=>{
  const h=await harness(t,{tick:20});
  h.inputs.push(bad,bad,good,good);
  const done=async n=>h.until((t,s)=>h.scans()===n&&!s.active&&!['stopping','resuming'].includes(t.incident?.phase));
  for(let i=0;i<4;i++){
    h.elapsed(step-1);await wait(65);assert.equal(h.scans(),i);
    h.elapsed(1);const task=await done(i+1);
    assert.equal(task.dueAt,T+step*(i+2));
    assert.equal(task.remaining,47-i);
  }
  assert.deepEqual(h.actions,['stopping','resuming']);
});
test('Untrusted hook interrupts the evidence streak, lost route fails closed, private errors stay private',async t=>{
  const h=await harness(t);
  await h.run(bad);h.trusted(false);
  assert(!(await h.run(bad)).blocked);
  h.trusted(true);
  assert(!(await h.run(bad)).blocked);h.changed();
  const blocked=await h.run(bad);assert(blocked.blocked&&blocked.incident.failed);
  assert.deepEqual(h.actions,[]);
  assert.deepEqual(await h.list(),[model]);
  assert(!JSON.stringify(await h.m.status()).includes('INTERNAL_SECRET'));
});
test('Cancel continuation, manual unlock, expiration, pause, change of policy and deletion revoke pending actions',async t=>{
  for(const mode of ['cancel','manual','expire','pause','policy','off','delete']){
    const h=await harness(t);
    await h.run(bad);await h.run(bad);
    if(mode==='cancel')await h.call('cancelContinue');
    if(mode==='manual')await h.call('block',{blocked:false});
    if(mode==='expire')h.elapsed(121*minute);
    if(mode==='pause')await h.call('schedule',{scheduled:false});
    if(mode==='policy')await h.m.setPolicy({...await h.get(),items:[await h.get()],floor:45});
    if(mode==='off')await h.call('setWork',{enabled:false,consent:true});
    if(mode==='delete')await h.call('remove');
    else{
      const task=await h.get();assert(!task.incident?.waiting||mode==='expire',mode);
      await h.run(good);await h.run(good);
    }
    assert.deepEqual(h.actions,['stopping'],mode);
  }
});
test('A cancellation during recovery and an uncertain send cannot cause retries',async t=>{
  for(const mode of ['cancel','timeout']){
    const h=await harness(t);
    await h.run(bad);await h.run(bad);await h.run(good);
    let release;
    if(mode==='cancel')h.gate(new Promise(resolve=>release=resolve));
    else h.fail();
    await h.run(good,false);
    if(mode==='cancel'){
      await h.until(t=>t.incident.phase==='resuming');
      await h.call('cancelContinue');release();
    }
    await h.idle();await h.restart();await h.run(good);
    assert.deepEqual(h.actions,mode==='cancel'?['stopping']:['stopping','resuming']);
    assert(!JSON.stringify(await h.m.status()).includes('INTERNAL_SECRET'));
  }
});
test('Startup never repeats an ambiguous stop or resume after a simulated crash',async t=>{
  for(const phase of ['stopping','resuming']){
    const h=await harness(t);
    await h.run(bad);await h.run(bad);
    if(phase==='resuming'){await h.run(good);await h.run(good);}
    const before=[...h.actions];
    await h.fault(phase);await h.restart();
    assert.deepEqual(h.actions,before);
    const next=await h.get();assert(next.incident.failed&&!next.incident.waiting);
  }
});
