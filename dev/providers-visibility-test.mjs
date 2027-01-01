import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {lab} from './providers-fixture.mjs';

const request=async(l,id,hiddenIds)=>({id,hiddenIds,visibilityRevision:(await l.agent(id)).visibility.revision});
const save=async(l,id,ids)=>l.call('saveModelVisibility',await request(l,id,ids));
const keys=async(l,id)=>(await l.agent(id)).models.map(m=>m.key);
const defaults=(newThread,delegation='')=>({mode:'defaults',defaults:{newThread,delegation}});

test('Visibility isolates Agents, groups speed variants, and preserves existing preferences across restart',async t=>{
  const l=await lab(t),before=await l.read(l.prefs);
  const pi=await l.agent('pi');
  assert.deepEqual(pi.visibility.models.map(m=>m.id),['one','two']);
  assert.equal(pi.visibility.unavailableCount,0);
  const independent=await request(l,'omp',['two']);
  await save(l,'pi',['one']);
  await l.call('saveModelVisibility',independent);
  await l.call('saveSettings',{codexHome:l.home});
  await l.restart();
  assert.deepEqual(await keys(l,'pi'),['two']);
  assert.deepEqual(await keys(l,'omp'),['one','one\x1fpriority']);
  assert.deepEqual((await l.agent('pi')).defaults,pi.defaults);
  assert.equal(await l.read(l.prefs),before);
  const list=(await l.call('listAgents')).items;
  assert.equal(list.find(i=>i.id==='pi').count,1);
  assert.equal(list.find(i=>i.id==='omp').count,1);
  assert(list.find(i=>i.id==='pi').protocols.includes('chat'));
  assert.deepEqual(list.find(i=>i.id==='antigravity').protocols,[]);
  assert.equal(l.settings().codexHome,l.home);
  await l.apply(l.plan('pi',defaults('one','two')));
  assert.equal((await l.agent('pi')).defaults.delegation,'two');
  await assert.rejects(l.plan('pi',defaults('one','one\x1fpriority')),/已隐藏/);
  await save(l,'pi',[]);
  assert.deepEqual(await keys(l,'pi'),pi.models.map(m=>m.key));
  assert.deepEqual(l.settings().modelVisibility.map(rule=>rule.id),['omp']);
});

test('Only trusted, unambiguous Host titles reach Web, including an additional ultrafast title',async t=>{
  const l=await lab(t),id='pi';
  l.catalogs[id]=[
    {ref:{id:'plain'},label:'Common',fastModel:{id:'old-fast'}},
    {ref:{id:'plain',serviceTier:'ultrafast'},label:'Original · Ultra'},
    {ref:{id:'other'},label:'Common'},
    {ref:{id:'last'},label:'Last'}
  ];
  const input=await request(l,id,['plain']);
  await l.call('saveModelVisibility',{...input,name:l.secret,label:l.secret});
  assert.deepEqual(l.settings().modelVisibility,[{id,name:'Pi',hidden:[{id:'plain',label:null,labels:['Original · Ultra'],ids:['old-fast']}]}]);
  assert.deepEqual((await l.agent(id)).visibility.models[0].ids,['old-fast']);
  assert.deepEqual(await keys(l,id),['other','last']);
  assert.deepEqual((await l.agent(id)).visibility.models.filter(m=>m.ambiguous).map(m=>m.id),['plain','other']);
  await assert.rejects(l.plan(id,defaults('old-fast')),/已隐藏/);
  await save(l,id,['plain','other']);
  assert.equal(l.settings().modelVisibility[0].hidden[0].label,'Common');
  l.state.Pi='ready';
  await l.call('listAgents');
  const item=await l.agent(id);
  assert.equal(item.visibility.ambiguousName,true);
  await save(l,id,['last']);
  assert.equal(l.settings().modelVisibility[0].name,'');
});

test('Catalog and settings revisions reject stale or forged choices without changing any visibility',async t=>{
  const l=await lab(t),op=await request(l,'pi',['two']);
  const submit=patch=>l.call('saveModelVisibility',{...op,...patch});
  for(const hiddenIds of [null,['one','one'],['one','two'],['one\x1fpriority'],['secret-model'],[{id:'two'}]]) {
    await assert.rejects(submit({hiddenIds}),/模型/);
  }
  for(const id of ['omp','../pi','hidden','missing'])await assert.rejects(submit({id}),/更新|停用/);
  l.catalogs.pi=['one','two','new'];
  await assert.rejects(submit({}),/更新/);
  assert.equal(l.settings().modelVisibility,undefined);
  const pending=await l.plan('pi',defaults('two'));
  const next=await request(l,'pi',['one']);
  await save(l,'pi',['two']);
  await assert.rejects(l.call('saveModelVisibility',next),/更新/);
  await assert.rejects(l.apply(pending),/已隐藏/);
  assert.deepEqual(await keys(l,'pi'),['one','one\x1fpriority','new']);
  assert.equal((await l.agent('pi')).defaults.newThread,'one');
});

test('Missing models keep their ID when others change, and reset restores all even if the Agent is unavailable',async t=>{
  const l=await lab(t),id='antigravity';
  await save(l,id,['one']);
  l.catalogs[id]=['one'];
  assert.deepEqual(await keys(l,id),[]);
  assert.equal((await l.agent(id)).visibility.models[0].hidden,true);
  l.catalogs[id]=['two','new'];
  assert.equal((await l.agent(id)).visibility.unavailableCount,1);
  await save(l,id,['two']);
  assert.deepEqual(l.settings().modelVisibility[0].hidden,[{id:'two',label:'two'},{id:'one',label:null}]);
  l.catalogs[id]=['one','two','new'];
  assert.deepEqual(await keys(l,id),['new']);
  l.state[id]='unavailable';
  await save(l,id,[]);
  l.state[id]='ready';
  assert.deepEqual(await keys(l,id),['one','one\x1fpriority','two','new']);
});

test('Hiding an active relay model neither changes the route nor revokes access, but prevents a new Host default',async t=>{
  const l=await lab(t),id='pi';
  await l.save();
  await l.apply(l.plan(id,{use:'catalog'}));
  const route=await l.route(id);
  l.catalogs[id]=['one',...route.refs];
  await save(l,id,[route.refs[0]]);
  assert.equal((await l.agent(id)).binding.verified,true);
  assert.deepEqual((await l.agent(id)).binding.refs,route.refs);
  const summary=(await l.call('listAgents')).items.find(i=>i.id===id);
  assert.equal(summary.binding.verified,true);
  assert.equal(summary.binding.listed,2);
  assert.deepEqual(await l.route(id),route);
  const response=await fetch('http://127.0.0.1:'+route.port+'/agent/pi/v1/models',{headers:{authorization:'Bearer '+route.token}});
  assert.deepEqual((await response.json()).data.map(m=>m.id),route.models);
  await assert.rejects(l.plan(id),/已隐藏/);
  assert.equal((await l.plan(id,{use:'catalog'})).changed,false);
  assert(!JSON.stringify(l.settings()).includes(l.secret));
  assert(!JSON.stringify(l.settings()).includes(route.token));
  await save(l,id,[]);
  await l.apply(l.plan(id));
  await save(l,id,[route.refs[0]]);
  const rebind=await l.plan(id,{models:['alpha']});
  l.catalogs[id]=['one'];
  await assert.rejects(l.apply(rebind),/更新/);
  assert.deepEqual((await l.route(id)).models,route.models);
});

test('Codex visibility checks only newly assigned Host defaults and rechecks an already prepared sync',async t=>{
  const l=await lab(t),file=path.join(l.home,'config.toml');
  const before=await l.read(file),prefs=await l.read(l.prefs);
  const target={target:'openai',model:'gpt-5.4-mini'};
  const pending=await l.configPlan({...target,syncHost:true});
  await save(l,'codex',[target.model]);
  await assert.rejects(l.applyConfig(pending),/已隐藏/);
  await assert.rejects(l.configPlan({...target,syncHost:true}),/已隐藏/);
  assert.equal(await l.read(file),before);
  await l.applyConfig(l.configPlan(target));
  assert.equal(await l.read(l.prefs),prefs);
  assert((await l.read(file)).includes(target.model));
});

test('A custom relay path rejected by the adapter leaves native model visibility usable',async t=>{
  const l=await lab(t);
  l.env.COPILOT_PROVIDERS_CONFIG=path.join(l.base,'config.json');
  await l.save();
  await save(l,'copilot',['one']);
  assert.deepEqual(await keys(l,'copilot'),['two']);
  await assert.rejects(l.plan('copilot'),/个人供应商/);
  await assert.rejects(l.read(l.env.COPILOT_PROVIDERS_CONFIG),{code:'ENOENT'});
});

test('A delayed catalog never writes in the background or resumes with a different model selection',async t=>{
  const l=await lab(t),op=await request(l,'pi',['two']);
  const catalog=Promise.withResolvers();
  l.catalogs.pi=catalog.promise;
  const {readToken}=await l.call('saveModelVisibility',op);
  assert(readToken);
  catalog.resolve(['one','two']);
  await assert.rejects(l.call('saveModelVisibility',{...op,readToken,hiddenIds:['one']}),/过期/);
  assert.equal(l.settings().modelVisibility,undefined);
  assert.deepEqual(await l.call('saveModelVisibility',{...op,readToken}),{ok:true});
  assert.deepEqual(await keys(l,'pi'),['one','one\x1fpriority']);
  await assert.rejects(l.call('saveModelVisibility',{...op,readToken}),/过期/);
});
