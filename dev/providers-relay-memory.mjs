// Exercise the packaged relay in an isolated 128 MiB old-space process.
// Only synthetic HTTP traffic between ephemeral loopback listeners is used.
import {fork} from 'node:child_process';
import {createServer,request} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chatBridge} from '../codex-api-providers/backend/chat.mjs';

const MiB=2**20;
const digest=b=>createHash('sha256').update(b).digest('hex');
const mib=b=>Math.round(b/MiB*10)/10;
const stream='data: [DONE]\n\n';
if(process.argv[2]==='child'){
  const provider={id:'synthetic',enabled:true,restrictModels:true,wireApi:process.argv[4],
    baseUrl:'http://127.0.0.1:'+Number(process.argv[3])+'/v1',bridgeToken:randomUUID(),
    models:[{id:'demo',enabled:true}]};
  const stop=new AbortController(),bridge=chatBridge(()=>[provider],stop.signal);
  process.on('message',async op=>{
    if(op==='stop'){
      stop.abort();await bridge.close();process.disconnect();
    }else if(op==='sample') {
      global.gc();
      const {heapUsed,rss,arrayBuffers}=process.memoryUsage();
      process.send({heapUsed,rss,arrayBuffers,...bridge.stats()});
    }
  });
  process.send({port:await bridge.listen(),nonce:provider.bridgeToken});
} else {
  const orders=['first','second','middle','last'];
  const rows=[];
  for(const order of orders) {
    for(let round=1;round<=3;round++)rows.push({order,round,...await measure(order,4,4*MiB)});
  }
  const max=await measure('last',4,12*MiB);
  const chat=await measure('last',4,12*MiB-1024,true);
  const summary=orders.map(order=>{
    const samples=rows.filter(r=>r.order===order);
    const mid=k=>mib(samples.map(r=>r.held[k]).sort((a,b)=>a-b)[1]);
    return {order,heapMiB:mid('heapUsed'),rssMiB:mid('rss'),buffersMiB:mid('arrayBuffers')};
  });
  process.stdout.write(JSON.stringify({node:process.version,summary,rows,max,chat},null,2)+'\n');
}

function payload(order,size) {
  const fields=['"stream":true','"input":"测试!"','"metadata":{"model":"nested","stream":false}'];
  fields.splice({first:0,second:1,middle:2,last:3}[order],0,'"model":"demo"');
  const [head,tail]=('{'+fields.join(',')+'}').split('!').map(x=>Buffer.from(x));
  return Buffer.concat([head,Buffer.alloc(size-head.length-tail.length,97),tail]);
}

function send({port,nonce},body,chat) {
  return new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port,path:'/synthetic/v1/responses',method:'POST',
      headers:{authorization:'Bearer '+nonce,'content-length':body.length,'content-type':'application/json'}},res=>{
        let output=chat?0:'';
        res.on('error',reject);
        res.on('data',part=>output+=chat?part.length:part.toString());
        res.on('end',()=>resolve([res.statusCode,output]));
      });
    req.on('error',reject).end(body);
  });
}

async function measure(order,count,size,chat=false) {
  const body=payload(order,size);
  const hash=digest(chat?JSON.stringify({model:'demo',messages:[{role:'user',content:JSON.parse(body).input}],stream:false}):body);
  const reply=chat?Buffer.from(JSON.stringify({choices:[{message:{content:'测试'+'x'.repeat(size)}}]})):stream;
  const all=Promise.withResolvers(),waiting=[];
  const server=createServer(async(req,res)=>{
    try{
      const h=createHash('sha256');
      for await(const part of req)h.update(part);
      assert.equal(h.digest('hex'),hash);
      assert.equal(req.url,chat?'/v1/chat/completions':'/v1/responses');
      assert.equal(req.headers.accept,chat?'application/json':'text/event-stream');
      waiting.push(res);
      if(waiting.length===count)all.resolve();
    }catch(error){all.reject(error);}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const child=fork(fileURLToPath(import.meta.url),['child',String(server.address().port),chat?'chat':'responses'],{
    execArgv:['--max-old-space-size=128','--expose-gc'],windowsHide:true,
    env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH},stdio:['ignore','ignore','inherit','ipc']
  });
  const exit=once(child,'exit');
  const failed=exit.then(([code,signal])=>{throw Error('Relay exited early: '+(signal??code));});
  let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Local timeout')),30000);});
  const wait=p=>Promise.race([p,failed,timeout]);
  async function sample() {
    const reply=once(child,'message');
    child.send('sample');
    return (await wait(reply))[0];
  }
  try{
    const [addr]=await wait(once(child,'message'));
    const before=await sample();
    const sent=Promise.all(Array.from({length:count},()=>send(addr,body,chat)));
    sent.catch(all.reject);
    await wait(all.promise);
    const held=await sample();
    assert.equal(held.active,count);assert.equal(held.bytes,(chat?12*MiB:size)*count);
    // A full UTF-16 representation of even one 4 MiB request exceeds this margin.
    assert(held.heapUsed-before.heapUsed<8*MiB,'The relay retained a large decoded request');
    for(const res of waiting){res.writeHead(200,{'content-type':chat?'application/json':'text/event-stream'});res.end(reply);}
    const results=await wait(sent);
    for(const [status,output] of results) {
      assert.equal(status,200);
      if(chat)assert(output>5*size&&output<5*size+8192,'Incomplete converted SSE payload');
      else assert.equal(output,stream);
    }
    let after=await sample();
    for(let i=0;i<20&&after.active;i++){await delay(20);after=await sample();}
    assert.equal(after.active,0);assert.equal(after.bytes,0);
    assert(after.heapUsed-before.heapUsed<8*MiB,'A completed request was retained');
    return {count,size,before,held,after};
  }finally{
    clearTimeout(timer);server.close();server.closeAllConnections();
    if(child.connected)child.send('stop');
    if(!await Promise.race([exit,delay(3000,null,{ref:false})])){child.kill();await exit;}
  }
}
