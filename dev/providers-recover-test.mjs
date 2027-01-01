import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {transactions,hash,json} from '../codex-api-providers/backend/files.mjs';
import {listRemovedModels} from '../codex-api-providers/backend/recover.mjs';
import {mount} from '../codex-api-providers/page/index.mjs';
import {lab} from './providers-fixture.mjs';

const gone={id:'removed',displayName:'原显示名',prefix:'前缀 · ',sort:0,contextWindow:128000,enabled:true};
const kept={id:'kept',displayName:'保留',prefix:'',sort:3,contextWindow:null,enabled:true};
const provider={id:'sample',name:'测试',baseUrl:'https://example.invalid/v1',wireApi:'responses',
  instance:'original',defaultModel:kept.id,models:[kept]};
const prior={...provider,models:[gone,kept]};
const empty={models:[]};
const recovered={models:[{...gone,enabled:false}]};

test('The plugin can recover only the last deleted models after a restart and cannot re-enable a route by itself',async t=>{
  const l=await lab(t);
  const initial={...l.provider,models:[gone,kept],defaultModel:kept.id};
  await l.save(initial);
  const old=(await l.call('listProviders')).revision;
  await l.save({...initial,models:[kept]},true);
  await l.restart();
  await assert.rejects(l.call('listRemovedModels',{id:'lab',revision:old}),/刷新/);
  const snapshot=await l.call('listProviders');
  const data=await l.update('listRemovedModels',{id:'lab'});
  assert.deepEqual(data,recovered);
  assert.deepEqual(await l.call('listProviders'),snapshot);
  await l.save({...snapshot.providers[0],models:[kept,...data.models]},true);
  const [saved]=(await l.call('listProviders')).providers;
  assert.deepEqual(saved.models,[kept,...recovered.models]);
  assert.equal(saved.defaultModel,kept.id);
  assert.equal(saved.hasApiKey,true);
});

async function fixture(t) {
  const dir=await mkdtemp(path.join(tmpdir(),'providers-recover-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'providers.json'),tx=await transactions(dir);
  let raw=null;
  async function save(...providers) {
    const after=json({version:1,providers});
    await tx.commit('providers',[{file,before:raw,after}]);
    raw=after;
    return hash(raw);
  }
  const query=(id=provider.id,revision=hash(raw))=>listRemovedModels(tx,file,{id,revision});
  return {save,query,file,tx};
}

test('only missing model metadata is returned, without writing or exposing credentials',async t=>{
  const {save,query,file,tx}=await fixture(t);
  assert.deepEqual(await query(),empty);
  const other={...provider,id:'other',models:[kept,{id:'private'}]};
  await save({...prior,apiKey:randomUUID(),bridgeToken:randomUUID(),
    models:[{...gone,unknown:randomUUID(),apiKey:randomUUID()},kept]},other);
  assert.deepEqual(await query(),empty);
  const revision=await save({...provider,apiKey:randomUUID(),models:[{...kept,enabled:false}],defaultModel:''},other);
  const last=tx.last('providers'),bak=path.join(last.folder,'0.bak'),original=await readFile(bak);
  assert.deepEqual(await query(),recovered);
  assert.deepEqual(await query('other'),empty);
  assert.equal(hash(await readFile(file)),revision);
  assert.deepEqual(await readFile(bak),original);
  assert.equal(tx.last('providers'),last);
  await save({...provider,apiKey:randomUUID(),models:[{...kept,enabled:false}],defaultModel:''},{...other,name:'更新'});
  assert.deepEqual(await query(),empty);
  await assert.rejects(query(provider.id,revision),/刷新/);
});

test('requires the same provider, endpoint, protocol and instance, including legacy upgrades',async t=>{
  const {save,query}=await fixture(t);
  for(const change of [{id:'other'},{baseUrl:'https://other.invalid/v1'},{wireApi:'chat'},{instance:'replacement'}]) {
    await save({...prior,...change});
    await save(provider);
    assert.deepEqual(await query(),empty);
  }
  const legacy={...prior,instance:undefined};
  await save(legacy);
  await save({...provider,instance:hash(JSON.stringify([provider.id,provider.baseUrl,provider.wireApi]))});
  assert.deepEqual(await query(),recovered);
  await save(legacy);
  await save(provider);
  assert.deepEqual(await query(),empty);
});

test('rejects external changes, corrupt backups and unexpected transaction paths',async t=>{
  const {save,query,file,tx}=await fixture(t);
  await save(prior);
  await save(provider);
  const original=await readFile(file),last=tx.last('providers');
  await writeFile(file,'{}');
  await assert.rejects(query(),/外部修改/);
  await writeFile(file,original);
  await writeFile(path.join(last.folder,'0.bak'),'{}');
  await assert.rejects(query(),/备份校验失败/);
  last.items[0].file=path.join(path.dirname(file),'other.json');
  await assert.rejects(query(),/记录无效/);
});

test('fails closed on malformed models or credential text from either snapshot',async t=>{
  const {save,query}=await fixture(t);
  const secret=randomUUID();
  for(const field of [{sort:-1},{displayName:secret},{prefix:secret}]) {
    await save({...prior,bridgeToken:secret,models:[kept,{...gone,...field}]});
    await save(provider);
    await assert.rejects(query(),e=>!e.message.includes(secret)&&/排序|凭据/.test(e.message));
  }
  await save({...prior,models:[kept,{...gone,id:secret}]});
  await save({...provider,apiKey:secret});
  await assert.rejects(query(),/凭据/);
});

// Only the DOM operations used by the provider form. No browser or host backend.
class Element {
  children=[];
  dataset={};
  getRootNode(){return this.parent?.getRootNode()??this;}
  contains(node){return !!this.find(n=>n===node);}
  addEventListener(name,fn){this['on'+name]=fn;}
  classList={toggle(){}};
  append(...nodes){for(const child of nodes)if(child instanceof Element){child.parent=this;this.children.push(child);}}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
  setAttribute(key,value){this[key]=value;}
  removeAttribute(key){delete this[key];}
  querySelector(selector){return this.find(n=>n.className?.split(' ').some(s=>'.'+s===selector));}
  find(match){
    if(match(this))return this;
    for(const child of this.children){const found=child.find(match);if(found)return found;}
  }
  showModal(){this.open=true;}
  close(){if(this.open){this.open=false;this.onclose();}}
}

test('Agent page sends valid JSON on the first Host call and on slow read continuations',async t=>{
  globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};
  t.after(()=>{delete globalThis.document;});
  const root=new Element(),requests=[];
  const cleanup=await mount(root,{backend:{invoke(method,params){
    if(method==='listProviders')return {providers:[],revision:'empty'};
    requests.push({method,params});
    return requests.length===1?{readToken:'more'}:{items:[]};
  }}});
  t.after(cleanup);
  await root.find(n=>n['aria-label']==='Agent').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,JSON.parse(JSON.stringify(requests)));
  assert.deepEqual(requests.map(r=>r.method),['listAgents','listAgents']);
  assert.equal(requests[1].params.readToken,'more');
  assert.ok(root.find(n=>n['aria-label']==='重新读取'));
});

test('form stages only checked models, supports undo and explicit enabling, keeps default and draft edits',async t=>{
  globalThis.matchMedia=()=>({matches:false});
  t.after(()=>{delete globalThis.matchMedia;});
  globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};
  t.after(()=>{delete globalThis.document;});
  const root=new Element(),calls=[];
  const state={revision:'current',providers:[{...provider,models:[kept,{...gone,id:'local'}]}]};
  const cleanup=await mount(root,{backend:{invoke(method,params){
    calls.push({method,params});
    if(method==='listRemovedModels')return {models:[gone,{...gone,id:'skip'},kept]};
    return state;
  }}});
  t.after(cleanup);
  const find=label=>root.find(n=>n['aria-label']===label&&!n.hidden);
  const click=label=>find(label).onclick();
  await click('删除 local');
  await click('确认删除');
  await click('撤销删除');
  find('恢复 local').checked=true;
  await click('恢复所选');
  assert.ok(find('启用 local'));
  assert.ok(!find('撤销删除'));
  assert.equal(calls.length,1);
  find('接口协议').value='chat';
  await click('恢复模型');
  assert.equal(calls.length,1);
  find('接口协议').value='responses';
  await click('恢复模型');
  assert.deepEqual(calls.at(-1),{method:'listRemovedModels',params:{id:provider.id,revision:state.revision,pageErrors:true}});
  assert.ok(!find('恢复 kept'));
  assert.equal(find('恢复 removed').checked,false);
  await click('恢复所选');
  assert.ok(find('恢复 removed'));
  find('恢复 removed').checked=true;
  await click('恢复所选');
  assert.equal(calls.length,2);
  assert.ok(find('启用 removed'));
  assert.ok(!find('启用 skip'));
  await click('启用 local');
  await click('保存供应商');
  const {method,params}=calls.at(-1);
  assert.equal(method,'saveProvider');
  assert.equal(params.revision,state.revision);
  assert.equal(params.provider.defaultModel,kept.id);
  assert.deepEqual(params.provider.models,[kept,{...gone,id:'local'},...recovered.models]);
});
