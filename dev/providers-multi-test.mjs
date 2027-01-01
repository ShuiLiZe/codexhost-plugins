import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createServer} from 'node:http';
import {lab,upstream} from './providers-fixture.mjs';

const original='gpt-5.5',legacy='old-'+original,alias='ch-relay-two--'+original;
const route=(name,id,p,models)=>({name,id,baseUrl:p.url+'/v1',models});
async function fixture(t) {
  const l=await lab(t), gateway=await upstream(t),one=await upstream(t),two=await upstream(t);
  const file=path.join(l.home,'config.toml'),source=path.join(l.home,'base.json');
  const cfg=['\uFEFF# keep','model_provider = "old-gateway"','model = "'+original+'"',
    "model_catalog_json = 'base.json' # source",'[model_providers.old-gateway]',"name = 'Gateway'",
    "  base_url = '"+gateway.url+"/v1' # keep",'wire_api = "responses"','requires_openai_auth = true',
    'supports_websockets = false # comment','[hooks]','keep = true',''].join('\r\n');
  await l.write(file,cfg);
  const native={slug:original,display_name:'Original',visibility:'list',context_window:200000,input_modalities:['text','image'],
    supported_reasoning_levels:[{effort:'high'}],supported_service_tiers:['priority']};
  const catalog={models:[native,{slug:'another',display_name:'Other'},
    {...native,slug:legacy,display_name:'Old · Original'}, {slug:'old-unused',display_name:'Old · Unused'}]};
  await l.write(source,catalog);
  await l.write(path.join(l.home,'models_cache.json'),{models:[{slug:'unwanted'}]});
  const prefs=await l.obj(l.prefs),external=prefs.scopes.external;
  external.newThread.byHarness.codex.model.id=legacy;
  external.delegation.byHarness.codex={model:{id:'auto/another'}};
  await l.write(l.prefs,prefs);
  const first={...route('Old','old',one,[{id:original}]),apiKey:l.secret};
  const second=route('Second','two',two,[{id:original,prefix:'Two-'}]);
  await l.save(first);await l.save(second);
  const list=()=>l.call('getCatalog',{multi:true});
  const plan=async(catalogChanges=[],options={})=>l.update('getConfigPreview',
    {multi:true,catalogRevision:(await list()).revision,catalogChanges,...options});
  const detach=()=>l.update('getConfigPreview',{multi:'detach'});
  const info=()=>l.call('getConfig');
  const restore=async()=>l.call('restoreBackup',{time:(await info()).backup.time});
  const bridge=async()=>{
    const config=await l.read(file);
    const url=config.match(/base_url = "(.*?)"/)[1],token=config.match(/"x-codex-relay" = "(.*?)"/)[1];
    const headers={'x-codex-relay':token};
    const list=async()=> (await (await fetch(url+'/models',{headers})).json()).data.map(m=>m.id);
    const post=async model=>{
      const res=await fetch(url+'/responses',{method:'POST',headers,body:JSON.stringify({model,input:'ok'})});
      await res.text();
      return res.status;
    };
    return {url,token,post,list};
  };
  return {...l,file,cfg,source,catalog,prefsBefore:prefs,first,second,gateway,one,two,list,info,plan,detach,restore,bridge};
}

test('Agent selection uses applied routes, removes each duplicate independently and only replaces affected defaults',async t=>{
  const l=await fixture(t);
  await l.save({...l.first,restrictModels:true},true);
  await l.save({...l.second,restrictModels:true},true);
  const selected=async()=> (await l.list()).items.filter(m=>m.applied).map(m=>m.id);
  assert.equal((await l.list()).strict,true);
  assert.deepEqual(await selected(),[original,'another',legacy]);
  await l.applyConfig(l.plan());
  l.catalogs.codex=[original,legacy];
  assert.deepEqual(await selected(),[original,'another',legacy,alias]);
  const {post,list}=await l.bridge();
  const db=await l.obj(path.join(l.dir,'providers.json'));
  const single=async(id,model)=>{
    const headers={authorization:'Bearer '+db.providers.find(p=>p.id===id).bridgeToken};
    const base='http://127.0.0.1:'+db.chatPort+'/'+id+'/v1';
    if(!model)return (await (await fetch(base+'/models',{headers})).json()).data.map(m=>m.id);
    const res=await fetch(base+'/responses',{method:'POST',headers,body:JSON.stringify({model,input:'ok'})});
    await res.text();return res.status;
  };
  const options={keepIds:[original,alias],replacement:alias};
  await assert.rejects(l.plan([],{keepIds:options.keepIds}),/默认模型/);
  await assert.rejects(l.plan([],{...options,replacement:legacy}),/替代/);
  const preview=await l.plan([],options);
  assert.equal(preview.hostFile,l.prefs);
  assert.match(preview.diff,/Host · 新会话/);
  assert.match(preview.diff,/Host · 委派/);
  assert(!preview.diff.includes('Codex 默认模型'));
  await l.applyConfig(preview);
  assert.equal((await l.info()).model,original);
  assert.deepEqual((await l.info()).defaults,{newThread:alias,delegation:alias});
  assert.deepEqual(await list(),[original,alias]);
  assert.deepEqual(await single('old'),[]);
  assert.deepEqual(await single('two'),[original]);
  for(const id of [legacy,'auto/'+legacy,'another','auto/another','old-unused'])assert.equal(await post(id),403);
  assert.equal(await single('old',original),403);
  for(const s of [l.gateway,l.one,l.two])assert.equal(s.requests.length,0);
  assert.equal(await single('two',original),200);
  const shown=l.settings().modelAccess.find(x=>x.id==='codex');
  assert.deepEqual(shown.allowed.map(m=>m.id),[original,alias]);
  assert(shown.removed.some(m=>m.id==='old-unused'&&m.label==='Old · Unused'));
  await l.restart();
  assert.deepEqual(await selected(),[original,alias]);
  assert.equal(await single('old',original),403);
  await l.restore();
  assert.deepEqual((await l.info()).defaults,{newThread:legacy,delegation:'auto/another'});
  assert.equal(await post(legacy),200);
  assert.equal(await single('old',original),200);
  const root=await l.plan([],{keepIds:['another',legacy],replacement:legacy});
  assert.match(root.diff,/Codex 默认模型/);
  assert.equal(root.hostFile,null);
  const before=await l.read(l.prefs);
  await l.applyConfig(root);
  assert.equal((await l.info()).model,legacy);
  assert.equal(await l.read(l.prefs),before);
  assert.equal(await post(original),403);
  assert.equal(await post('auto/'+original),403);
  assert.equal(await post(alias),403);
  assert.equal(await single('two',original),403);
  assert.equal(l.gateway.requests.length,0);
  assert.equal(l.two.requests.length,1);
  await l.applyConfig(l.plan([],{keepIds:[original,'another',legacy,alias]}));
  assert.equal(await post(alias),200);
  assert.equal(await post('auto/'+original),200);
  assert.equal(l.gateway.requests[0].body.model,'auto/'+original);
});

test('A saved keep list excludes discoveries and removed literal auto/ IDs even when their base remains',async t=>{
  const l=await fixture(t);
  const literal='auto/'+original;
  await l.write(l.source,{models:[...l.catalog.models,{slug:literal,display_name:'Exact'}]});
  const keepIds=[original,legacy,'another'];
  await l.applyConfig(l.plan([],{keepIds}));
  const {post,list}=await l.bridge();
  assert.equal(await post(literal),403);
  assert.equal(await post('auto/'+alias),403);
  assert.equal(l.gateway.requests.length,0);
  const newAlias='ch-relay-two--later';
  await l.save({...l.second,models:[...l.second.models,{id:'later'}]},true);
  const view=await l.list();
  assert(view.items.some(m=>m.id===newAlias&&!m.applied));
  const legacySync=await l.plan();
  if(legacySync.changed)await l.applyConfig(legacySync);
  assert.deepEqual(await list(),[original,'another',legacy]);
  assert.equal(await post(newAlias),403);
  assert.equal(l.two.requests.length,0);
  await l.applyConfig(l.plan([],{keepIds:[...keepIds,newAlias]}));
  assert.equal(await post(newAlias),200);
  assert.equal(l.two.requests[0].body.model,'later');
  await l.restore();
  assert.equal(await post(newAlias),403);
});

test('Legacy native removals from the same managed catalog are candidates only, excluding old gateway aliases',async t=>{
  const l=await fixture(t);
  const restored='gpt-5.4-mini';
  await l.applyConfig(l.configPlan({catalogChanges:[restored,'old-unused'].map(id=>({id,action:'remove'}))}));
  const source=path.join(l.home,'models.json'),before=await l.read(source);
  const view=await l.list();
  assert(view.items.some(m=>m.id===restored&&!m.applied));
  assert(!view.items.some(m=>m.id==='old-unused'));
  await l.write(source,{models:JSON.parse(before).models.filter(m=>m.slug!==legacy)});
  assert(!(await l.list()).items.some(m=>m.id==='old-unused'));
  await l.write(source,before);
  await l.applyConfig(l.plan());
  const {post}=await l.bridge();
  assert.equal(await post(restored),403);
  assert.equal(await post('old-unused'),403);
  assert.equal(l.gateway.requests.length,0);
  await l.applyConfig(l.plan([],{keepIds:[original,'another',legacy,restored]}));
  assert.equal(await post(restored),200);
  assert((await l.list()).items.some(m=>m.id===restored&&m.applied));
  assert.equal(await l.read(source),before);
});

test('Multi-relay is opt-in, preserves defaults and sends a shared upstream ID to three distinct destinations',async t=>{
  const l=await fixture(t);
  const meta=await l.info();
  assert.equal(meta.multi.active,false);
  assert.equal(meta.multi.available,true);
  assert.equal(meta.multi.legacy,'old');
  const view=await l.list();
  assert.deepEqual(view.items.map(m=>m.id),[original,'another',legacy,alias]);
  assert.equal(view.items.at(-1).upstream,original);
  const preview=await l.plan();
  assert.match(preview.modelsDiff,/→ two/);
  assert.equal(await l.read(l.file),l.cfg);
  await assert.rejects(l.obj(preview.catalog),{code:'ENOENT'});
  await l.applyConfig(preview);
  await assert.rejects(l.applyConfig(preview),/失效/);
  const config=await l.read(l.file),info=await l.info(),current=await l.obj(preview.catalog);
  assert.equal(info.selected,'old-gateway');
  assert.equal(info.model,original);
  assert.equal(info.multi.active,true);
  assert.equal(info.multi.count,2);
  assert.equal(info.multi.dirty,false);
  assert.match(config,/requires_openai_auth = true\r\nsupports_websockets = false/);
  assert(config.includes('[hooks]\r\nkeep = true'));
  assert.deepEqual(current.models.map(m=>m.display_name),['Original','Other','Old · Original','Two-'+original]);
  assert.deepEqual(current.models.at(-1).input_modalities,['text','image']);
  assert.deepEqual(current.models.at(-1).supported_service_tiers,['priority']);
  assert.deepEqual(await l.obj(l.source),l.catalog);
  assert.deepEqual(await l.obj(l.prefs),l.prefsBefore);
  const {post,token}=await l.bridge();
  const second=await l.plan();
  assert.equal(second.changed,false);
  for(const value of [preview,second,info,await l.call('listProviders'),await l.call('exportProviders'),await l.list(),await l.detach()]) {
    assert(!JSON.stringify(value).includes(token));
    assert(!JSON.stringify(value).includes(l.secret));
  }
  for(const id of [original,legacy,alias])assert.equal(await post(id),200);
  assert.equal(await post('old-unused'),403);
  for(const s of [l.gateway,l.one,l.two])assert.deepEqual(s.requests.map(r=>r.body.model),[original]);
  await l.restart();
  assert.equal(await post(alias),200);
  await assert.rejects(l.configPlan(),/退出多中转/);
  await assert.rejects(l.call('saveSettings',{codexHome:l.base}),/退出多中转/);
  await l.applyConfig(l.detach());
  assert.equal(await l.read(l.file),l.cfg);
  await assert.rejects(l.read(preview.catalog),{code:'ENOENT'});
  await l.restore();
  assert.equal(await post(legacy),200);
  await l.restore();
  assert.equal(await l.read(l.file),l.cfg);
});

test('Publishing and rollback respect model changes, stale Host lists and prior supplier instances',async t=>{
  const l=await fixture(t);
  await l.applyConfig(l.plan());
  const {post}=await l.bridge();
  l.catalogs.codex=[original,legacy,'old-unused'];
  assert.deepEqual((await l.agent('codex')).multi,{count:2,listed:1});
  l.catalogs.codex=[original,legacy,'old-unused',alias,'unwanted'];
  assert.deepEqual((await l.agent('codex')).multi,{count:2,listed:2});
  assert.deepEqual((await l.call('listProviders')).bindings,['old','two'].map(provider=>
    ({agent:'codex',provider,wireApi:'responses',models:[original]})));
  const keys=async()=> (await l.agent('codex')).models.map(m=>m.key);
  assert.deepEqual(await keys(),[original,original+'\x1fpriority',legacy,alias]);
  const addition='ch-relay-two--new';
  const changed=await l.save({...l.second,models:[{id:original,enabled:false},{id:'new'}]},true);
  assert.equal(changed.multi.dirty,true);
  assert.deepEqual(changed.bindings.map(b=>b.provider),['old']);
  assert.equal(await post(addition),403);
  assert.equal(await post(alias),403);
  assert(!(await keys()).includes(alias));
  await l.applyConfig(l.plan());
  assert.equal((await l.info()).multi.dirty,false);
  assert.equal(await post(addition),200);
  await l.restore();
  assert.equal(await post(addition),403);
  assert.equal(await post(alias),403);
  await l.update('deleteProvider',{id:'two'});
  await l.save(l.second);
  assert.equal(await post(alias),403);
  await l.applyConfig(l.plan());
  assert.equal(await post(alias),200);
  await l.save({...l.second,baseUrl:l.one.url,apiKey:'test'},true);
  assert.equal(await post(alias),403);
  await l.update('deleteProvider',{id:'two'});
  await l.update('deleteProvider',{id:'old'});
  assert.equal(await post(legacy),403);
  await assert.rejects(l.plan(),/Host/);
  await l.restart();
  assert.equal(await post(original),200);
  assert.equal(await post(legacy),403);
});

test('Rollback rejects a missing default and an occupied port, then resumes the exact local route',async t=>{
  const l=await fixture(t);
  await l.applyConfig(l.plan());
  const {url,post}=await l.bridge();
  const prefs=await l.obj(l.prefs);
  prefs.scopes.external.newThread.byHarness.codex.model.id=alias;
  await l.write(l.prefs,prefs);
  await assert.rejects(l.restore(),/Host/);
  assert.equal(await post(alias),200);
  await l.write(l.prefs,l.prefsBefore);
  await l.applyConfig(l.detach());
  const blocker=createServer();
  await new Promise((resolve,reject)=>blocker.once('error',reject).listen(Number(new URL(url).port),'127.0.0.1',resolve));
  try {
    await assert.rejects(l.restore(),/端口/);
    assert.equal(await l.read(l.file),l.cfg);
    assert.equal((await l.info()).multi.active,false);
  } finally {await new Promise(resolve=>blocker.close(resolve));}
  await l.restore();
  assert.equal(await post(alias),200);
});

test('Duplicate long labels remain distinguishable after the Host limit without exposing the alias upstream',async t=>{
  const l=await fixture(t);
  const models=[{id:original,prefix:'A'.repeat(52),displayName:'B'.repeat(200)}];
  await l.save({...l.first,models},true);
  await l.save({...l.second,models},true);
  await l.save({...l.second,id:'three',models});
  const aliases=(await l.list()).items.filter(m=>m.provider);
  assert.equal(new Set(aliases.map(m=>m.label.slice(0,256))).size,3);
  assert(aliases.every(m=>m.upstream===original));
});

test('Catalog actions target a single route and protect native, legacy and auto/ defaults',async t=>{
  const l=await fixture(t);
  for(const id of [original,legacy,'another'])await assert.rejects(l.plan([{id,action:'hide'}]),/默认/);
  await l.applyConfig(l.plan([{id:alias,action:'remove'}]));
  const {post}=await l.bridge();
  assert.equal(await post(alias),403);
  assert.equal(await post(legacy),200);
  assert.equal((await l.list()).items.find(m=>m.id===alias).action,'remove');
  await l.applyConfig(l.plan([{id:alias,action:'restore'}]));
  assert.equal(await post(alias),200);
  await l.applyConfig(l.plan([{id:alias,action:'hide'}]));
  assert.equal(await post(alias),403);
  await l.applyConfig(l.plan([{id:alias,action:'show'}]));
  assert.equal(await post(alias),200);
  l.catalogs.codex=[original,legacy,alias];
  await l.call('saveModelVisibility',{id:'codex',hiddenIds:[alias],visibilityRevision:(await l.agent('codex')).visibility.revision});
  const item=await l.agent('codex');
  assert(!item.models.some(m=>m.key===alias));
  assert.deepEqual(item.multi,{count:2,listed:2});
  assert.equal(await post(alias),200);
  const prefs=await l.obj(l.prefs);
  prefs.scopes.external.newThread.byHarness.codex.model.id=alias;
  await l.write(l.prefs,prefs);
  await assert.rejects(l.detach(),/Host/);
});

test('Stale inputs, unmanaged gateways and external edits are rejected before any replacement',async t=>{
  const l=await fixture(t);
  await assert.rejects(l.plan([],{target:'old'}),/保留/);
  const pending=await l.plan();
  await l.write(l.source,{models:[...l.catalog.models,{slug:'later'}]});
  await assert.rejects(l.applyConfig(pending),/变化/);
  assert.equal(await l.read(l.file),l.cfg);
  await assert.rejects(l.read(pending.catalog),{code:'ENOENT'});
  const preview=await l.plan();
  await l.write(l.prefs,{...l.prefsBefore,revision:10});
  await assert.rejects(l.applyConfig(preview),/变化/);
  for(const invalid of [l.cfg.replace(l.gateway.url,'https://example.test'),l.cfg.replace('false','true'),
    l.cfg.replace('[hooks]','env_key = "EXAMPLE"\n[hooks]'),
    l.cfg.replace('[hooks]','[model_providers.old-gateway.http_headers]\nx = "x"\n[hooks]')]) {
    await l.write(l.file,invalid);
    assert.equal((await l.info()).multi.available,false);
    await assert.rejects(l.update('getConfigPreview',{multi:true}),/网关/);
    assert.equal(await l.read(l.file),invalid);
  }
  await l.write(l.file,l.cfg);
  await l.applyConfig(l.plan());
  const config=await l.read(l.file);
  await l.write(l.file,config.replace("name = 'Gateway'","name = 'Changed'"));
  await assert.rejects(l.detach(),/手工修改/);
  await l.write(l.file,config);
  await l.write(pending.catalog,{models:[]});
  await assert.rejects(l.detach(),/手工修改/);
  await assert.rejects(l.restore(),/外部修改/);
});
