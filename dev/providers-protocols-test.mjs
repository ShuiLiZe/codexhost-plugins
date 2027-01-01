import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {lab,upstream} from './providers-fixture.mjs';
import {providerProtocols} from '../codex-api-providers/shared/providers.mjs';

const extras=['chat','anthropic'];
const multi=(l,u)=>({...l.provider,baseUrl:u.url,extraProtocols:extras});
const url=r=>'http://127.0.0.1:'+r.port+'/agent/'+r.agent+'/v1';
const bearer=r=>({authorization:'Bearer '+r.token});
async function post(route,endpoint,headers=bearer(route),model='alpha') {
  const res=await fetch(url(route)+endpoint,{method:'POST',headers,body:JSON.stringify({model,messages:[]})});
  await res.text();
  return res.status;
}

test('Old providers stay single-protocol; imports validate extra protocols and exports omit secrets',async t=>{
  const l=await lab(t),u=await upstream(t);
  const old=(await l.save({...l.provider,baseUrl:u.url})).providers[0];
  assert.deepEqual(providerProtocols(old),['responses']);
  assert(!('extraProtocols' in old));
  await assert.rejects(l.plan('pi',{wireApi:'chat'}),/协议/);
  await assert.rejects(l.call('testConnection',{id:'lab',wireApi:'anthropic'}),/协议/);
  assert.equal(u.requests.length,0);
  await l.apply(l.plan('pi',{use:'catalog'}));
  const original=await l.route('pi');
  assert.equal(original.wireApi,'responses');
  for(const extraProtocols of [null,'chat',['unknown'],['responses'],['chat','chat'],['chat','anthropic','responses']]) {
    const p={...l.provider,extraProtocols};
    await assert.rejects(l.save(p,true),/协议/);
    await assert.rejects(l.call('inspectImport',{payload:{version:1,providers:[p]}}),/协议/);
  }
  await assert.rejects(l.save({...multi(l,u),requiresOpenaiAuth:true},true),/单协议/);
  await l.save(multi(l,u),true);
  const payload=await l.call('exportProviders');
  assert.deepEqual(providerProtocols(payload.providers[0]),['responses',...extras]);
  assert(!('apiKey' in payload.providers[0])&&!('bridgeToken' in payload.providers[0]));
  assert(!JSON.stringify(payload).includes(l.secret)&&!JSON.stringify(payload).includes(original.token));
  const result=await l.update('importProviders',{payload,choices:{lab:'overwrite'}});
  assert.deepEqual(result.providers[0].extraProtocols,extras);
  assert.equal(result.providers[0].hasApiKey,true);
  assert.equal(await post(original,'/responses'),200);
  const single=await l.save({...multi(l,u),extraProtocols:[]},true);
  assert(!('extraProtocols' in single.providers[0]));
});

test('Connection tests use the chosen protocol only; normal discovery and default requests stay on the primary',async t=>{
  const l=await lab(t),u=await upstream(t);
  const {revision}=await l.save(multi(l,u));
  const run=options=>l.call('testConnection',{id:'lab',sendRequest:true,...options});
  assert((await run({wireApi:'anthropic'})).ok);
  assert((await run({wireApi:'chat',skipDiscovery:true})).ok);
  await l.call('fetchModels',{id:'lab'});
  assert((await run({skipDiscovery:true})).ok);
  assert.deepEqual(u.requests.map(r=>r.path),['/v1/models','/v1/messages','/v1/chat/completions','/v1/models','/v1/responses']);
  assert(u.requests.slice(0,2).every(r=>r.headers['x-api-key']===l.secret&&!r.headers.authorization));
  assert(u.requests.slice(2).every(r=>r.headers.authorization==='Bearer '+l.secret&&!r.headers['x-api-key']));
  assert.equal((await l.call('listProviders')).revision,revision);
});

test('One relay serves Codex Responses, Pi Chat and Claude Messages using separate local permissions',async t=>{
  const l=await lab(t),u=await upstream(t),p={...multi(l,u),restrictModels:true};
  await l.save(p);
  await l.applyConfig(l.configPlan({target:'lab',syncHost:true}));
  await assert.rejects(l.plan('claude-code',{wireApi:'chat'}),/协议/);
  const choice={pi:'chat','claude-code':'anthropic',opencode:'responses'};
  for(const [id,wireApi] of Object.entries(choice)) {
    const plan=await l.plan(id,{wireApi,use:'catalog',models:['alpha']});
    assert(plan.diff[0].includes({chat:'Chat Completions',anthropic:'Anthropic Messages',responses:'Responses'}[wireApi]));
    assert(!JSON.stringify(plan).includes(l.secret));
    await l.apply(plan);
    assert.equal((await l.agent(id)).binding.wireApi,wireApi);
  }
  const {bindings,providers}=await l.call('listProviders');
  assert.equal(providers[0].wireApi,'responses');
  assert.deepEqual(Object.fromEntries(bindings.map(b=>[b.agent,b.wireApi])),choice);
  const {items}=await l.call('listAgents');
  assert.deepEqual(Object.fromEntries(items.filter(i=>i.binding).map(i=>[i.id,i.binding.wireApi])),choice);
  const pi=await l.route('pi'),claude=await l.route('claude-code'),open=await l.route('opencode');
  const [{api,apiKey}]=Object.values((await l.obj(pi.files[0])).providers);
  assert.equal(api,'openai-completions');
  assert.equal(apiKey,pi.token);
  assert.equal((await l.obj(claude.files[0])).env.ANTHROPIC_AUTH_TOKEN,claude.token);
  const {bridgeToken}= (await l.obj(path.join(l.dir,'providers.json'))).providers[0];
  assert.equal(new Set([pi.token,claude.token,open.token,bridgeToken,l.secret]).size,5);
  const codex=async(token,endpoint='/responses')=>{
    const res=await fetch('http://127.0.0.1:'+pi.port+'/lab/v1'+endpoint,{method:'POST',
      headers:{authorization:'Bearer '+token},body:JSON.stringify({model:'alpha',input:'hello'})});
    await res.text();
    return res.status;
  };
  assert.equal(await codex(pi.token),403);
  assert.equal(await codex(bridgeToken,'/chat/completions'),403);
  assert.equal(await post(pi,'/chat/completions',bearer(claude)),403);
  assert.equal(await post(pi,'/chat/completions',{'x-api-key':pi.token}),403);
  assert.equal(await post(pi,'/chat/completions',bearer(pi),'vendor/beta'),403);
  assert.equal(await post(pi,'/responses'),403);
  assert.equal(await post(claude,'/chat/completions'),403);
  assert.equal(await post(claude,'/messages',{...bearer(claude),origin:'https://untrusted.example'}),403);
  assert.equal(u.requests.length,0);
  assert.equal(await codex(bridgeToken),200);
  assert.equal(await post(open,'/responses'),200);
  assert.equal(await post(pi,'/chat/completions',{...bearer(pi),'x-api-key':'unused','anthropic-beta':'unused'}),200);
  assert.equal(await post(claude,'/messages',{'x-api-key':claude.token,'anthropic-beta':'test'}),200);
  assert.equal(await post(claude,'/messages/count_tokens'),200);
  assert.deepEqual(u.requests.map(r=>r.path),['/v1/responses','/v1/responses','/v1/chat/completions','/v1/messages','/v1/messages/count_tokens']);
  assert(u.requests.slice(0,3).every(r=>r.headers.authorization==='Bearer '+l.secret&&!r.headers['x-api-key']&&!r.headers['anthropic-beta']));
  assert(u.requests.slice(3).every(r=>!r.headers.authorization&&r.headers['x-api-key']===l.secret&&r.headers['anthropic-version']));
  assert.equal(u.requests[3].headers['anthropic-beta'],'test');

  await l.restart();
  assert.equal(await post(pi,'/chat/completions'),200);
  const stale=await l.plan('opencode',{wireApi:'chat'});
  await l.save({...p,extraProtocols:['anthropic']},true);
  await assert.rejects(l.apply(stale),/失效/);
  assert.equal((await l.agent('pi')).binding.state,'invalid');
  assert.equal(await post(pi,'/chat/completions'),403);
  assert.equal((await fetch(url(pi)+'/models',{headers:bearer(pi)})).status,403);
  assert.equal(await post(claude,'/messages'),200);
  assert.equal(await post(open,'/responses'),200);
  assert.equal(await codex(bridgeToken),200);
  await l.save({...p,wireApi:'chat',extraProtocols:['responses','anthropic']},true);
  assert.equal(await post(claude,'/messages'),403);
  assert.equal(await post(open,'/responses'),403);
});

test('Switching protocol rotates the local token; restore requires the previous protocol to be enabled',async t=>{
  const l=await lab(t),u=await upstream(t),p=multi(l,u);
  await l.save(p);
  const bind=wireApi=>l.apply(l.plan('pi',{wireApi,use:'catalog'}));
  await bind('chat');
  const original=await l.route('pi');
  await bind('anthropic');
  const switched=await l.route('pi');
  assert.notEqual(switched.token,original.token);
  assert.equal(await post(original,'/messages'),403);
  assert.equal(await post(switched,'/chat/completions'),403);
  assert.equal(await post(switched,'/messages'),200);
  const time=(await l.agent('pi')).backup;
  const restore=()=>l.call('restoreAgent',{id:'pi',time});
  await l.save({...p,extraProtocols:['anthropic']},true);
  await assert.rejects(restore(),/失效/);
  assert.equal(await post(switched,'/messages'),200);
  await l.save(p,true);
  await restore();
  assert.equal(await post(original,'/chat/completions'),200);
  assert.equal(await post(switched,'/chat/completions'),403);
});
