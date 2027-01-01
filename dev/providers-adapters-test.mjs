import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {agentPaths,adapterEdits} from '../codex-api-providers/backend/adapters.mjs';
import {parseTOML,getStaticTOMLValue} from '../codex-api-providers/backend/vendor/toml.mjs';
import {parseDocument} from '../codex-api-providers/backend/vendor/formats.mjs';
import {lab,upstream} from './providers-fixture.mjs';

test('Kimi and Buddy user config directories follow the client/platform overrides',async t=>{
  const l=await lab(t),home=path.join(l.base,'home');
  const env={HOME:home,USERPROFILE:path.join(l.base,'profile')};
  for(const [agent,dir,file,key] of [
    ['kimi-code','.kimi-code','config.toml','KIMI_CODE_HOME'],
    ['codebuddy','.codebuddy','models.json','CODEBUDDY_CONFIG_DIR'],
    ['workbuddy','.workbuddy-ai','models.json','WORKBUDDY_CONFIG_DIR'],
    ['workbuddy-cn','.workbuddy','models.json','WORKBUDDYCN_CONFIG_DIR']
  ]){
    assert.deepEqual(await agentPaths(agent,env),[path.join(home,dir,file)]);
    const target=path.join(l.base,agent);
    assert.deepEqual(await agentPaths(agent,{...env,[key]:target}),[path.join(target,file)]);
  }
});

test('Block reserved Claude aliases and conflicting Kimi OpenAI overrides before any native write',async t=>{
  const l=await lab(t);
  await l.save({...l.provider,wireApi:'anthropic',defaultModel:'default',models:[{id:'default'}]});
  await assert.rejects(l.plan('claude-code',{models:['default'],model:'default',use:'catalog'}),/保留/);
  const files=await agentPaths('kimi-code',l.env);
  for(const name of ['OPENAI_BASE_URL','OPENAI_API_KEY']){
    const env={...l.env,[name]:'configured'};
    await assert.rejects(adapterEdits('kimi-code',files,null,{}, {wireApi:'chat'},[],env),/环境变量/);
  }
  await assert.rejects(l.read(files[0]),{code:'ENOENT'});
});

test('Native roots and provider file overrides keep ZCode away from bundled and refreshed configurations',async t=>{
  const l=await lab(t),home=l.base,root=path.join(home,'custom'),file=path.join(root,'personal.json');
  const env={...l.env,MINIMAX_DATA_DIR:home,MAVIS_DATA_DIR:root,GROK_HOME:root,COPILOT_HOME:root,ZCODE_DATA_BASE_DIR:root};
  for(const [id,expected] of [['zcode','.zcode/v2/provider_config.json'],['minimax-code','.minimax/config.yaml'],
    ['copilot','.copilot/providers.json'],['grok','.grok/config.toml'],['command-code','.commandcode/providers.json']])
    assert.deepEqual(await agentPaths(id,l.env),[path.join(home,expected)]);
  assert.deepEqual(await agentPaths('minimax-code',env),[path.join(home,'config.yaml')]);
  assert.deepEqual(await agentPaths('minimax-code',{...env,MINIMAX_DATA_DIR:''}),[path.join(root,'config.yaml')]);
  assert.deepEqual(await agentPaths('grok',env),[path.join(root,'config.toml')]);
  assert.deepEqual(await agentPaths('copilot',env),[path.join(root,'providers.json')]);
  assert.deepEqual(await agentPaths('copilot',{...env,COPILOT_PROVIDERS_CONFIG:file}),[file]);
  assert.deepEqual(await agentPaths('zcode',env),[path.join(root,'.zcode','v2','provider_config.json')]);
  assert.deepEqual(await agentPaths('zcode',{...env,ZCODE_PERSONAL_PROVIDER_CONFIG_FILE:file}),[file]);
  for(const custom of [file,path.join(root,'zcode-builtin.json')])
    await assert.rejects(agentPaths('zcode',{...env,ZCODE_PERSONAL_PROVIDER_CONFIG_FILE:custom,ZCODE_BUILTIN_PROVIDER_CONFIG_FILE:file}),/内置/);
  await assert.rejects(agentPaths('zcode',{...env,ZCODE_PERSONAL_PROVIDER_CONFIG_FILE:path.join(root,'credentials.json')}),/登录/);
  await assert.rejects(agentPaths('copilot',{...env,COPILOT_PROVIDERS_CONFIG:path.join(root,'config.json')}),/登录/);
});

test('ZCode keeps personal rules and rejects incompatible protocols, unmanaged duplicates and builtin files',async t=>{
  const l=await lab(t),id='zcode',[file]=await agentPaths(id,l.env);
  await l.save();
  await assert.rejects(l.plan(id),/协议/);
  await l.save({...l.provider,wireApi:'anthropic'},true);
  const initial={schemaVersion:1,config:{
    providerConfigRules:{providerRules:[{providerId:'user',config:{access:{apiKey:'unrelated-key'}}}]},
    modelConfigRules:{providerModelRules:[],manualProviderModelRules:[{providerId:'user',modelId:'local'}]},
    defaultModelSelection:{providerId:'user',modelId:'local'}}};
  await l.write(file,{...initial,revision:1});
  await assert.rejects(l.plan(id),/个人配置/);
  await l.write(file,initial);
  const draft=await l.plan(id);
  await l.apply(draft);
  const route=await l.route(id),active=await l.obj(file),row=active.config.providerConfigRules.providerRules[1];
  assert(!JSON.stringify([route,draft,await l.agent(id)]).includes('unrelated-key'));
  assert.deepEqual(row.config,{group:'standard-personal',access:{type:'api-key',apiKey:route.token},
    api:{type:'anthropic-messages',baseUrl:'http://127.0.0.1:'+route.port+'/agent/zcode'},personalModelIds:route.models});
  assert.deepEqual(active.config.modelConfigRules.providerModelRules.map(m=>m.providerId+'/'+m.modelId),route.refs);
  const extra={providerId:'new',modelId:'different'};
  active.config.modelConfigRules.providerModelRules.push(extra);
  await l.write(file,active);
  await l.apply(l.plan(id,{mode:'detach'}));
  initial.config.modelConfigRules.providerModelRules.push(extra);
  assert.deepEqual(await l.obj(file),initial);
  initial.config.modelConfigRules.manualProviderModelRules.push({providerId:row.providerId,modelId:'owned'});
  await l.write(file,initial);
  await assert.rejects(l.plan(id),/同名/);
  assert.deepEqual(await l.obj(file),initial);
});

test('Copilot shares arrays without copying credentials or undoing other providers’ subsequent edits',async t=>{
  const l=await lab(t),id='copilot',[file]=await agentPaths(id,l.env);
  l.provider.models[0].contextWindow=262144;
  await l.save();
  const initial={providers:[{name:'user',apiKey:'private-value'}],models:[{id:'alpha',provider:'user'}]};
  await l.write(file,initial);
  await l.apply(l.plan(id));
  const saved=await l.obj(file),route=await l.route(id);
  assert.equal(saved.models[1].maxContextWindowTokens,262144);
  assert(!('maxPromptTokens' in saved.models[1]));
  assert(!('maxContextWindowTokens' in saved.models[2]));
  assert(!JSON.stringify([route,await l.agent(id)]).includes('private-value'));
  assert.deepEqual(saved.models.slice(1).map(m=>m.provider+'/'+m.id),route.refs);
  saved.providers[1].apiKey='replaced';
  await l.write(file,saved);
  await assert.rejects(l.plan(id,{mode:'detach'}),/外部改动/);
  saved.providers[1].apiKey=route.token;
  saved.providers[0].apiKey='changed';
  await l.write(file,saved);
  await l.apply(l.plan(id,{mode:'detach'}));
  initial.providers[0].apiKey='changed';
  assert.deepEqual(await l.obj(file),initial);
  await l.write(file,saved);
  await assert.rejects(l.plan(id),/同名/);
});

test('A new ZCode file remains usable when a user adds a second provider before detach',async t=>{
  const l=await lab(t),id='zcode',[file]=await agentPaths(id,l.env);
  await l.save({...l.provider,wireApi:'anthropic'});
  await l.apply(l.plan(id));
  const active=await l.obj(file),other={providerId:'user',providerName:'personal'};
  active.config.providerConfigRules.providerRules.push(other);
  await l.write(file,active);
  await l.apply(l.plan(id,{mode:'detach'}));
  assert.deepEqual(await l.obj(file),{schemaVersion:1,config:{providerConfigRules:{providerRules:[other]},
    modelConfigRules:{providerModelRules:[],manualProviderModelRules:[]}}});
});

test('Copilot rejects comments, trailing commas and empty existing files before registration',async t=>{
  const l=await lab(t),id='copilot',[file]=await agentPaths(id,l.env);
  await l.save();
  for(const source of ['{"providers":[/* private */]}','{"models":[],}','{"models":[{"id":"one"},]}','']) {
    await l.write(file,source);
    await assert.rejects(l.plan(id),/Copilot.*严格 JSON.*注释.*尾逗号/);
    assert.equal(await l.read(file),source);
  }
  await assert.rejects(l.route(id),{code:'ENOENT'});
});

test('Copilot treats null lists as empty and restores null only where no user entries remain',async t=>{
  const l=await lab(t),id='copilot',[file]=await agentPaths(id,l.env);
  await l.save();
  const initial={providers:null,models:null,note:'keep'};
  await l.write(file,initial);
  await l.apply(l.plan(id));
  await l.apply(l.plan(id,{models:['alpha']}));
  assert.deepEqual((await l.obj(file)).models.map(m=>m.id),['alpha']);
  await l.apply(l.plan(id,{mode:'detach'}));
  assert.deepEqual(await l.obj(file),initial);
  await l.apply(l.plan(id));
  const active=await l.obj(file),provider={name:'user',type:'openai',baseUrl:'https://example.test/v1'};
  active.providers.push(provider);
  await l.write(file,active);
  await l.apply(l.plan(id,{mode:'detach'}));
  assert.deepEqual(await l.obj(file),{...initial,providers:[provider]});
});

test('Existing ZCode comments attached to personal providers survive bind, switch and detach',async t=>{
  const l=await lab(t),id='zcode',[file]=await agentPaths(id,l.env);
  await l.save({...l.provider,wireApi:'anthropic'});
  await l.write(file,`{"schemaVersion":1,"config":{
    "providerConfigRules":{"providerRules":[/* private provider */ {"providerId":"user"}]},
    "modelConfigRules":{"providerModelRules":[// keep
      {"modelId":"one","providerId":"user"}],"manualProviderModelRules":[]}}}`);
  for(const options of [{},{models:['alpha']},{mode:'detach'}]) {
    await l.apply(l.plan(id,options));
    const content=await l.read(file);
    assert(content.includes('/* private provider */')&&content.includes('// keep'));
  }
});

const post=(url,headers)=>fetch(url,{method:'POST',headers,body:JSON.stringify({model:'alpha',messages:[]})});
test('Grok Messages accepts either client prefix and authenticates every endpoint and provider',async t=>{
  const l=await lab(t),u=await upstream(t);
  await l.save({...l.provider,wireApi:'anthropic',baseUrl:u.url});
  await l.apply(l.plan('grok'));
  await l.apply(l.plan('zcode'));
  const g=await l.route('grok'),z=await l.route('zcode'),origin='http://127.0.0.1:'+g.port+'/agent/';
  for(const tail of ['/messages','/messages/count_tokens']){
    for(const prefix of ['/v1','']){
      const target=origin+'grok'+prefix+tail;
      assert.equal((await post(target+'?beta=true',{'x-api-key':g.token})).status,200);
      assert.equal(u.requests.at(-1).path,'/v1'+tail);
      assert.equal((await post(target,{})).status,403);
      assert.equal((await post(target,{'x-api-key':z.token})).status,403);
    }
    assert.equal((await post(origin+'zcode'+tail,{'x-api-key':z.token})).status,403);
  }
  await l.save({...l.provider,id:'other',wireApi:'chat',baseUrl:u.url});
  await l.apply(l.plan('grok',{provider:'other'}));
  const other=await l.route('grok');
  assert.notEqual(other.token,g.token);
  for(const suffix of ['/messages','/messages/count_tokens','/chat/completions'])
    assert.equal((await post(origin+'grok'+suffix,{Authorization:'Bearer '+other.token})).status,403);
  assert.equal(u.requests.length,4);
});

test('Four native clients switch protocols, keep manual settings and reach only their authorized loopback endpoint',async t=>{
  const l=await lab(t),u=await upstream(t);
  const existing={
    'minimax-code':'# unchanged\nprovider:\n  minimax:\n    name: managed\ncustom_provider:\n  user: { enabled: true }\n',
    grok:'# unchanged\n[models]\ndefault = "original"\nhidden_models = ["hidden"]\n',
    copilot:'{"note":"unchanged"}','command-code':'{"provider":{"personal":{"name":"unchanged"}}}'
  };
  for(const [id,contents] of Object.entries(existing))await l.write((await agentPaths(id,l.env))[0],contents);
  for(const [wireApi,api,backend,endpoint] of [
    ['responses','openai-responses','responses','/responses'],
    ['chat','openai-completions','chat_completions','/chat/completions'],
    ['anthropic','anthropic-messages','messages','/messages']
  ]) {
    await l.save({...l.provider,id:wireApi,wireApi,baseUrl:u.url});
    const tokens=new Set();
    for(const id of Object.keys(existing)) {
      const [file]=await agentPaths(id,l.env);
      await l.apply(l.plan(id,{provider:wireApi,use:'catalog'}));
      const route=await l.route(id),raw=await l.read(file),prefix=route.refs[0].split('/')[0];
      tokens.add(route.token);
      assert(!raw.includes(l.secret));
      assert(raw.includes('unchanged'));
      const root='http://127.0.0.1:'+route.port+'/agent/'+id;
      const base=root+(wireApi==='anthropic'?'':'/v1');
      if(id==='minimax-code') {
        const doc=parseDocument(raw).toJS(),row=doc.custom_provider[prefix.slice('custom_provider:'.length)];
        assert.equal(doc.provider.minimax.name,'managed');
        assert.equal(doc.custom_provider.user.enabled,true);
        assert.equal(row.api,api);
        assert.deepEqual(row.options,{authMode:'api-key',apiKey:route.token,baseURL:base});
        assert.deepEqual(Object.keys(row.models),route.models);
      } else if(id==='grok') {
        const doc=getStaticTOMLValue(parseTOML(raw)),row=doc.model[route.refs[1]];
        assert.equal(doc.models.default,'original');
        assert.deepEqual(doc.models.hidden_models,['hidden']);
        assert.equal(row.api_backend,backend);
        assert.equal(row.api_key,route.token);
        assert.equal(row.base_url,base);
        assert.equal(row.model,'vendor/beta');
      } else if(id==='copilot') {
        const [row]=JSON.parse(raw).providers;
        assert.equal(row.name,prefix);
        assert.equal(row.baseUrl,base);
        assert.equal(row.apiKey,route.token);
        assert.equal(row.type,wireApi==='anthropic'?'anthropic':'openai');
        assert.equal(row.wireApi,wireApi==='responses'?'responses':undefined);
      } else {
        const row=JSON.parse(raw).provider[prefix];
        assert.equal(row.api,api);
        assert.equal(row.apiKey,false);
        assert.deepEqual(Object.keys(row.models),route.models);
        assert.equal((await post(row.baseURL+(wireApi==='anthropic'?'/v1':'')+endpoint,row.headers)).status,200);
        assert.equal(u.requests.at(-1).path,'/v1'+endpoint);
        assert(!JSON.stringify(u.requests.at(-1)).includes(route.token));
      }
    }
    assert.equal(tokens.size,4);
  }
  for(const [id,initial] of Object.entries(existing)) {
    const [file]=await agentPaths(id,l.env),active=await l.read(file);
    await l.apply(l.plan(id,{mode:'detach'}));
    const restored=await l.read(file);
    if(file.endsWith('.json'))assert.deepEqual(JSON.parse(restored),JSON.parse(initial));
    else if(file.endsWith('.yaml'))assert.deepEqual(parseDocument(restored).toJS(),parseDocument(initial).toJS());
    else assert.equal(restored,initial);
    await l.write(file,active);
    await assert.rejects(l.plan(id,{provider:'anthropic'}),/同名|已存在/);
  }
});
