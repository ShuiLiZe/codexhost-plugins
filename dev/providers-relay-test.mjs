import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {relayHealth} from '../codex-api-providers/backend/relay-health.mjs';
import {chatBridge} from '../codex-api-providers/backend/chat.mjs';
import {inspectBody,upload,requestBudget,maxBody,maxInFlight} from '../codex-api-providers/backend/relay-body.mjs';

const MiB=1024*1024;
const payload=(size=maxBody)=>{
  const head=Buffer.from('{"input":"你好'),tail=Buffer.from('","stream":true,"model":"alpha"}');
  return Buffer.concat([head,Buffer.alloc(size-head.length-tail.length,97),tail]);
};
async function until(fn) {
  for(let n=0;n<300;n++){if(fn())return;await delay(10);}
  assert.fail('Local operation did not settle');
}
async function lab(t,handler,wireApi='responses') {
  const requests=[];
  const upstream=createServer(async(req,res)=>{
    const chunks=[];
    for await(const part of req)chunks.push(part);
    const raw=Buffer.concat(chunks);
    requests.push({url:req.url,headers:req.headers,raw});
    handler(res,requests.at(-1));
  });
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  t.after(()=>{upstream.closeAllConnections();upstream.close();});
  const provider={id:'mock',enabled:true,wireApi,restrictModels:true,bridgeToken:randomUUID(),
    baseUrl:'http://127.0.0.1:'+upstream.address().port+'/v1',
    models:[{id:'alpha',enabled:true},{id:'off',enabled:false}]};
  const stop=new AbortController();
  const bridge=chatBridge(()=>[provider],stop.signal);
  const url='http://127.0.0.1:'+await bridge.listen()+'/mock/v1/responses';
  t.after(async()=>{stop.abort();await bridge.close();});
  const headers={authorization:'Bearer '+provider.bridgeToken};
  const post=(body,{suffix='',signal}={})=>fetch(url+suffix,{method:'POST',headers,body,signal});
  return {requests,bridge,url,headers,post,stop};
}

test('Top-level routing ignores strings and nested fields, handles escaped keys and preserves every other byte',async()=>{
  const raw=Buffer.from(' \r\n { "input":[{"model":"inner","stream":true,"text":"\\\"model\\\": 🪐 \\u0000"}],'+
    '"'+('k'.repeat(70000))+'": {"n":[null,true,false,-1.12e+2,0.5,-0]}, "\\u006dodel" : "auto\\u002Falpha" , "str\\u0065am":false } \n');
  const info=inspectBody(raw);
  assert.equal(info.model,'auto/alpha');assert.equal(info.stream,false);
  const target='模型/"line\\id';
  for(const model of [target,info.model]) {
    const {body,length}=upload(info,model);
    const result=Buffer.concat(await Array.fromAsync(body));
    assert.equal(result.length,length);
    assert.deepEqual(result,model===target?Buffer.from(raw.toString().replace('"auto\\u002Falpha"',JSON.stringify(target))):raw);
  }
});

test('Invalid JSON, duplicate routing fields and malformed UTF-8 never reach the provider',async t=>{
  const {post,requests}=await lab(t,res=>res.end());
  for (const body of [
    '{"model":"alpha","m\\u006fdel":"off"}','{"model":"off","model":"alpha"}',
    '{"model":"alpha","stream":true,"stream":false}','{"model":"alpha","stream":"false"}',
    '{"model":"alpha"} {}','{"model":"alpha",}','{"model":"alpha","x":"\\uZ123"}',
    '{"model":"alpha","x":"\\x"}','{"model":"alpha","x":"line\nbreak"}',
    '{"model":"alpha","x":[1,]}','{"model":"alpha","x":-2.}','{"model":"alpha","x":01}',
    '{"model":"alpha","x":1e+}','{"model":"alpha","x":null', '{"model":"alpha","x":truee}',
    Buffer.concat([Buffer.from('{"model":"alpha","input":"'),Buffer.from([0xc3]),Buffer.from('"}')])
  ]) {
    const res=await post(body);assert.equal(res.status,400);
    assert.deepEqual(await res.json(),{error:{message:'Invalid relay request'}});
  }
  for(const body of ['{"input":{"model":"alpha"}}','{"model":null}','{"model":"off"}',
    '{"model":"auto/off"}','{"input":"'+('a'.repeat(MiB))+'","model":"missing"}'])
    assert.equal((await post(body)).status,403);
  assert.equal(requests.length,0);
});

test('SSE is opt-in, compact asks for JSON, and alias rewriting changes only the model',async t=>{
  const {requests,post}=await lab(t,(res,{headers})=>{
    res.writeHead(200,{'Content-Type':headers.accept+'; charset=utf-8'});
    res.end(headers.accept==='text/event-stream'?'data: [DONE]\n\n':'{"ok":true}');
  });
  for (const [stream,suffix,sse] of [[true,'',true],[false,'',false],[undefined,'',false],[null,'',false],[true,'/compact',false]]) {
    const body='{\n  "input":'+JSON.stringify('中转 🪐 '+('X'.repeat(100000)))+',\n'+
      (stream===undefined?'':'"stream":'+stream+',')+' "model" : "auto/alpha" \n}\n';
    const res=await post(body,{suffix});
    assert.equal(res.status,200);
    assert.equal(await res.text(),sse?'data: [DONE]\n\n':'{"ok":true}');
    const entry=requests.at(-1);
    assert.equal(entry.url,'/v1/responses'+suffix);
    assert.equal(entry.headers.accept,sse?'text/event-stream':'application/json');
    assert.equal(entry.headers['content-length'],String(entry.raw.length));
    assert.deepEqual(entry.raw,Buffer.from(body.replace('"auto/alpha"','"alpha"')));
  }
});

test('Chat translates only approved requests and still returns both JSON and Responses events',async t=>{
  const {requests,post}=await lab(t,res=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:'done'}}]}));
  },'chat');
  for(const stream of [true,false]) {
    const body={input:[{role:'user',content:[{text:'hello'}]}],stream,model:'auto/alpha'};
    const res=await post(JSON.stringify(body));
    assert.equal(res.status,200);
    if(stream)assert.match(await res.text(),/event: response\.completed/);
    else assert.equal((await res.json()).model,'alpha');
    const entry=requests.at(-1);
    assert.equal(entry.url,'/v1/chat/completions');assert.equal(entry.headers.accept,'application/json');
    assert.deepEqual(JSON.parse(entry.raw),{model:'alpha',messages:[{role:'user',content:'hello'}],stream:false});
  }
  assert.equal((await post('{"model":"off","input":null}')).status,403);
  assert.equal(requests.length,2);
});

test('Concurrent byte budget refuses excess work without disturbing admitted requests',async t=>{
  const pending=[];
  const {bridge,post,requests}=await lab(t,res=>pending.push(res));
  const body=payload();
  const calls=Array.from({length:maxInFlight/maxBody},()=>post(body));
  await until(()=>pending.length===calls.length);
  assert.equal(bridge.stats().bytes,maxInFlight);
  const busy=await post('{"model":"alpha"}');
  assert.equal(busy.status,429);assert.equal(busy.headers.get('retry-after'),'2');
  assert.equal(bridge.stats().rejected,1);
  assert.equal(requests.length,calls.length);
  for(const res of pending) {
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: [DONE]\n\n');
  }
  for(const res of await Promise.all(calls))assert.equal(await res.text(),'data: [DONE]\n\n');
  await until(()=>bridge.stats().active===0);
  assert.equal(bridge.stats().bytes,0);
});

test('Limits cover declared and chunked uploads and release on interrupted upload',async t=>{
  const {url,headers,requests,bridge}=await lab(t,res=>{
    res.writeHead(200,{'Content-Type':'application/json'});res.end('{}');
  });
  for(const chunked of [false,true]){
    const code=await new Promise((resolve,reject)=>{
      const req=request(url,{method:'POST',headers:{...headers,...(!chunked&&{'content-length':maxBody+1})}},res=>{
        res.resume();resolve(res.statusCode);
      });
      req.on('error',reject);
      if(chunked){req.write(payload());req.end(' ');}else req.flushHeaders();
    });
    assert.equal(code,413);
  }
  const req=request(url,{method:'POST',headers});req.on('error',()=>{});
  req.write('{"input":"');
  await until(()=>bridge.stats().bytes>0);
  req.destroy();
  await until(()=>bridge.stats().active===0);
  assert.equal(bridge.stats().bytes,0);assert.equal(requests.length,0);
  const body=payload(170000);
  const response=new Promise((resolve,reject)=>{
    const next=request(url,{method:'POST',headers},res=>{res.resume();resolve(res.statusCode);});
    next.on('error',reject);
    for(let i=0;i<body.length;i+=337)next.write(body.subarray(i,i+337));
    next.end();
  });
  assert.equal(await response,200);
  assert.deepEqual(requests[0].raw,body);
});

test('Client cancellation before headers or during SSE closes upstream and frees the slot',async t=>{
  let closed=0;
  const {post,requests,bridge}=await lab(t,res=>{
    res.once('close',()=>closed++);
    if(requests.length===2){
      res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: hello\n\n');
    }
  });
  for(const n of [1,2]) {
    const ctl=new AbortController();
    const response=post(payload(MiB),{signal:ctl.signal});
    await until(()=>requests.length===n);
    if(n===2)assert.equal((await response).status,200);
    assert.equal(bridge.stats().bytes,MiB);
    ctl.abort();
    if(n===1)await assert.rejects(response,{name:'AbortError'});
    await until(()=>closed===n&&bridge.stats().active===0);
    assert.equal(bridge.stats().bytes,0);
  }
});

test('Byte accounting handles growth, a rejected reservation and release',()=>{
  const b=requestBudget(100),a=b.enter(),c=b.enter();
  a.reserve(40);a.reserve(80);c.reserve(20);
  assert.throws(()=>c.reserve(21),{status:429});assert.equal(b.stats().bytes,100);
  c.release();a.release();
  assert.equal(b.stats().bytes,0);assert.equal(b.stats().active,0);
});

test('Chat text parts, nested tool output and repeated SSE text survive byte conversion',async t=>{
  const long='测 🪐 \\ " \n \u0001 '.repeat(7000);
  const args=JSON.stringify({value:long});
  const {post,requests,bridge}=await lab(t,res=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:long,
      tool_calls:[{id:'tool',function:{name:'sample',arguments:args}}]}}]}));
  },'chat');
  const output=JSON.parse('{"__proto__":true,"constructor":"a","a":[1,false,null]}');
  output.text=long;
  const input=[
    {role:'developer',content:[{text:long},{text:'line 2'}]},
    {type:'function_call',name:'sample',call_id:'tool',arguments:args},
    {type:'function_call_output',call_id:'tool',output}
  ];
  const body=JSON.stringify({input,stream:true,model:'alpha',tools:[
    {type:'function',name:'sample',description:long,parameters:{type:'object',properties:{foo:{type:'string'}}}}
  ]});
  const res=await post(body);
  assert.equal(res.status,200);
  const events=(await res.text()).trim().split('\n\n').map((pair,i)=>{
    const [event,data]=pair.split('\n');
    const value=JSON.parse(data.slice(6));
    assert.equal(event,'event: '+value.type);
    assert.equal(value.sequence_number,i);
    return value;
  });
  assert.equal(events.find(e=>e.type==='response.output_text.delta').delta,long);
  assert.equal(events.at(-1).response.output[1].arguments,args);
  assert.equal(events.at(-1).response.output[0].content[0].text,long);
  const parsed=JSON.parse(requests[0].raw);
  assert.deepEqual(parsed.messages[0],{role:'system',content:long+'\nline 2'});
  assert.equal(parsed.messages[1].tool_calls[0].function.arguments,args);
  assert.equal(parsed.tools[0].function.description,long);
  assert.deepEqual(JSON.parse(parsed.messages[2].content),output);
  await until(()=>bridge.stats().active===0);
  assert.equal(bridge.stats().bytes,0);
});

test('Invalid or excessive upstream replies, HTTP errors and stopped relays do not echo content or leak reservations',async t=>{
  const canary=randomUUID();
  for(const wire of ['chat','responses']){
    const {post,requests,bridge,stop}=await lab(t,res=>{
      if(requests.length===1){res.writeHead(503);res.end(canary);return;}
      if(requests.length===2){
        res.writeHead(200,{'content-type':wire==='chat'?'application/json':'text/html'});
        res.end(canary);return;
      }
      if(requests.length===3&&wire==='chat'){
        res.writeHead(200,{'content-type':'application/json'});
        res.end(Buffer.alloc(maxBody+1,32));return;
      }
      res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: started\n\n');
    },wire);
    const body=JSON.stringify({input:'hi',model:'alpha'});
    for(const code of wire==='chat'?[503,502,502]:[503,502]){
      const res=await post(body);
      assert.equal(res.status,code);assert(!(await res.text()).includes(canary));
      await until(()=>bridge.stats().active===0&&bridge.stats().lastError?.status===code);
      assert.equal(bridge.stats().bytes,0);
    }
    const stopped=post(body);
    await until(()=>requests.length===(wire==='chat'?4:3));
    if(wire==='responses')await stopped;
    stop.abort();
    const response=await stopped;
    if(wire==='responses')await assert.rejects(response.text());
    else assert.equal(response.status,502);
    await until(()=>bridge.stats().active===0);
    assert.equal(bridge.stats().bytes,0);
  }
});

test('Health keeps two bounded numerical samples and an HTTP status, never user data',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'relay-stats-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'relay-health.json'),secret=randomUUID();
  const {bridge,post}=await lab(t,res=>{res.writeHead(503);res.end(secret);});
  await writeFile(file,'{ malformed');
  const health=await relayHealth(dir,bridge);
  assert.equal(health.snapshot().previous,null);
  const res=await post(JSON.stringify({model:'alpha',input:secret}));
  assert.equal(res.status,503);
  await until(()=>bridge.stats().failed===1);
  const {current,listening}=health.snapshot();
  assert(listening&&current.peakBytes>0&&current.peakRss>=current.rss);
  assert.equal(current.lastError.status,503);
  await health.close();
  const sample=JSON.parse(await readFile(file,'utf8'));
  assert(!JSON.stringify(sample).includes(secret));
  sample.current.user=secret;sample.current.lastError.trace=secret;
  await writeFile(file,JSON.stringify(sample));
  const next=await relayHealth(dir,bridge);
  assert.equal(next.snapshot().previous.lastError.status,503);
  assert(!JSON.stringify(next.snapshot()).includes(secret));
  await next.close();
  const saved=await readFile(file,'utf8');
  assert(saved.length<2048&&!saved.includes(secret)&&!saved.includes('alpha'));
  assert.deepEqual(Object.keys(JSON.parse(saved)),['current','previous']);
  const unwritable=await relayHealth(file,bridge);
  await unwritable.close();
  assert.equal(unwritable.snapshot().writeFailed,true);
  assert.equal(bridge.stats().active,0);
});
