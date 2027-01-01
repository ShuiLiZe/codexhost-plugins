import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {lab,upstream} from './providers-fixture.mjs';
import {agentPaths} from '../codex-api-providers/backend/adapters.mjs';
import {parseDocument} from '../codex-api-providers/backend/vendor/formats.mjs';

const dsh='deepseek-harness',providerRow='@deepseek-ai/dsh-llm-pi-ai/provider';
const original='# keep this comment\r\n'+[
  {id:'llm-pi-ai',name:'@deepseek-ai/dsh-llm-pi-ai',config:{providers:{
    primary:{displayName:'Local',apiKeyEnv:'PRIVATE_MODEL_KEY',api:'openai-completions',baseURL:'http://127.0.0.1:1/v1',
      models:[{id:'alpha',name:'A',contextWindow:64000,input:['text'],reasoningEfforts:{high:'high'}},{id:'beta',name:'B'}]}}}},
  {id:'agent-default-model',config:{provider:'primary',model:'beta',reasoningEffort:'high'}},
  {id:'auxiliary-model-session-title',config:{model:{provider:'primary',model:'beta'}}},
  {id:'auxiliary-model-translation',config:{model:{provider:'primary',model:'alpha'}}},
  {id:'llm-deepseek-account',disabled:true},
  {id:'llm-deepseek',disabled:true},
  {id:'other',config:{keep:true}}
].map(m=>'- '+JSON.stringify(m)+'\r\n').join('');

async function setup(t,source=original) {
  const l=await lab(t);
  const [profile,keys]=await agentPaths(dsh,l.env);
  await l.write(profile,source);
  await l.write(keys,'PRIVATE_MODEL_KEY='+l.secret+'\n');
  const get=()=>l.call('getDshModels');
  const preview=async(keepIds,opts={})=>l.call('previewDshModels',{revision:(await get()).revision,keepIds,...opts});
  const apply=async plan=>l.call('applyDshModels',{token:(await plan).token});
  const undo=async()=>l.call('restoreDshModels',{time:(await get()).backup});
  const rows=async()=>parseDocument(await l.read(profile)).toJS();
  return {...l,profile,keys,get,preview,submit:apply,undo,rows};
}
async function endpoint(l,provider) {
  const rows=await l.rows();
  const config=rows.at(-1).insert.find(m=>m.config.displayName===provider).config;
  const lines=(await l.read(l.keys)).split(/\r?\n/);
  const auth=lines.find(x=>x.startsWith(config.apiKeyEnv+'=')).split('=')[1];
  const post=async(model,token=auth)=>fetch(config.baseURL+(config.api==='openai-responses'?'/responses':'/chat/completions'),
    {method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({model})});
  const list=async()=>fetch(config.baseURL+'/models',{headers:{Authorization:'Bearer '+auth}});
  return {auth,config,post,list};
}

test('DSH Web removes native models and replaces only referenced defaults, while preserving the source, other settings and restore',async t=>{
  const l=await setup(t);
  const preferences=await l.obj(l.prefs);
  preferences.scopes.external.newThread.byHarness[dsh]={model:{id:'primary/beta'},thinkingOptionId:'max',permissionModeId:'ask'};
  await l.write(l.prefs,preferences);
  const view=await l.get();
  assert.deepEqual(view.items.map(m=>m.id),['primary/alpha','primary/beta']);
  assert.deepEqual(view.defaults.sort(),['primary/alpha','primary/beta']);
  await assert.rejects(l.preview(['primary/alpha']),/替换/);
  await assert.rejects(l.preview(['primary/alpha'],{replacement:'primary/beta'}),/替换/);
  const plan=await l.preview(['primary/alpha'],{replacement:'primary/alpha'});
  assert.ok(plan.diff.some(x=>x.includes('session-title'))&&plan.diff.some(x=>x.includes('新会话')));
  assert.ok(!plan.diff.some(x=>x.includes('translation')));
  assert.ok(!JSON.stringify([view,plan]).includes(l.secret));
  await l.submit(plan);
  assert.ok((await l.read(l.profile)).startsWith(original));
  const rows=await l.rows(),last=id=>rows.findLast(x=>x.id===id).config;
  assert.deepEqual(last('llm-pi-ai').providers.primary.models,[rows[0].config.providers.primary.models[0]]);
  assert.deepEqual(last('agent-default-model'),{provider:'primary',model:'alpha'});
  assert.equal(last('auxiliary-model-session-title').model.model,'alpha');
  assert.equal(last('other').keep,true);
  const prefs=(await l.obj(l.prefs)).scopes.external;
  assert.deepEqual(prefs.newThread.byHarness[dsh],{model:{id:'primary/alpha'},permissionModeId:'ask'});
  assert.deepEqual(prefs.delegation,preferences.scopes.external.delegation);
  await l.restart();
  assert.deepEqual((await l.get()).items.map(m=>m.applied),[true,false]);
  assert.equal((await l.preview(['primary/alpha'])).changed,false);
  await l.undo();
  assert.equal(await l.read(l.profile),original);
  assert.deepEqual((await l.obj(l.prefs)).scopes,preferences.scopes);
  await l.undo();
  await l.submit(l.preview(['primary/alpha','primary/beta']));
  assert.equal((await l.get()).items.filter(m=>m.applied).length,2);
  assert.deepEqual((await l.get()).defaults,['primary/alpha']);
});

test('DSH undo protects Host defaults chosen after binding and accepts a surviving native model',async t=>{
  const l=await setup(t),site=await upstream(t);
  await l.save({...l.provider,name:'North',baseUrl:site.url});
  const x=(await l.get()).items.find(m=>m.provider==='lab'&&m.upstream==='alpha').id;
  await l.submit(l.preview(['primary/alpha','primary/beta',x]));
  const preferences=await l.obj(l.prefs),route=await endpoint(l,'North');
  const external=preferences.scopes.external;
  for(const kind of ['newThread','delegation']) {
    external[kind].byHarness[dsh]={model:{id:x,serviceTier:'priority'},permissionModeId:'ask'};
    preferences.revision++;
    await l.write(l.prefs,preferences);
    await assert.rejects(l.undo(),/请先更换.*默认模型/);
    assert.deepEqual(await l.obj(l.prefs),preferences);
    assert.equal((await route.post('alpha')).status,200);
    external[kind].byHarness[dsh].model={id:'primary/alpha'};
  }
  preferences.revision++;
  await l.write(l.prefs,preferences);
  await l.undo();
  assert.deepEqual(await l.obj(l.prefs),preferences);
  assert.equal(await l.read(l.profile),original);
  assert.ok(!(await l.get()).items.find(m=>m.id===x).applied);
});

test('DSH same model on two independent relays, revoked ID rejects before upstream even via former URL and on restart',async t=>{
  const l=await setup(t);
  const one=await upstream(t),two=await upstream(t);
  await l.save({...l.provider,name:'North',baseUrl:one.url,extraProtocols:['chat']});
  await l.save({...l.provider,name:'South',id:'south',baseUrl:two.url});
  const view=await l.get(),by=(id,model='alpha')=>view.items.find(m=>m.provider===id&&m.upstream===model).id;
  const a=by('lab'),b=by('south'),c=by('lab','vendor/beta');
  await l.submit(l.preview(['primary/alpha','primary/beta',a,b,c],{wireApis:{lab:'chat'}}));
  const x=await endpoint(l,'North'),y=await endpoint(l,'South');
  assert.notEqual(x.config.baseURL,y.config.baseURL);
  assert.notEqual(x.auth,y.auth);
  assert.equal((await x.post('alpha',y.auth)).status,403);
  assert.equal((await x.post('off')).status,403);
  assert.equal((await x.post('alpha')).status,200);
  assert.equal((await y.post('alpha')).status,200);
  assert.equal(one.requests[0].path,'/v1/chat/completions');
  assert.equal(two.requests[0].path,'/v1/responses');
  assert.equal(one.requests[0].headers.authorization,'Bearer '+l.secret);
  assert.ok(!JSON.stringify([await l.get(),await l.call('listProviders')]).includes(x.auth));
  await l.submit(l.preview([c,b],{replacement:b}));
  const rows=await l.rows();
  assert.deepEqual(rows.findLast(m=>m.id==='llm-pi-ai').config.providers,{});
  assert.equal(rows.findLast(m=>m.id==='agent-default-model').config.provider,y.config.provider);
  assert.equal((await x.post('alpha')).status,403);
  assert.equal(one.requests.length,1);
  assert.equal((await y.post('alpha')).status,200);
  assert.deepEqual((await (await x.list()).json()).data.map(m=>m.id),['vendor/beta']);
  await l.restart();
  assert.equal((await x.post('alpha')).status,403);
  assert.equal((await x.post('vendor/beta')).status,200);
  assert.equal(one.requests.length,2);
  const time=(await l.get()).backup,env=await l.read(l.keys);
  await l.write(l.keys,env.replace('CODEXHOST_DSH_RELAY_','RENAMED_RELAY_'));
  await assert.rejects(l.call('restoreDshModels',{time}),/外部改动/);
  assert.equal((await x.post('alpha')).status,403);
  await l.write(l.keys,env);
  await l.undo();
  assert.equal((await x.post('alpha')).status,200);
  await l.submit(l.preview(['primary/alpha','primary/beta',b]));
  assert.equal((await x.post('alpha')).status,403);
  assert.equal((await l.call('listProviders')).bindings.filter(m=>m.agent===dsh).length,1);
  assert.equal((await y.post('alpha')).status,200);
  await l.submit(l.preview(['primary/alpha','primary/beta']));
  assert.equal((await l.call('listProviders')).bindings.filter(m=>m.agent===dsh).length,0);
  assert.equal(await l.read(l.keys),'PRIVATE_MODEL_KEY='+l.secret+'\n');
  assert.equal((await l.rows()).at(-1).insert.length,0);
});

test('DSH standalone pi-ai row can be removed as a whole, protected settings and stale files cannot be overwritten',async t=>{
  const row={id:'standalone',name:providerRow,config:{provider:'native',models:[{id:'single'}]}};
  const l=await setup(t,original+'- insert: '+JSON.stringify([row])+'\n');
  const first=await l.get(),ids=first.items.filter(m=>m.id.startsWith('primary/')).map(m=>m.id);
  await assert.rejects(l.preview([...ids,'evil/unknown']),/重新选择/);
  const plan=await l.preview(ids);
  await l.write(l.profile,(await l.read(l.profile))+'# external\n');
  await assert.rejects(l.submit(plan),/预览/);
  await assert.rejects(l.preview(ids,{revision:first.revision}),/预览/);
  await l.submit(l.preview(ids));
  assert.equal((await l.rows()).findLast(m=>m.id==='standalone').disabled,true);
  await l.submit(l.preview([...ids,'native/single']));
  assert.equal((await l.rows()).findLast(m=>m.id==='standalone').config.models[0].id,'single');
  await l.write(l.profile,(await l.read(l.profile))+'# changed\n');
  await assert.rejects(l.undo(),/外部修改/);
});

test('DSH migrates an older single relay with confirmation, rejects the old token, restores it, and allows removing an invalid station',async t=>{
  const l=await setup(t);
  const site=await upstream(t);
  const source={...l.provider,name:'Only',baseUrl:site.url};
  await l.save(source);
  await l.apply(l.plan(dsh,{use:'catalog'}));
  const old=await endpoint(l,'Only'),before=await l.read(l.profile);
  const saved=(await l.get()).items.filter(m=>m.applied).map(m=>m.id);
  const plan=await l.preview(saved);
  assert.equal(before,await l.read(l.profile));
  await l.submit(plan);
  assert.equal((await old.post('alpha')).status,403);
  assert.equal((await (await endpoint(l,'Only')).post('alpha')).status,200);
  await assert.rejects(l.plan(dsh),/模型清单/);
  await l.undo();
  assert.equal(await l.read(l.profile),before);
  assert.equal((await old.post('alpha')).status,200);
  await l.submit(l.preview(saved));
  const next=await endpoint(l,'Only');
  await l.save({...source,enabled:false},true);
  assert.equal((await next.post('alpha')).status,403);
  await assert.rejects(l.preview(saved),/停用|失效|移除/);
  await l.submit(l.preview(['primary/alpha','primary/beta']));
  await assert.rejects(l.undo(),/停用/);
  assert.ok(!(await l.read(l.keys)).includes('CODEXHOST_DSH'));
});

test('DSH never republishes private headers and an unreadable grant record cannot take down other Agents',async t=>{
  const l=await setup(t);
  const source=original.replace('"apiKeyEnv"', '"headers":{"Authorization":"'+l.secret+'"},"apiKeyEnv"');
  await l.write(l.profile,source);
  const view=await l.get();
  assert.ok(view.items.every(m=>m.locked));
  assert.ok(!JSON.stringify(view).includes(l.secret));
  await assert.rejects(l.preview(['primary/alpha']),/只读/);
  await l.write(path.join(l.dir,'dsh-models.json'),'{broken');
  await l.restart();
  await assert.rejects(l.get(),/记录损坏/);
  assert.equal((await l.agent('pi')).status,'ready');
});
