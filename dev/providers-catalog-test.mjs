import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {lab,upstream} from './providers-fixture.mjs';
import {configManager} from '../codex-api-providers/backend/config.mjs';
import {refKey} from '../codex-api-providers/backend/host.mjs';

const catalog=l=>path.join(l.home,'models.json');
const change=(id,action)=>({catalogChanges:[{id,action}]});
const apply=(l,options)=>l.applyConfig(l.configPlan(options));

function hostModel(id,serviceTier) {
  const ref=serviceTier?{id,serviceTier}:{id};
  return {ref,key:refKey(ref),label:id,thinking:['high']};
}

async function filterFor(l) {
  const {providers}=await l.call('listProviders');
  return configManager({dir:l.dir,home:()=>l.home,providers:()=>providers}).filterModels;
}

test('Agent keeps only selected models on the single Codex bridge, without changing another Agent on the same upstream',async t=>{
  const l=await lab(t),source=await upstream(t);
  const supplier={...l.provider,baseUrl:source.url,restrictModels:true};
  await l.save(supplier);
  await apply(l,{target:'lab',syncHost:true});
  await l.apply(l.plan('pi',{use:'catalog',models:['alpha']}));
  const pi=await l.route('pi');
  const db=await l.obj(path.join(l.dir,'providers.json'));
  const root='http://127.0.0.1:'+db.chatPort;
  const headers=agent=>({authorization:'Bearer '+(agent?pi.token:db.providers[0].bridgeToken)});
  const list=async()=> (await (await fetch(root+'/lab/v1/models',{headers:headers(false)})).json()).data.map(m=>m.id);
  const call=async(model,agent=false,compact=false)=>{
    const path=(agent?'/agent/pi/v1/responses':'/lab/v1/responses')+(compact?'/compact':'');
    const response=await fetch(root+path,{method:'POST',headers:headers(agent),body:JSON.stringify({model,input:'ok'})});
    await response.text();
    return response.status;
  };
  const catalog=()=>l.call('getCatalog');
  const view=await catalog();
  assert.equal(view.strict,true);
  assert.deepEqual(view.items.map(m=>[m.id,m.applied,m.provider]),[['alpha',true,'lab'],['vendor/beta',true,'lab']]);
  const keepIds=['vendor/beta'];
  for(const params of [{keepIds:[]},{keepIds:['alpha','alpha']},{keepIds:['gpt-5.5']},{keepIds},
    {keepIds,replacement:'alpha'},{keepIds,catalogChanges:[{id:'alpha',action:'show'}]}])
    await assert.rejects(l.configPlan(params),/保留|默认模型/);
  await assert.rejects(l.configPlan({keepIds,catalogRevision:'old'}),/更新/);
  const plan=await l.configPlan({keepIds,replacement:'vendor/beta'});
  assert.equal(plan.hostFile,l.prefs);
  assert.match(plan.diff,/Host · 新会话/);
  assert.match(plan.diff,/Host · 委派/);
  await l.applyConfig(plan);
  assert.equal((await l.call('getConfig')).model,keepIds[0]);
  assert.deepEqual(await list(),keepIds);
  assert.equal(await call('alpha'),403);
  assert.equal(await call('auto/alpha'),403);
  assert.equal(await call('auto/alpha',false,true),403);
  assert.equal(await call('auto/alpha',true),403);
  assert.equal(await call('alpha',true,true),403);
  assert.equal(source.requests.length,0);
  assert.equal(await call('alpha',true),200);
  assert.equal(await call(keepIds[0]),200);
  assert.deepEqual(source.requests.map(r=>r.body.model),['alpha',keepIds[0]]);
  await l.restart();
  assert.deepEqual(await list(),keepIds);
  assert.equal(await call('alpha'),403);
  assert.deepEqual((await catalog()).items.map(m=>[m.id,m.applied]),[['alpha',false],['vendor/beta',true]]);
  await l.call('restoreBackup',{time:(await l.call('getConfig')).backup.time});
  assert.equal((await l.call('getConfig')).model,'alpha');
  assert.equal(await call('alpha'),200);
  await setHostModel(l,'delegation',{id:'auto/alpha'});
  assert.equal((await catalog()).literalAutoIds,undefined);
  await apply(l,{keepIds:['alpha']});
  assert.equal((await l.call('getConfig')).defaults.delegation,'auto/alpha');
  assert.equal(await call('auto/alpha'),200);
  assert.equal(await call('auto/alpha',false,true),200);
  assert.deepEqual(source.requests.slice(-2).map(r=>[r.path,r.body.model]),
    [['/v1/responses','alpha'],['/v1/responses/compact','alpha']]);
  await l.save({...supplier,models:[...supplier.models,{id:'later'}]},true);
  assert((await catalog()).items.some(m=>m.id==='later'&&!m.applied));
  assert.equal(await call('later'),403);
  await apply(l,{keepIds:['alpha','later']});
  assert.equal(await call('later'),200);
  assert.equal(await call('vendor/beta'),403);
  await setHostModel(l,'newThread',{id:'later'});
  await assert.rejects(l.call('restoreBackup',{time:(await l.call('getConfig')).backup.time}),/Host/);
  assert.equal(await call('later'),200);
  const file=path.join(l.home,'config.toml');
  await l.write(file,(await l.read(file)).replace('wire_api = "responses"','wire_api = "chat"'));
  await l.restart();
  assert.equal(await call('vendor/beta'),403);
  assert.equal(await call('later'),403);
  assert.equal(await call('alpha',true),200);
});

test('A literal auto/ model never falls back when disabled, deselected or dropped by a supplier',async t=>{
  const l=await lab(t),source=await upstream(t);
  const literal='auto/alpha';
  const supplier={...l.provider,baseUrl:source.url,restrictModels:true};
  const exact=enabled=>({...supplier,models:[...supplier.models,{id:literal,enabled}]});
  await l.save(exact(false));
  await apply(l,{target:'lab',syncHost:true});
  const replace=async()=>{
    await setHostModel(l,'delegation',{id:literal});
    const view=await l.call('getCatalog');
    assert.deepEqual(view.literalAutoIds,[literal]);
    assert(!view.items.some(m=>m.id===literal));
    await assert.rejects(l.configPlan({keepIds:['alpha']}),/默认模型/);
    const plan=await l.configPlan({keepIds:['alpha'],replacement:'alpha'});
    assert.match(plan.diff,/委派\s+auto\/alpha → alpha/);
    assert(!plan.diff.includes('新会话'));
    await l.applyConfig(plan);
    assert.equal((await l.call('getConfig')).defaults.delegation,'alpha');
  };
  await replace();
  const db=await l.obj(path.join(l.dir,'providers.json'));
  const send=async(model=literal)=>{
    const response=await fetch('http://127.0.0.1:'+db.chatPort+'/lab/v1/responses/compact',{method:'POST',
      headers:{authorization:'Bearer '+db.providers[0].bridgeToken},body:JSON.stringify({model,input:'test'})});
    await response.text();
    return response.status;
  };
  assert.equal(await send(),403);
  await l.save(exact(true),true);
  assert.equal(await send(),403);
  assert.equal(source.requests.length,0);
  await apply(l,{keepIds:['alpha',literal]});
  assert.equal(await send(),200);
  await l.save(exact(false),true);
  await replace();
  assert.equal(await send(),403);
  await l.save(exact(true),true);
  assert.equal(await send(),403);
  await apply(l,{keepIds:['alpha',literal]});
  await l.save(supplier,true);
  assert.equal(await send(),403);
  await replace();
  await l.restart();
  await replace();
  assert.equal(await send(),403);
  assert.equal(await send('alpha'),200);
  assert.deepEqual(source.requests.map(r=>r.body.model),[literal,'alpha']);
});

test('A direct non-plugin route is read-only for enforced Agent selections',async t=>{
  const l=await lab(t);
  const before=await l.read(path.join(l.home,'config.toml'));
  const view=await l.call('getCatalog');
  assert.equal(view.strict,false);
  assert.match(view.modeHint,/无法限制/);
  await assert.rejects(l.configPlan({keepIds:['gpt-5.5']}),/无法限制/);
  assert.equal(await l.read(path.join(l.home,'config.toml')),before);
});

test('Undo and redo a switch from a saved bridge selection to direct Codex',async t=>{
  const l=await lab(t);
  const undo=async()=>l.call('restoreBackup',{time:(await l.call('getConfig')).backup.time});
  await l.save({...l.provider,restrictModels:true});
  await apply(l,{target:'lab',syncHost:true});
  await apply(l,{keepIds:['alpha']});
  await apply(l,{target:'openai',model:'gpt-5.5',syncHost:true,...change('gpt-5.5','restore')});
  await undo();
  assert.deepEqual((await l.call('getCatalog')).items.filter(m=>m.applied).map(m=>m.id),['alpha']);
  await undo();
  assert.equal((await l.call('getConfig')).model,'gpt-5.5');
  assert.equal((await l.call('getCatalog')).strict,false);
});

test('Codex Agent picker and preference writes enforce the applied relay and directory together',async t=>{
  const l=await lab(t);
  l.catalogs.codex=['alpha','vendor/beta','gpt-5.5','off'];
  await l.save({...l.provider,restrictModels:true});
  await apply(l,{target:'lab',syncHost:true});
  const keys=async()=> (await l.agent('codex')).models.map(m=>m.key);
  assert.deepEqual(await keys(),['alpha','alpha\x1fpriority','vendor/beta']);
  const choose=newThread=>l.plan('codex',{mode:'defaults',defaults:{newThread,delegation:'alpha'}});
  await assert.rejects(choose('gpt-5.5'),/更新/);
  const preview=await choose('vendor/beta');
  const data=await l.obj(catalog(l));
  data.models.find(m=>m.slug==='vendor/beta').visibility='hide';
  await l.write(catalog(l),data);
  await assert.rejects(l.apply(preview),/更新/);
  assert.equal((await l.agent('codex')).defaults.newThread,'alpha');
  await l.save({...l.provider,restrictModels:true,baseUrl:'https://other.example/v1'},true);
  assert.deepEqual(await keys(),[]);
});

for(const wireApi of ['responses','chat'])test('Applied '+wireApi+' bridge filters stale Host choices by ID and preserves tiers',async t=>{
  const l=await lab(t);
  const provider={...l.provider,wireApi,restrictModels:true,models:[{id:'alpha'},{id:'off',enabled:false}]};
  await l.save(provider);
  const filter=await filterFor(l);
  const cached=[hostModel('gpt-5.5'),hostModel('alpha','priority'),hostModel('off'),hostModel('alpha'),hostModel('alpha','ultrafast')];
  const plan=await l.configPlan({target:'lab',syncHost:true});
  assert.deepEqual(await filter(cached),cached);
  await l.applyConfig(plan);
  const result=await filter(cached);
  assert.deepEqual(result,[cached[1],cached[3],cached[4]]);
  assert.equal(result[0],cached[1]);
  assert.deepEqual(await filter([cached[0]]),[]);
  await l.save({...provider,enabled:false},true);
  const disabled=await filterFor(l);
  assert.deepEqual(await disabled(cached),[]);
});

test('A bridge allowlist cannot bring back a hidden or removed catalog entry',async t=>{
  const l=await lab(t);
  await l.save({...l.provider,restrictModels:true,models:[{id:'alpha'},{id:'beta'},{id:'gamma'}]});
  await apply(l,{target:'lab',syncHost:true,catalogChanges:[{id:'beta',action:'hide'},{id:'gamma',action:'remove'}]});
  const filter=await filterFor(l),alpha=hostModel('alpha');
  assert.deepEqual(await filter([hostModel('beta'),alpha,hostModel('gamma','priority')]),[alpha]);
});

test('A direct or unmanaged provider does not inherit a saved bridge whitelist',async t=>{
  const l=await lab(t);
  await l.save();
  await apply(l,{target:'lab'});
  await l.save({...l.provider,restrictModels:true},true);
  const filter=await filterFor(l),cached=[hostModel('gpt-5.5'),hostModel('other','priority')];
  assert.deepEqual(await filter(cached),cached);
  await apply(l,{target:'lab',syncHost:true});
  assert.deepEqual(await filter(cached),[]);
  await l.write(path.join(l.home,'config.toml'),'model_provider = "lab"\n[model_providers.lab]\nbase_url = "https://manual.example.test/v1"\n');
  assert.deepEqual(await filter(cached),cached);
});

test('Only applied catalog changes suppress cached models, including restored native hidden rows',async t=>{
  const l=await lab(t),data=await l.obj(catalog(l));
  data.models.push({slug:'native',visibility:'none'});
  await l.write(catalog(l),data);
  const filter=await filterFor(l);
  const cached=[hostModel('gpt-5.4-mini','priority'),hostModel('native'),hostModel('gpt-6.3-astra'),hostModel('other')];
  await apply(l,change('native','show'));
  const plan=await l.configPlan({catalogChanges:[{id:'gpt-5.4-mini',action:'hide'},
    {id:'gpt-6.3-astra',action:'remove'},{id:'native',action:'restore'}]});
  assert.deepEqual(await filter(cached),cached);
  await l.applyConfig(plan);
  assert.deepEqual(await filter(cached),[cached[3]]);
  await apply(l,change('gpt-6.3-astra','restore'));
  assert.deepEqual(await filter(cached),[cached[2],cached[3]]);
});

async function setHostModel(l,kind,model) {
  const prefs=await l.obj(l.prefs);
  prefs.scopes.external[kind].byHarness.codex={model};
  prefs.revision++;
  await l.write(l.prefs,prefs);
}

for(const visibility of ['hide','none'])test('Restoring '+visibility+' protects Codex and Host until both have replacements',async t=>{
  const l=await lab(t),id='native',other='gpt-5.5';
  const row={slug:id,visibility,extra:{keep:true}};
  const data=await l.obj(catalog(l));
  data.models.push(row);
  await l.write(catalog(l),data);
  await apply(l,{...change(id,'show'),target:'openai',model:id,syncHost:true});
  const restore=change(id,'restore');
  await assert.rejects(l.configPlan(restore),/默认模型/);
  const replace={...restore,target:'openai',model:other};
  await assert.rejects(l.configPlan(replace),/Host.*委派/);
  assert.equal((await l.obj(catalog(l))).models.at(-1).visibility,'list');
  await apply(l,{...replace,syncHost:true});
  const info=await l.call('getConfig');
  assert.equal(info.model,other);
  assert.deepEqual(info.defaults,{newThread:other,delegation:other});
  assert.deepEqual((await l.obj(catalog(l))).models.at(-1),row);
});

test('Unrelated edits tolerate an already hidden default and a missing Host reference',async t=>{
  const l=await lab(t),id='gpt-5.5';
  const data=await l.obj(catalog(l));
  data.models.find(m=>m.slug===id).visibility='hide';
  await l.write(catalog(l),data);
  await setHostModel(l,'delegation',{id:'unlisted'});
  const before=await l.read(l.prefs);
  await apply(l,change('gpt-5.4-mini','remove'));
  assert.equal((await l.call('getConfig')).model,id);
  assert.equal(await l.read(l.prefs),before);
  assert.equal((await l.configPlan()).changed,false);
});

test('An existing hide rule does not block unrelated edits but prevents assigning the hidden model',async t=>{
  const l=await lab(t),id='gpt-5.4-mini';
  await apply(l,change(id,'hide'));
  await setHostModel(l,'delegation',{id});
  await apply(l,change('gpt-6.3-astra','remove'));
  await assert.rejects(l.configPlan({target:'openai',model:id}),/默认模型/);
  await apply(l,{target:'openai',model:id,...change(id,'restore')});
  assert.equal((await l.call('getConfig')).model,id);
});

test('A compatible Host replacement keeps its tier and the other Agent preferences on a restricted switch',async t=>{
  const l=await lab(t);
  await l.save({...l.provider,restrictModels:true});
  await setHostModel(l,'newThread',{id:'alpha',serviceTier:'priority'});
  await setHostModel(l,'delegation',{id:'vendor/beta'});
  const before=await l.read(l.prefs);
  await apply(l,{target:'lab',model:'vendor/beta'});
  assert.equal((await l.call('getConfig')).selected,'lab');
  assert.equal(await l.read(l.prefs),before);
});

for(const [wireApi,kind] of [['responses','newThread'],['chat','delegation']]) {
  test('Switching to '+wireApi+' checks '+kind+' against the destination even when another provider lists the ID',async t=>{
    const l=await lab(t);
    await l.save();
    await apply(l,{target:'lab',syncHost:true});
    const other=kind==='newThread'?'delegation':'newThread';
    await setHostModel(l,other,{id:'vendor/beta'});
    await setHostModel(l,kind,{id:'alpha',serviceTier:'priority'});
    await l.save({...l.provider,id:'limited',wireApi,restrictModels:true,defaultModel:'vendor/beta',
      models:[{id:'alpha',enabled:false},{id:'vendor/beta'}]});
    const before=await l.read(l.prefs);
    await assert.rejects(l.configPlan({target:'limited'}),/Host.*委派/);
    assert.equal((await l.call('getConfig')).selected,'lab');
    assert.equal(await l.read(l.prefs),before);
    await apply(l,{target:'limited',syncHost:true});
    const info=await l.call('getConfig');
    assert.equal(info.selected,'limited');
    assert.deepEqual(info.defaults,{newThread:'vendor/beta',delegation:'vendor/beta'});
    assert((await l.obj(catalog(l))).models.some(m=>m.slug==='alpha'));
  });
}

test('Direct Responses permits other IDs, enabling restrictions requires a compatible Host choice',async t=>{
  const l=await lab(t);
  await l.save();
  await apply(l,{target:'lab'});
  assert.equal((await l.call('getConfig')).defaults.newThread,'gpt-5.5');
  await l.save({...l.provider,restrictModels:true},true);
  await assert.rejects(l.configPlan(),/Host.*委派/);
  await setHostModel(l,'newThread',{id:'alpha',serviceTier:'priority'});
  const before=await l.read(l.prefs);
  await apply(l,{target:'lab'});
  assert.equal(await l.read(l.prefs),before);
  await setHostModel(l,'delegation',{id:'unlisted'});
  await apply(l,change('gpt-5.4-mini','hide'));
  assert.equal((await l.call('getConfig')).defaults.delegation,'unlisted');
});
