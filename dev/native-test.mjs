import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,rm,mkdtemp,writeFile,mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {start} from '../codex-model-guard/backend/index.mjs';
import {agents} from '../codex-model-guard/backend/agents.mjs';
import {native,locate} from '../codex-model-guard/backend/native.mjs';
import {library,score} from '../codex-model-guard/backend/engine.mjs';
import {referenceFor} from '../codex-model-guard/shared/reference.mjs';
import {fixture} from './fixture.mjs';

const samples=JSON.parse(await readFile(new URL('./guard-samples.json',import.meta.url))).outputs;
const root=async t=>{
  const r=await mkdtemp(path.join(tmpdir(),'guard-native-'));
  t.after(()=>rm(r,{recursive:true,force:true}));
  return r;
};
const host={agent:'codex',agentName:'Codex',provider:'local',binding:'codex-home-lab',
  models:['nyoya-gpt-6.3-astra','gpt-5.4-mini','claude-sonnet-5'].map(id=>({id,label:id}))};
const entries=host.models.map(m=>({agent:host.agent,model:m.id,binding:host.binding}));
async function launch(t,client,dir){
  const handlers={},d=dir||await root(t);
  let time=Date.now();
  const stop=await start({dataDir:d,handle:(m,fn)=>{handlers[m]=fn;}},{client,now:()=>time,tickMs:25});
  t.after(stop);
  const status=()=>handlers.status();
  const idle=async()=>{for(let i=0;i<300;i++){if(!(await status()).active)return;await delay(40);}assert.fail('still active');};
  return {m:handlers,status,idle,stop,dir:d,move:ms=>time+=ms};
}
test('Automatic matching distinguishes variants and supports blind scoring',()=>{
  const ref=(...args)=>referenceFor(library,...args);
  assert.equal(ref('nyoya-gpt-6.3-astra'),'gpt-6.3-astra');
  assert.equal(ref('vendor/claude-opus-5-5'),'claude-opus-5.5');
  assert.equal(ref('nyoya-gpt-6','诺亚 · GPT-6 (Astra)'),'gpt-6-astra');
  assert.equal(ref('gpt-5.4-mini'),'');
  assert.equal(ref('gpt-6.3-astra-mini','GPT-6.3 Astra'),'');
  assert.equal(ref('opaque-v1','Claude Sonnet 5'),'');
  assert.equal(ref('gpt-5.5','Claude Sonnet 5'),'');
  const result=score(samples.slice(0,3),'');
  assert.equal(result.status,'identified');assert.equal(result.candidate,'claude-sonnet-5');
  assert.equal(result.expectedRank,null);
});
test('Host batches validate before saving, deduplicate and share prompts. Native routes support no proxy',async t=>{
  const batches=[];
  const c={list:async()=>host,close(){},probe:async(t,s,p,q)=>{batches.push(q);return score(samples.slice(0,3),t.expected);}};
  const {m,status,idle}=await launch(t,c);
  await assert.rejects(m.quick({run:true,items:[entries[0],entries[0]]}));
  await assert.rejects(m.quick({run:true,items:[entries[0],{...entries[1],binding:'changed'}]}));
  await assert.rejects(m.quick({run:true,items:[entries[0],{...entries[1],model:'hidden'}]}));
  assert.equal((await status()).tasks.length,0);
  const saved=await m.quick({run:false,items:entries});
  assert.equal(saved.added,3);assert.equal(batches.length,0);
  assert.equal((await m.quick({run:true,items:entries})).added,0);
  await idle();
  const {tasks,port}=await status();
  assert.equal(port,0);assert.equal(batches.length,3);
  assert.equal(batches[1],batches[0]);assert.equal(batches[2],batches[0]);
  assert.deepEqual(tasks.map(t=>t.latest.status),['severe','identified','match']);
  const first=tasks[0];assert.equal(first.route,'');
  await assert.rejects(m.block({...first,blocked:true}));
  await assert.rejects(m.profile({...first,consent:true}));
  await assert.rejects(m.save({...first,autoBlock:true}));
  await m.save({...first,expected:'',name:'自定义名称',scheduled:true,apiKey:'must-never-save'});
  assert.equal((await status()).tasks[0].hasKey,false);
});
test('Cancelling a whole batch does not charge queued tasks or start more requests',async t=>{
  let n=0;
  const {m,status,idle}=await launch(t,{list:async()=>host,close(){},probe:async(t,signal)=>{
    n++;await delay(10000,undefined,{signal});
  }});
  const {id}=await m.quick({items:entries,run:true});
  const s=await status();assert.equal(s.batch.ids.length,2);
  await assert.rejects(m.remove(s.tasks[1]),/排队/);
  await m.cancel({id,all:true});await idle();const out=await status();
  assert.equal(out.batch,null);assert.equal(n,1);
  assert.equal(out.tasks[0].latest.status,'cancelled');assert.equal(out.tasks[1].remaining,6);
});
test('Agent ordering, cross-agent selection, explicit thread consent, automatic scheduling and safe cancellation (mock Host CLI)',async t=>{
  let n=0,cancelled=0,question=false;
  const cli=async args=>{
    const [a,b]=args;
    if(a==='harness'&&b==='list')return {harnesses:['codex','antigravity','fake-harness']};
    if(a==='harness'&&b==='inspect'&&args[2]==='fake-harness')return {harnessId:args[2],inspection:{status:'notInstalled'}};
    if(a==='harness'&&b==='inspect')return {harnessId:args[2],inspection:{status:'ready',catalog:{models:[
      {ref:{id:'gemini-4-neon'},label:'Gemini Neon'}]}}};
    if(a==='delegate'&&b==='start'){
      assert.equal(args[args.indexOf('--model')+1],'gemini-4-neon');
      assert.equal(args[args.indexOf('--harness')+1],'antigravity');
      n++;return {thread:'codex://threads/mock-'+n,harnessId:'antigravity',model:'gemini-4-neon'};
    }
    assert.equal(args[2],'codex://threads/mock-'+n);
    if(b==='cancel'){cancelled++;return {};}
    assert.equal(b,'wait');
    const prompt=samples[(n-1)%3];
    return {thread:args[2],harnessId:'antigravity',pendingQuestions:question?[{}]:[],status:'completed',result:{text:prompt.text}};
  };
  const d=await root(t);
  const c=agents({dataDir:d,harnesses:{describe:async id=>({name:id.toUpperCase()})}},
    {cli,codex:{list:async()=>host,close(){},probe:async()=>score(samples.slice(0,3),'')}});
  const {m,status,idle,move}=await launch(t,c,d);
  assert.deepEqual((await m.agents()).items.map(x=>x.name),['Codex','ANTIGRAVITY']);
  const a=await m.hostModels({agent:'antigravity'});assert.equal(a.models[0].reference,'gemini-4-neon');
  await assert.rejects(m.hostModels({agent:'disabled'}));
  const items=[entries[0],{agent:a.agent,binding:a.binding,model:a.models[0].id}];
  await assert.rejects(m.quick({items,run:true}),/确认/);
  await m.quick({items,run:false});assert.equal(n,0);
  await m.quick({items,run:true,consent:true});await idle();assert.equal(n,3);
  const task=(await status()).tasks[1];
  await assert.rejects(m.schedule({...task,scheduled:true}),/确认/);
  await m.schedule({...task,scheduled:true,consent:true});question=true;move(360*60000);
  for(let i=0;i<100&&n===3;i++)await delay(25);
  await idle();
  assert.equal(n,4);assert.equal(cancelled,1);assert.equal((await status()).tasks[1].latest.status,'error');
});
test('Live Codex CLI against an isolated localhost provider, hidden models excluded and no tools',{timeout:55000},async t=>{
  const d=await root(t),home=path.join(d,'home'),dir=path.join(d,'plugin');
  let binary;try{binary=(await locate(dir)).binary;}catch{t.skip('Codex CLI not installed');return;}
  const f=await fixture(home);t.after(f.close);
  const c=agents({dataDir:dir},{codex:native(dir,async()=>({home,binary}))});
  const {m,status,idle}=await launch(t,c,dir);
  const menu=await m.hostModels({agent:'codex'});
  assert.equal(menu.models.length,6);assert.equal(menu.provider,'lab');
  assert(!menu.models.some(x=>x.id==='hidden'));
  await m.quick({items:entries.slice(0,1).map(x=>({...x,binding:menu.binding})),run:true});
  await idle();
  assert.equal(f.requests.length,3);assert(f.requests.every(x=>x.model===entries[0].model&&x.tools===0&&x.prompt.length>60));
  const task=(await status()).tasks[0];assert.equal(task.latest.candidate,'claude-sonnet-5');
  assert.equal(task.latest.status,'severe');assert.equal(task.blocked,false);
  await assert.rejects(c.probe({...task,binding:'changed'},new AbortController().signal,()=>{}),/变化/);
  assert.equal(f.requests.length,3);
});
test('Prompt hook requires fresh review and exact ID. It never changes other commands, credentials, or Codex config',async t=>{
  const d=await root(t),dir=path.join(d,'extension'),home=path.join(d,'home');
  await mkdir(home);
  const jsonFile=path.join(home,'hooks.json'),account=path.join(home,'auth.json'),config=path.join(home,'config.toml');
  const extra={matcher:'unchanged',hooks:[{type:'command',command:'other-command'}]};
  const original={hooks:{SessionStart:[],UserPromptSubmit:[extra]},custom:{key:1}};
  await writeFile(jsonFile,JSON.stringify(original));
  await writeFile(account,'local-account-sentinel');await writeFile(config,'model = "local"');
  let trusted=false,enabled=true;
  const c={list:async()=>host,home:async()=>home,close(){},probe:async(t)=>score(samples.slice(0,3),t.expected),
    hooks:async()=>[{eventName:'userPromptSubmit',command:JSON.parse(await readFile(jsonFile)).hooks.UserPromptSubmit[1].hooks[0].command,
      source:'user',sourcePath:jsonFile,handlerType:'command',async:false,enabled,trustStatus:trusted?'trusted':'untrusted'}]};
  const {m,status,idle}=await launch(t,c,dir);
  const next=async()=> (await status()).tasks[0];
  await m.quick({run:false,items:entries.slice(0,1)});
  const p=await m.hookPreview();
  assert(!p.installed&&!p.ready);assert(!JSON.stringify(p).includes('other-command'));
  const apply={digest:p.digest,install:true,consent:true};
  await assert.rejects(m.hookApply({...apply,consent:false}));
  await writeFile(jsonFile,JSON.stringify(original)+' ');
  await assert.rejects(m.hookApply(apply),/预览/);
  await m.hookApply({...apply,digest:(await m.hookPreview()).digest});
  assert(!((await m.hookPreview()).ready));
  assert.deepEqual(JSON.parse(await readFile(jsonFile)).hooks.UserPromptSubmit[0],extra);
  await assert.rejects(m.block({...await next(),blocked:true}),/信任/);
  await assert.rejects(m.save({...await next(),autoBlock:true}),/信任/);
  trusted=true;
  assert((await m.hookPreview()).ready);
  await m.save({...await next(),floor:50,required:1,autoBlock:true});
  enabled=false;
  await m.run(await next());await idle();
  assert(!(await next()).blocked);assert((await next()).latest.policy.unavailable);
  enabled=true;
  await m.run(await next());await idle();
  const blocked=await next();
  assert(blocked.blocked&&blocked.latest.auto);
  const script=path.join(dir,'prompt-guard.mjs'),file=path.join(dir,'blocked-models.json');
  const submit=(model,event='UserPromptSubmit')=>execFileSync(process.execPath,[script],{
    input:JSON.stringify({hook_event_name:event,model,prompt:'private-sample-do-not-store'}),encoding:'utf8',windowsHide:true});
  assert.deepEqual(JSON.parse(await readFile(file)),[blocked.model]);
  const denial=submit(blocked.model);assert.equal(JSON.parse(denial).decision,'block');
  assert(!denial.includes('private-sample'));
  assert.equal(submit('gpt-6.3-astra'),'');assert.equal(submit(blocked.model+'-other'),'');
  assert.equal(submit(blocked.model,'SessionStart'),'');
  const remove=async()=>m.hookApply({install:false,consent:true,digest:(await m.hookPreview()).digest});
  await assert.rejects(remove(),/恢复/);
  await m.block({...blocked,blocked:false});assert.equal(submit(blocked.model),'');
  await m.save({...await next(),autoBlock:false});
  await m.block({...await next(),blocked:true});await m.remove(await next());
  assert.equal(submit(blocked.model),'');
  await remove();
  assert.deepEqual(JSON.parse(await readFile(jsonFile)),original);
  await assert.rejects(readFile(file));await assert.rejects(readFile(script));
  assert.equal(await readFile(account,'utf8'),'local-account-sentinel');
  assert.equal(await readFile(config,'utf8'),'model = "local"');
});
test('Untrusted hooks are detected through the real CLI. Removing the only hook restores the absent file',async t=>{
  const d=await root(t),home=path.join(d,'home'),dir=path.join(d,'plugin');
  let binary;try{binary=(await locate(dir)).binary;}catch{t.skip('CLI unavailable');return;}
  const f=await fixture(home);t.after(f.close);
  const c=agents({dataDir:dir},{codex:native(dir,async()=>({home,binary}))});
  const {m}=await launch(t,c,dir);
  const set=async install=>m.hookApply({install,consent:true,digest:(await m.hookPreview()).digest});
  await set(true);
  const p=await m.hookPreview();assert(!p.ready);assert.match(p.reason,/信任/);
  await set(false);
  await assert.rejects(readFile(path.join(home,'hooks.json')));
  assert.equal(f.requests.length,0);
});
