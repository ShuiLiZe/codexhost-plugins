import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {directory,catalogReads,checkCatalogs} from '../codex-model-guard/backend/agent-directory.mjs';
import {agents} from '../codex-model-guard/backend/agents.mjs';
import {start} from '../codex-model-guard/backend/index.mjs';

const ready=(id,models=[{ref:{id:'gpt-5.5'},label:'Test'}])=>({harnessId:id,inspection:{status:'ready',catalog:{models}}});
const off=(id,status='notInstalled')=>({harnessId:id,inspection:{status,error:{message:'private error text'}}});
const ids=data=>data.items.map(item=>item.id);
async function fixture(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'guard-menu-'));
  const dir=path.join(root,'host-extension-data','codex-model-guard');
  await mkdir(dir,{recursive:true});
  t.after(()=>rm(root,{recursive:true,force:true}));
  const settings=(file,data)=>writeFile(path.join(root,file),JSON.stringify(data));
  const controller=new AbortController();
  const answers=new Map(),commands=[],described=[];
  let clock=0,count=0,max=0;
  const cli=async(args,signal)=>{
    assert.equal(args[0],'harness');
    commands.push(args);
    if(args[1]==='list')return {harnesses:[...answers.keys()]};
    assert.equal(args[1],'inspect');
    const action=answers.get(args[2]);
    max=Math.max(max,++count);
    try{
      await delay(3,undefined,{signal});
      return typeof action==='function'?await action(signal):action;
    }finally{count--;}
  };
  const codex={list:async()=>({models:[{id:'native'}]}),close(){}};
  const name=async id=>{described.push(id);return id.toUpperCase();};
  const args={dir,cli,codex,name,now:()=>clock,stop:controller.signal};
  return {...args,controller,answers,commands,described,settings,make:o=>directory({...args,...o}),
    advance:n=>{clock+=n;},max:()=>max,count:()=>count};
}

test('Only ready and enabled Agents with selectable models appear, in CodexHost order',async t=>{
  const f=await fixture(t);
  for(const id of ['muse-app','antigravity','codex','deepseek-harness','manual-off','-invalid','bad id'])f.answers.set(id,ready(id));
  f.answers.set('requires-login',off('requires-login','unavailable'));
  f.answers.set('no-cli',off('no-cli'));
  f.answers.set('empty',ready('empty',[]));
  f.answers.set('hidden',ready('hidden',[{ref:{id:'secret-model'},hidden:true}]));
  f.answers.set('invalid',ready('invalid',[null,{ref:{}},{ref:{id:'--flag'}},{ref:{id:'invalid value'}}]));
  await f.settings('harness-enablement.json',{version:1,disabledIds:['manual-off']});
  const menu=f.make(),out=await menu.groups();
  assert.deepEqual(ids(out),['codex','deepseek-harness','antigravity','muse-app']);
  assert.equal(out.warning,'');
  assert.equal(f.max(),4);
  assert(!f.commands.some(c=>['manual-off','bad id','-invalid'].includes(c[2])));
  assert.deepEqual(f.described.sort(),ids(out).sort());
  assert(!JSON.stringify(out).includes('secret-model'));
  assert(!JSON.stringify(out).includes('private error text'));
  await f.settings('harness-display-settings-v1.json',[{agent:'antigravity',section:'main'},{agent:'codex',section:'more'}]);
  assert.deepEqual(ids(await menu.groups()),['antigravity','deepseek-harness','muse-app','codex']);
});

test('An empty or unavailable catalogue never invents a selectable Agent',async t=>{
  const f=await fixture(t);
  const d=f.make();
  assert.deepEqual(ids(await d.groups()),[]);
  f.answers.set('codex',off('codex'));
  assert.deepEqual(ids(await d.groups()),[]);
  const broken=async()=>{throw Error('private error text');};
  for(const [codex,expected] of [[f.codex,['codex']],[{list:broken},[]],[{list:async()=>({models:[]})},[]]]){
    const r=await f.make({cli:broken,codex}).groups();
    assert.deepEqual(ids(r),expected);
    assert.match(r.warning,/CLI/);assert(!r.warning.includes('private'));
  }
});

test('Concurrent views share discovery. A refresh checks readiness again and disabled IDs bypass the cache',async t=>{
  const f=await fixture(t);
  f.answers.set('a',ready('a'));f.answers.set('b',off('b'));
  const d=f.make();
  const out=await Promise.all([d.groups(),d.groups(),d.groups()]);
  assert(out.every(x=>ids(x).join()==='a'));
  assert.equal(f.commands.length,3);
  await d.groups();assert.equal(f.commands.length,4);
  f.answers.set('a',off('a'));f.answers.set('b',ready('b'));
  assert.deepEqual(ids(await d.groups(true)),['b']);
  assert(f.commands.slice(-2).every(c=>c[4]==='true'));
  await f.settings('harness-enablement.json',{version:1,disabledIds:['b']});
  assert.deepEqual(ids(await d.groups()),[]);
  await assert.rejects(d.selected('b',f.stop),/停用/);
  await f.settings('harness-enablement.json',{version:1,disabledIds:[]});
  f.answers.set('b',off('b'));f.answers.set('a',ready('a'));
  f.advance(31000);
  assert.deepEqual(ids(await d.groups()),['a']);
  f.answers.delete('a');
  assert.deepEqual(ids(await d.groups()),[]);
});

test('Disabled or unready Agents cannot enter a new batch, but saved tasks, history and schedules survive',async t=>{
  const f=await fixture(t);
  const api={},host={dataDir:f.dir,handle:(method,fn)=>{api[method]=fn;}};
  f.answers.set('mock',ready('mock'));
  const c=agents(host,{cli:f.cli,codex:f.codex});
  const stop=await start(host,{client:c,tickMs:60000});
  t.after(stop);
  const menu=await api.hostModels({agent:'mock'});
  const items=[{agent:'mock',model:'gpt-5.5',binding:menu.binding}];
  await api.quick({items,run:false});
  const saved=(await api.status()).tasks[0];
  await api.schedule({...saved,scheduled:true,consent:true});
  const file=path.join(f.dir,'guard.json'),before=await readFile(file,'utf8');
  await f.settings('harness-enablement.json',{version:1,disabledIds:['mock']});
  assert.deepEqual(ids(await api.agents({refresh:true})),[]);
  await assert.rejects(api.quick({items,run:true,consent:true}),/停用/);
  await assert.rejects(api.hostModels({agent:'mock'}),/停用/);
  await f.settings('harness-enablement.json',{version:1,disabledIds:[]});
  f.answers.set('mock',off('mock','unavailable'));
  await assert.rejects(api.quick({items,run:false}),/未|没有可选/);
  assert.equal(await readFile(file,'utf8'),before);
  assert((await api.status()).tasks[0].scheduled);
  assert(f.commands.every(args=>args[0]==='harness'));
});

test('Timeouts and mismatched IDs are isolated, retries recover, shutdown releases active inspection calls',async t=>{
  const f=await fixture(t);
  f.answers.set('good',ready('good'));f.answers.set('mismatch',ready('other'));
  f.answers.set('slow',signal=>delay(1500,null,{signal}));
  const d=f.make({budget:100});
  const data=await d.groups();
  assert.deepEqual(ids(data),['good']);
  assert.match(data.warning,/暂时隐藏/);assert.equal(f.count(),0);
  f.answers.set('slow',ready('slow'));f.answers.delete('mismatch');
  assert.deepEqual(ids(await d.groups()),['good','slow']);
  f.answers.set('slow',signal=>delay(1500,null,{signal}));
  const running=d.groups(true);
  await delay(25);f.controller.abort();
  await assert.rejects(running,{name:'AbortError'});assert.equal(f.count(),0);
});

test('A slow cold start gets one cached retry, without a second forced refresh or an inference',async t=>{
  const f=await fixture(t);
  let attempts=0;
  f.answers.set('cold',()=>{if(++attempts===1)throw Error('timeout');return ready('cold');});
  const result=await f.make().groups(true);
  assert.deepEqual(ids(result),['cold']);assert.equal(result.warning,'');
  assert.deepEqual(f.commands.slice(1).map(c=>c[4]),['true','false']);
});

test('Long directory reads survive the Host deadline, issue one-use tickets and stop cleanly',async()=>{
  let n=0,calls=0;
  const io=catalogReads(()=>String(++n),25);
  let finish;
  const work=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
  const a=await io.read('agents',undefined,work);
  assert.equal(a.readToken,'1');
  await assert.rejects(io.read('models:other',a.readToken,work),/过期/);
  const b=await io.read('agents',a.readToken,work);
  assert.equal(b.readToken,'2');
  await assert.rejects(io.read('agents',a.readToken,work),/过期/);
  finish({items:[{id:'test'}]});
  assert.deepEqual(await io.read('agents',b.readToken,work),{items:[{id:'test'}]});
  assert.equal(calls,1);
  const job=io.read('agents',undefined,work);
  io.close();
  await assert.rejects(job,/停止/);
  finish({});
});

test('Saving a batch checks one catalogue per selected Agent, cancels slow reads and rejects before writing',async()=>{
  const calls=[];
  let cancelled=false;
  const client={async list(id,signal){
    calls.push(id);
    if(id==='slow'){
      signal.addEventListener('abort',()=>{cancelled=true;},{once:true});
      await delay(800,null,{signal});
    }
    return {id};
  }};
  const map=await checkCatalogs(client,['a','b','a']);
  assert.deepEqual(calls,['a','b']);assert.equal(map.get('a').id,'a');
  await assert.rejects(checkCatalogs(client,['slow'],50),/超时/);
  assert(cancelled);
});
