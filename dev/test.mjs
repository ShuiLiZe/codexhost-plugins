// Run with Node 22 or later. Every test gets a private Codex Home and extension data directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {activate} from '../codex-api-providers/backend/index.mjs';
import {transactions,hash} from '../codex-api-providers/backend/files.mjs';
import {parseTOML} from '../codex-api-providers/backend/vendor/toml.mjs';
import {validate} from '../codex-api-providers/shared/providers.mjs';

const secret=randomUUID();
const official={slug:'official',display_name:'官方',priority:1,metadata:{unchanged:true}};
const original=JSON.stringify({etag:'unchanged',models:[official,{slug:'other',extra:'keep'}]});
const config=[
  '# preserve comments','model_provider = "openai" # official','model = "official" # note',
  'forced_login_method = "chatgpt"','cli_auth_credentials_store = "file"',
  "notes = '''multi line",'[model_providers.relay]',"model = \"ignored\"'''",
  '[profiles.unrelated]','model = "other"','model_provider = "unrelated"',
  '[model_providers.unrelated]','name="Kept"','base_url = "https://relay.example/v1"',
  'experimental_bearer_token = "private-existing-data"','[projects."C:/example"]','trust_level="trusted"',''
].join('\r\n');
const provider={id:'relay',name:'测试供应商',baseUrl:'https://relay.example',apiKey:secret,defaultModel:'alpha',
  models:[{id:'alpha',prefix:'诺亚 · ',displayName:'Alpha',contextWindow:128000,sort:45},{id:'official'},{id:'off',enabled:false}]};

async function env(t,seed=true) {
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'codex-providers-'));
  const home=path.join(base,'home'),dir=path.join(base,'extension');
  await fs.mkdir(home);
  const write=(n,s)=>fs.writeFile(path.join(home,n),s);
  const read=n=>fs.readFile(path.join(home,n),'utf8');
  if(seed){await write('config.toml',config);await write('models.json',original);}
  await write('auth.json','{"login":"chatgpt","token":"private-auth-fixture"}');
  let settings={codexHome:home};
  const handlers=new Map();
  const ctx={dataDir:dir,readSettings:async()=>settings,writeSettings:async s=>{settings=s;},handle:(m,f)=>handlers.set(m,f)};
  let stop=await activate(ctx);
  t.after(async()=>{await stop();await fs.rm(base,{recursive:true,force:true});});
  const call=(method,args={})=>handlers.get(method)(args);
  const list=()=>call('listProviders');
  const update=async(method,args)=>call(method,{...args,revision:(await list()).revision});
  const save=(p=provider,edit=false)=>update('saveProvider',{provider:p,edit});
  const plan=(target='relay',model)=>update('getConfigPreview',{target,model});
  const apply=async(preview)=>call('applyConfig',{token:(await preview).token});
  const restore=async()=>call('restoreBackup',{time:(await call('getConfig')).backup.time});
  const restart=async()=>{await stop();stop=await activate(ctx);};
  return {home,dir,read,write,call,list,update,save,plan,apply,restore,restart,close:()=>stop()};
}
test('TOML preserves nested assignments, accounts, comments, and private entries. Catalog retains original rows.',async t=>{
  const e=await env(t);const result=await e.save();
  assert.equal(result.providers[0].apiKeyMasked,'••••••••');
  const plan=await e.plan();
  assert(plan.changed);
  assert(!/private-auth-fixture|private-existing-data/.test(JSON.stringify(plan)));
  assert.equal(await e.read('config.toml'),config);
  await e.apply(plan);
  const text=await e.read('config.toml');
  assert(text.includes('model = "alpha" # note'));
  assert(text.includes(config.slice(config.indexOf('forced_login_method'))));
  const tree=parseTOML(text).body[0].body;
  const value=k=>tree.find(n=>n.key.keys[0].name===k).value.value;
  assert.equal(value('model_catalog_json'),path.join(e.home,'models.json'));
  assert.equal(value('model_provider'),'relay');
  const data=JSON.parse(await e.read('models.json'));
  assert.deepEqual(data.models.slice(0,2),JSON.parse(original).models);
  assert.equal(data.etag,'unchanged');assert.equal(data.models.length,3);
  assert.equal(data.models[2].display_name,'诺亚 · Alpha');
  assert.equal(data.models[2].priority,45);
  assert.equal(data.models[2].context_window,128000);
  assert(!JSON.stringify([plan,result,text,data,await e.call('exportProviders')]).includes(secret));
  const args=JSON.parse(text.match(/args = (\[.+\]), refresh_interval/)[1]);
  assert(execFileSync(process.execPath,args,{encoding:'utf8'})===secret);
  await e.restart();
  assert.equal((await e.plan()).changed,false);
  await e.restore();
  assert.equal(await e.read('config.toml'),config);assert.equal(await e.read('models.json'),original);
  assert.equal(await e.read('auth.json'),'{"login":"chatgpt","token":"private-auth-fixture"}');
});
test('Switch back to official, prune only disabled or deleted managed rows, retain hand-edited models',async t=>{
  const e=await env(t);
  await e.save();await e.apply(e.plan());
  assert.equal((await e.call('getConfig')).official,'official');
  const data=JSON.parse(await e.read('models.json'));data.models[2].display_name='manual';
  await e.write('models.json',JSON.stringify(data));
  await e.update('deleteProvider',{id:'relay'});
  await assert.rejects(e.plan('keep'),/默认供应商/);
  await e.apply(e.plan('openai','official'));
  const text=await e.read('config.toml');
  assert(text.includes('model_provider = "openai"'));
  assert(!text.includes('name = "测试供应商"'));
  assert((await e.read('models.json')).includes('manual'));
  assert((await e.read('auth.json')).includes('chatgpt'));
});
test('Provider ownership conflicts, stale previews, malformed inputs and stale restore never overwrite files',async t=>{
  const e=await env(t);await e.save({...provider,id:'unrelated'});
  await assert.rejects(e.plan('keep'),/冲突/);
  await e.update('deleteProvider',{id:'unrelated'});await e.save();
  const p=await e.plan();await e.write('config.toml',config+'# external\n');
  await assert.rejects(e.apply(p),/变化/);
  assert.equal(await e.read('models.json'),original);
  await assert.rejects(e.apply(p),/失效/);
  await e.write('models.json','{ invalid');
  await assert.rejects(e.plan(),/损坏/);
  await e.write('models.json',original);await e.apply(e.plan());
  const text=await e.read('config.toml');
  await e.write('config.toml',text.replace('测试供应商','改动'));
  await assert.rejects(e.restore(),/外部修改/);
  await assert.rejects(e.plan(),/手工修改/);
  await e.write('config.toml','[missing');
  await assert.rejects(e.plan(),/语法/);
});
test('First apply seeds official cache and custom catalog. Restore removes newly created files.',async t=>{
  const e=await env(t,false);
  await e.write('models_cache.json',JSON.stringify({models:[official]}));
  await e.save({...provider,id:'acme.x'});
  await e.apply(e.plan('acme.x'));
  assert((await e.read('config.toml')).includes('[model_providers."acme.x"]'));
  assert.deepEqual(JSON.parse(await e.read('models.json')).models[0],official);
  await e.restore();
  await assert.rejects(e.read('config.toml'),{code:'ENOENT'});await assert.rejects(e.read('models.json'),{code:'ENOENT'});
  await e.write('config.toml','model_catalog_json="custom.json"\n');
  await e.write('custom.json',original);
  await e.apply(e.plan('acme.x'));
  assert.equal(await e.read('custom.json'),original);
  assert.equal(JSON.parse(await e.read('models.json')).models.length,3);
});
test('Import validates entire file, handles each conflict, supports copying and prevents key reuse on address changes',async t=>{
  const e=await env(t);const first=await e.save();
  const copy=await e.update('duplicateProvider',{id:'relay'});
  assert(!copy.providers[1].enabled);
  assert(!JSON.stringify(copy).includes(secret));
  await assert.rejects(e.call('deleteProvider',{revision:first.revision,id:'relay'}),/更新/);
  const data=await e.call('exportProviders',{includeKeys:true});
  assert(!JSON.stringify(data).includes(secret)&&!('apiKey' in data.providers[0]));
  data.providers[0].name='changed';data.providers[1].name='ignored';
  data.providers.push({...data.providers[0],id:'third'});
  const inspect=await e.call('inspectImport',{payload:data});
  assert.deepEqual(inspect.conflicts,['relay',copy.id]);
  await assert.rejects(e.update('importProviders',{payload:data}),/冲突/);
  const r=await e.update('importProviders',{payload:data,choices:{relay:'overwrite',[copy.id]:'skip'}});
  assert.deepEqual([r.added,r.overwritten,r.skipped],[1,1,1]);assert(r.providers[0].hasApiKey);
  assert(!r.providers[2].hasApiKey);assert.notEqual(r.providers[1].name,'ignored');
  data.providers.push({id:'bad',name:'invalid',baseUrl:'https://invalid.example',models:[{id:'',enabled:1}]});
  await assert.rejects(e.update('importProviders',{payload:data}));
  assert.deepEqual((await e.list()).providers,r.providers);
  const changed={...data.providers[0],baseUrl:'https://other.example'};
  await assert.rejects(e.save(changed,true),/地址已改变/);
  const res=await e.update('importProviders',{payload:{version:1,providers:[changed]},choices:{relay:'overwrite'}});
  assert.equal(res.providers[0].hasApiKey,false);
  for(const bad of [{id:'openai'},{id:'abc..def'},{id:'../bad'},{name:''},{apiKey:'\na bc'},
    {enabled:'false'},{baseUrl:'https://abc:pass@test.local'},{baseUrl:'https://test.local?key=wrong'},
    {wireApi:'bad'},{models:[{id:'x',sort:1.2}]},{models:[{id:'x',contextWindow:-2}]}])
    assert.throws(()=>validate({...provider,...bad}));
});
test('Atomic write failure rolls back a prior file; startup recovers a half-finished transaction',async t=>{
  const e=await env(t);
  const tx=await transactions(e.dir);
  const file=path.join(e.home,'config.toml');
  const tooLong=path.join(e.home,'x'.repeat(241));
  await assert.rejects(tx.commit('failure',[{file,before:config,after:'changed'},{file:tooLong,before:null,after:'oops'}]));
  assert.equal(await e.read('config.toml'),config);
  const pending=path.join(e.dir,'history',Date.now()+'-'+randomUUID());
  await fs.mkdir(pending);
  await fs.writeFile(path.join(pending,'0.bak'),config);
  await fs.writeFile(path.join(pending,'record.json'),JSON.stringify({items:[{file,before:hash(config),after:hash('partial')}]}));
  await fs.writeFile(file,'partial');
  await e.restart();assert.equal(await e.read('config.toml'),config);
});
test('Models, inference, failures, timeout and Chat conversion with local bearer and independent upstream auth',async t=>{
  const e=await env(t);
  const requests=[];
  const server=createServer(async(req,res)=>{
    const payload=[];for await(const c of req)payload.push(c);
    const send=(status,obj)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj));};
    if(req.url.startsWith('/slow/'))return;
    if(req.url.startsWith('/redirect/')){res.writeHead(302,{location:'/v1/models'});res.end();return;}
    if(req.url.startsWith('/echo/'))return send(200,{data:[{id:secret}]});
    if(req.url.startsWith('/404/'))return send(404,{error:secret});
    if(req.url.startsWith('/400/'))return send(400,{error:secret});
    if(req.headers.authorization!=='Bearer '+secret)return send(401,{error:req.headers.authorization});
    if(req.url==='/v1/models')return send(200,{data:[{id:'alpha'},{id:'beta'},{id:'alpha'}]});
    requests.push([req.url,JSON.parse(Buffer.concat(payload).toString())]);
    if(req.url.endsWith('/chat/completions'))return send(200,{choices:[{message:{content:'OK'}}]});
    return send(200,{output:[{type:'message'}]});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const baseUrl='http://127.0.0.1:'+server.address().port;
  await e.save({...provider,baseUrl});
  const run=(args={})=>e.call('testConnection',{id:'relay',...args});
  assert.equal((await e.call('fetchModels',{id:'relay'})).models.length,2);
  assert((await run()).ok);assert.equal(requests.length,0);
  assert((await run({sendRequest:true})).ok);assert.equal(requests[0][0],'/v1/responses');
  assert.match((await run({sendRequest:true,model:'missing'})).summary,/模型不存在/);
  await e.save({...provider,baseUrl,apiKey:'wrong-test-key'},true);
  const denied=await run();assert.match(denied.summary,/401/);assert(!JSON.stringify(denied).includes('wrong-test-key'));
  for (const [p,matcher] of [['404',/404/],['400',/400/],['redirect',/重定向/],['echo',/异常/],['slow',/超时/]]) {
    await e.save({...provider,baseUrl:baseUrl+'/'+p},true);
    const reply=await run();assert.match(reply.summary,matcher);assert(!JSON.stringify(reply).includes(secret));
  }
  await e.save({...provider,baseUrl,wireApi:'chat'},true);
  await e.apply(e.plan());
  const configText=await e.read('config.toml');
  const endpoint=configText.match(/base_url = "(http:\/\/127[^"]+)"/)[1]+'/responses';
  const args=JSON.parse(configText.match(/args = (\[.+\]), refresh_interval/)[1]);
  const token=execFileSync(process.execPath,args,{encoding:'utf8'});
  assert(token!==secret);
  assert.equal((await fetch(endpoint,{method:'POST'})).status,403);
  const post=()=>fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({input:'hello',model:'alpha',stream:true})});
  assert.match(await (await post()).text(),/response.completed/);
  assert.equal(requests.at(-1)[0],'/v1/chat/completions');
  await e.restart();assert.equal((await post()).status,200);
  await e.close();await assert.rejects(post());
});
test('requires_openai_auth only uses a variable name, never inline credentials',async t=>{
  const e=await env(t);await e.save({...provider,requiresOpenaiAuth:true});
  const plan=await e.plan();
  assert(plan.diff.includes('requires_openai_auth = true'));
  assert(plan.diff.includes('env_key = "CODEX_RELAY_RELAY_KEY"'));
  assert(!plan.diff.includes(secret));assert(!plan.diff.includes('auth = {'));
});
