import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,readFile,writeFile,rm,readdir,mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {start} from '../codex-model-guard/backend/index.mjs';
import {json,transactions} from '../codex-model-guard/backend/files.mjs';
import {agents} from '../codex-model-guard/backend/agents.mjs';
import {day,simulate} from '../codex-model-guard/shared/rules.mjs';
import {initialDefaults} from '../codex-model-guard/shared/defaults.mjs';

const models=['vendor-gpt-6.3-astra','gpt-5.5','opaque-v1','claude-sonnet-5'];
const catalog={agent:'codex',agentName:'Codex',binding:'lab',provider:'fixture',models:models.map(id=>({id,label:id}))};
const other={...catalog,agent:'test',agentName:'Other',binding:'lab-other'};
const item=(idx=0,c=catalog)=>({agent:c.agent,binding:c.binding,model:models[idx],revision:null});
const custom={...initialDefaults,scheduled:true,interval:30,limit:48,floor:30.5,timeout:300,required:2};
const sample={status:'severe',scored:true,confidence:.98,expectedProbability:.01,expectedRank:2,
  candidate:'claude-sonnet-5',family:'claude',detail:{groups:[{text:'synthetic 1 2 3'}],rows:[]}};
const dir=async t=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'guard-v10-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  return folder;
};
async function lab(t,init){
  const dataDir=await dir(t);
  const file=path.join(dataDir,'guard.json');
  let time=Date.now(),runs=0,close,menu=catalog;
  const m={};
  const client={list:async a=>a==='test'?other:menu,close(){},probe:async()=>{runs++;return structuredClone(sample);}};
  const launch=async()=>{
    if(close)await close();
    close=await start({dataDir,handle:(key,fn)=>m[key]=fn},{client,now:()=>time,tickMs:60000});
  };
  if(init)await init(dataDir,file,time);
  await launch();
  t.after(()=>close());
  const get=async n=>(await m.status()).tasks[n??0];
  const add=async (n=0)=>m.quick({run:false,items:[item(n)]});
  const run=async()=>{
    await m.run(await get());
    for(let i=0;i<100;i++){if(!(await m.status()).active)return get();await delay(10);}
    assert.fail('not idle');
  };
  return {m,get,add,run,launch,dataDir,file,move:n=>time+=n,runs:()=>runs,menu:m=>menu=m,clock:()=>time};
}

test('Defaults persist without modifying existing schedules, spending or enabling protection',async t=>{
  const {m,get,launch,add,runs}=await lab(t);
  assert.deepEqual((await m.status()).defaults,initialDefaults);
  await add();
  const original=await get(),before=await m.status();
  for(const bad of [{floor:.01},{limit:97},{rule:'bad'},{rule:'severe',required:1},{interval:0},
    {required:6},{scheduled:1},{timeout:29},{threshold:89},{floor:null},{interval:'30'},{timeout:undefined}]){
    await assert.rejects(m.saveDefaults({...custom,...bad}));
  }
  assert((await m.status({since:before.cursor})).unchanged);
  const defaults=await m.saveDefaults({...custom,autoBlock:true,work:{parallel:true},apiKey:'synthetic-secret'});
  assert(!('autoBlock' in defaults||'apiKey' in defaults||'work' in defaults));
  assert.deepEqual({...defaults,revision:'initial'},custom);
  assert(!(await m.status({since:before.cursor})).unchanged);
  await assert.rejects(m.saveDefaults(custom),/已更新/);
  await launch();
  assert.deepEqual(await get(),original);assert.deepEqual((await m.status()).defaults,defaults);
  await add(1);
  const manual=await get(1);
  assert.equal(manual.interval,30);assert.equal(manual.timeout,300);
  assert.equal(manual.floor,30.5);assert.equal(manual.rule,'expected');
  assert(!manual.scheduled&&!manual.autoBlock);
  const request={run:false,items:[{...item(),revision:original.revision},item(2)],scheduled:true,defaultsRevision:defaults.revision};
  await assert.rejects(m.quick(request),/请确认/);
  await assert.rejects(m.quick({...request,confirmSchedule:true,run:true}),/请确认/);
  await assert.rejects(m.quick({...request,confirmSchedule:true,defaultsRevision:'initial'}),/已更新/);
  await assert.rejects(m.quick({...request,confirmSchedule:true,items:[item(1)]}),/已变化/);
  await assert.rejects(m.quick({...request,confirmSchedule:true,items:[item(1,other)]}),/请确认/);
  const result=await m.quick({...request,confirmSchedule:true});
  assert.equal(result.added,1);assert.deepEqual(await get(),original);
  const blind=await get(2);
  assert.equal(blind.rule,'top');assert.equal(blind.expected,'');assert(blind.scheduled);
  assert(!blind.autoBlock);assert.equal(blind.limit,48);assert.equal(runs(),0);
  await m.saveDefaults({...initialDefaults,revision:defaults.revision});
  assert.deepEqual(await get(2),blind);
});

test('Editing a running plan retargets the same task and carries only rolling cost and configuration',async t=>{
  const {m,add,get,run,move,menu,clock,runs,launch}=await lab(t);
  await add();
  await m.save({...await get(),expected:'claude-sonnet-5',scheduled:true,interval:30,limit:48,timeout:240,floor:30,required:2});
  const a=await run(),prev=await m.status();
  assert.equal(a.strikes,1);assert(a.latest);assert.equal(a.remaining,47);
  move(1250);
  const target={...a,model:models[1],expected:'',name:'new model'};
  await assert.rejects(m.save(target),/确认更换/);
  await assert.rejects(m.save({...target,model:'missing',confirmTarget:true}),/模型已变化/);
  await assert.rejects(m.save({...target,expected:a.expected,confirmTarget:true}),/参考型号/);
  await assert.rejects(m.save({...target,autoBlock:true,confirmTarget:true}),/单独确认/);
  menu({...catalog,binding:'stale'});
  await assert.rejects(m.save({...target,confirmTarget:true}),/已变化/);
  menu(catalog);assert.deepEqual((await m.status()).events,prev.events);
  const result=await m.save({...target,confirmTarget:true});
  assert.equal(result.id,a.id);assert(result.archiveId);
  await launch();
  const b=await get(),s=await m.status();
  assert.equal(b.expected,'gpt-5.5');assert.equal(b.model,models[1]);assert(b.autoReference);
  assert(b.scheduled&&!b.blocked&&!b.work&&!b.incident&&!b.latest&&!b.autoBlock);
  for(const k of ['interval','floor','limit','required','timeout','remaining','id'])assert.equal(a[k],b[k]);
  assert.equal(b.strikes,0);assert.equal(b.targetSince,clock());assert.equal(b.dueAt,clock()+30*60000);
  assert.equal(s.events.length,1);assert.equal(s.archives[0].reason,'switched');
  const rows=await m.archiveEvents({id:result.archiveId});
  assert.equal(rows.events.length,prev.events.length);assert.equal(rows.events[0].eventId,a.latest.eventId);
  assert.equal(simulate(b,s.events).rounds.length,0);
  await assert.rejects(m.save({...target,confirmTarget:true}),/任务已更新/);
  await add(0);
  await assert.rejects(m.save({...b,model:models[0],expected:'',confirmTarget:true}),/已存在/);
  await m.save({...b,model:models[2],expected:'',confirmTarget:true});
  assert.equal((await get()).rule,'top');
  menu({...catalog,binding:'new-route'});
  const current=await get();
  await m.save({...current,binding:'new-route',expected:'',confirmTarget:true});
  assert.equal((await m.status()).archives.length,3);
  assert.equal(runs(),1);
});

test('Agent transition needs fresh credentials scope and explicit visible-session consent',async t=>{
  const {m,add,get}=await lab(t);await add();
  const p={...await get(),agent:'test',binding:other.binding,scheduled:true,expected:'',confirmTarget:true};
  await assert.rejects(m.save(p),/确认/);
  await assert.rejects(m.save({...p,consent:true,autoBlock:true}),/仅支持告警/);
  await m.save({...p,consent:true});
  const next=await get();
  assert.equal(next.agent,'test');assert.equal(next.agentName,'Other');assert(next.scheduled);
  assert.equal((await m.status()).archives[0].agent,'codex');
});

test('Deletion retains independent details across a restart, with live tasks using the same name and model',async t=>{
  const {m,add,run,launch,move,dataDir}=await lab(t);await add();const task=await run();
  const before=await m.historyDetail(task.latest),result=await m.remove(task);
  const live=await m.status();
  assert.equal(live.tasks.length,0);assert.equal(live.events.length,0);
  const arc=live.archives[0];assert.equal(arc.id,result.archiveId);
  assert.equal(arc.count,2);assert.equal(arc.details,1);assert.equal(arc.probes,1);
  assert(!JSON.stringify(arc).includes('synthetic'));
  move(9*day);await launch();await add();await run();
  const repeated=await m.status();
  assert.equal(repeated.tasks.length,1);assert.notEqual(repeated.tasks[0].id,task.id);
  const rows=await m.archiveEvents(arc);
  assert.equal(rows.next,null);assert(rows.events[0].hasDetail&&!rows.events[0].detail);
  assert.deepEqual(await m.historyDetail(rows.events[0]),{...before,archiveId:arc.id});
  await assert.rejects(m.historyDetail({eventId:before.eventId}),/已移除/);
  await assert.rejects(m.archiveEvents({id:'../guard'}));
  await assert.rejects(m.purgeArchive({...arc,confirm:false}));
  await assert.rejects(m.purgeArchive({...arc,confirm:true,revision:'x'}));
  await m.purgeArchive({...arc,confirm:true});
  await assert.rejects(m.archiveEvents(arc));await assert.rejects(m.historyDetail(rows.events[0]));
  assert(!(await readdir(dataDir)).includes(arc.id+'.json'));
  await launch();assert.deepEqual((await m.status()).tasks,repeated.tasks);
  assert.deepEqual((await m.legacyPreview()).items,[]);
});

test('A disabled model cannot be swapped, a failed archive write leaves the task and token intact',async t=>{
  const {m,get,file,dataDir}=await lab(t);
  const settings={...initialDefaults,baseUrl:'http://127.0.0.1:54321/v1',apiKey:'fixture-sensitive-token',stream:true,autoBlock:false,
    model:models[0],expected:'',name:'private',wireApi:'responses'};
  await m.save(settings);
  await m.block({...await get(),blocked:true});
  const blocked=await get();
  await assert.rejects(m.save({...settings,id:blocked.id,revision:blocked.revision,model:models[1],confirmTarget:true}),/先恢复旧模型/);
  assert((await get()).blocked);
  const original=await readFile(file,'utf8');
  await writeFile(file,original+' ');
  await assert.rejects(m.remove(blocked),/文件在预览后/);
  assert.deepEqual(await get(),blocked);assert.equal((await m.status()).archives.length,0);
  assert(!(await readdir(dataDir)).some(f=>f.startsWith('arc-')));
  await writeFile(file,original);
  const {archiveId}=await m.remove(blocked);
  const arch=path.join(dataDir,archiveId+'.json');
  const body=await readFile(arch,'utf8');
  assert(!body.includes(settings.apiKey));assert(!body.includes('baseUrl'));assert(!body.includes('access'));
  await writeFile(arch,body+' ');
  await assert.rejects(m.archiveEvents({id:archiveId}),/归档校验/);
  await assert.rejects(m.purgeArchive({...((await m.status()).archives[0]),confirm:true}),/归档校验/);
  assert.equal(await readFile(arch,'utf8'),body+' ');
});

async function oldDeletion(dataDir,file,time){
  const id='1234567890abcdef',name='Archived model',model=models[0];
  const task={id,name,agent:'codex',agentName:'Codex',native:true,scheduled:true,blocked:true,
    apiKey:'old-secret',binding:'old',model,work:{hours:12},access:'old-token'};
  const events=Array.from({length:87},(_,i)=>({id,type:'probe',eventId:'sample-'+i,name,model,time:time-i,
    detail:{groups:[{text:'synthetic-'+i}]}}));
  const old=json({version:1,tasks:[task],events,port:0});
  const live=json({version:1,tasks:[],events:[],port:0});
  await writeFile(file,old);
  const tx=await transactions(dataDir);await tx.commit('guard',[{file,before:old,after:live}]);
}

test('Verified legacy deletion can be restored once as reports only. Tampering, duplicate restore and resurrection fail',async t=>{
  const {m,get,add,runs,launch,dataDir}=await lab(t,oldDeletion);
  await add();
  const live=await get();
  const preview=await m.legacyPreview();assert.equal(preview.items.length,1);
  const x=preview.items[0];
  assert(!JSON.stringify(x).includes('old-secret'));assert.equal(x.probes,87);
  await assert.rejects(m.restoreArchive({key:'../guard',confirm:true}));
  await assert.rejects(m.restoreArchive({key:x.key}));
  const {id}=await m.restoreArchive({key:x.key,confirm:true});
  await assert.rejects(m.restoreArchive({key:x.key,confirm:true}));
  assert.deepEqual(await get(),live);
  const {archives}=await m.status();
  assert.equal(archives[0].reason,'legacy');
  let offset=0;const rows=[];
  do {
    const page=await m.archiveEvents({id,offset});
    assert(page.events.length<=40);
    rows.push(...page.events);offset=page.next;
  }while(offset!==null);
  assert.equal(rows.length,87);assert.equal(rows[0].hasDetail,true);
  assert.equal((await m.historyDetail(rows.at(-1))).detail.groups[0].text,'synthetic-86');
  const data=await readFile(path.join(dataDir,id+'.json'),'utf8');
  assert(!/old-secret|old-token|binding|scheduled|work/.test(data));
  await m.purgeArchive({...archives[0],confirm:true});await launch();
  assert.deepEqual((await m.legacyPreview()).items,[]);assert.equal((await m.status()).archives.length,0);
  assert.deepEqual(await get(),live);assert.equal(runs(),0);
  const base=path.join(dataDir,'history'),backup=path.join(base,(await readdir(base)).sort()[0],'0.bak');
  await writeFile(backup,'{}');
  await assert.rejects(m.legacyPreview(),/备份校验/);
});

test('Native Codex cannot bypass the disabled Agent list via edit or fallback',async t=>{
  const folder=await dir(t),dataDir=path.join(folder,'host-extension-data','codex-model-guard');
  await mkdir(dataDir,{recursive:true});
  await writeFile(path.join(folder,'harness-enablement.json'),json({version:1,disabledIds:['codex']}));
  const client=agents({dataDir},{cli:async()=>{throw Error();},codex:{list:async()=>catalog,close(){}}});
  t.after(()=>client.close());
  assert.deepEqual((await client.groups()).items,[]);
  await assert.rejects(client.list('codex'),/停用/);
});
