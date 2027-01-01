import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {randomUUID} from 'node:crypto';
import {chatBridge} from '../codex-api-providers/backend/chat.mjs';

const original='alpha',first='one-alpha',second='ch-relay-two--alpha';
async function fixture(t) {
  const state={requests:[],providers:[]};
  async function upstream(name) {
    const server=createServer(async(req,res)=>{
      let raw='';for await (const part of req) raw+=part;
      const body=JSON.parse(raw);
      state.requests.push({name,path:req.url,body,headers:req.headers});
      if (state.redirect) {
        res.writeHead(307,{location:state.redirect});
        return res.end();
      }
      res.writeHead(200,{'content-type':body.stream?'text/event-stream':'application/json',
        'x-request-id':'test-id','x-codex-turn-state':'turn','x-codex-primary-used-percent':'11',
        'x-codex-relay':'private','set-cookie':'private=1',connection:'x-models-etag','x-models-etag':'hop'});
      res.end(body.stream?'data: ok\n\n':JSON.stringify({output:[],choices:[{message:{content:'ok'}}]}));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.closeAllConnections();server.close();});
    return 'http://127.0.0.1:'+server.address().port+'/v1';
  }
  const bridge=chatBridge(()=>state.providers,new AbortController().signal,undefined,()=>state.binding);
  const port=await bridge.listen();
  t.after(bridge.close);
  const token=randomUUID()+randomUUID();
  state.url='http://127.0.0.1:'+port+'/_codex/v1';
  state.binding={port,token,gateway:await upstream('gateway'),official:[original],routes:[]};
  for (const [id,slug,wireApi] of [['one',first,'responses'],['two',second,'chat']]) {
    const baseUrl=await upstream(id),instance=randomUUID();
    state.providers.push({id,instance,wireApi,baseUrl,enabled:true,apiKey:randomUUID(),
      models:[{id:original,enabled:true},{id:'unpublished',enabled:true}]});
    state.binding.routes.push({provider:id,slug,model:original,instance,baseUrl,wireApi});
  }
  state.headers={'x-codex-relay':token,authorization:'Bearer fixture','chatgpt-account-id':'test',
    'x-codex-turn-state':'testing','session-id':'test','x-api-key':'other',cookie:'private=1'};
  state.post=async(model,{endpoint='/responses',headers=state.headers,stream=false}={})=>{
    const res=await fetch(state.url+endpoint,{method:'POST',headers,
      body:JSON.stringify({model,stream,input:'hi',service_tier:'priority'})});
    return {status:res.status,headers:res.headers,text:await res.text()};
  };
  state.list=async()=> (await (await fetch(state.url+'/models',{headers:state.headers})).json()).data.map(m=>m.id);
  return state;
}

test('Codex uses each approved upstream for the same model, isolating headers and preserving streams',async t=>{
  const l=await fixture(t);
  assert.deepEqual(await l.list(),[original,first,second]);
  const official=await l.post(original,{stream:true});
  assert.equal(official.text,'data: ok\n\n');
  assert.equal(official.headers.get('x-request-id'),'test-id');
  assert.equal(official.headers.get('x-codex-turn-state'),'turn');
  assert.equal(official.headers.get('x-codex-primary-used-percent'),'11');
  for (const key of ['set-cookie','x-codex-relay','x-models-etag'])assert(!official.headers.has(key));
  const one=await l.post(first,{stream:true});
  assert.equal(one.text,official.text);
  assert(!one.headers.has('x-codex-turn-state'));
  assert.match((await l.post(second,{stream:true})).text,/event: response\.completed/);
  assert.deepEqual(l.requests.map(r=>[r.name,r.path,r.body.model]),[
    ['gateway','/v1/responses',original],['one','/v1/responses',original],['two','/v1/chat/completions',original]]);
  assert.equal(l.requests[1].body.service_tier,'priority');
  assert.deepEqual(l.requests[2].body.messages,[{role:'user',content:'hi'}]);
  for (const r of l.requests) for (const k of ['x-codex-relay','cookie','x-api-key'])assert(!r.headers[k]);
  for (const key of ['authorization','chatgpt-account-id','x-codex-turn-state','session-id']) {
    assert.equal(l.requests[0].headers[key],l.headers[key]);
    if (key!=='authorization')assert(l.requests.slice(1).every(r=>!r.headers[key]));
  }
  assert.deepEqual(l.requests.slice(1).map(r=>r.headers.authorization),l.providers.map(p=>'Bearer '+p.apiKey));
});

test('Only approved Responses models can compact, preserving native auto/ on the gateway',async t=>{
  const l=await fixture(t),options={endpoint:'/responses/compact'};
  assert.equal((await l.post('auto/'+original,options)).status,200);
  assert.equal((await l.post('auto/'+first,options)).status,200);
  assert.equal((await l.post(second,options)).status,403);
  assert.deepEqual(l.requests.map(r=>[r.name,r.path,r.body.model]),[
    ['gateway','/v1/responses/compact','auto/'+original],['one','/v1/responses/compact',original]]);
});

test('Local Codex route requires its own header, host and binding and never follows redirects',async t=>{
  const l=await fixture(t);
  for (const headers of [{authorization:l.headers.authorization},{...l.headers,'x-codex-relay':'old'},
    {...l.headers,origin:'https://example.test'},{...l.headers,'sec-fetch-site':'same-origin'}])
    assert.equal((await l.post(first,{headers})).status,403);
  const foreignHost=await new Promise((resolve,reject)=>{
    request(l.url+'/models',{headers:{...l.headers,host:'localhost'}},res=>{
      res.resume();resolve(res.statusCode);
    }).on('error',reject).end();
  });
  assert.equal(foreignHost,403);
  assert.equal((await fetch(l.url+'/models')).status,403);
  for (const id of ['unpublished','auto/unpublished','one-unpublished','auto/auto/'+original])
    assert.equal((await l.post(id)).status,403);
  assert.equal(l.requests.length,0);
  l.redirect=l.binding.gateway+'/responses';
  assert.equal((await l.post(first)).status,502);
  assert.equal(l.requests.length,1);
  l.binding=null;
  assert.equal((await l.post(original)).status,403);
});

test('Provider edits, removal and local recursion cannot redirect an approved alias to another line',async t=>{
  const l=await fixture(t),[p,other]=l.providers;
  for (const change of [{enabled:false},{codexEnabled:false},{baseUrl:other.baseUrl},{instance:randomUUID()},
    {requiresOpenaiAuth:true},{models:[{id:original,enabled:false}]},{wireApi:'chat'}]) {
    l.providers[0]={...p,...change};
    assert.deepEqual(await l.list(),[original,second]);
    assert.equal((await l.post(first)).status,403);
  }
  l.providers.shift();
  assert.equal((await l.post(first)).status,403);
  l.binding.routes[0].baseUrl=l.url;
  l.providers.push({...p,baseUrl:l.url});
  assert.equal((await l.post(first)).status,403);
  assert.equal((await l.post(original)).status,200);
  l.binding.gateway='http://127.0.0.1:'+l.binding.port+'/v1';
  assert.equal((await l.post(original)).status,403);
  assert.deepEqual(l.requests.map(r=>r.name),['gateway']);
});
