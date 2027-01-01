import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {start} from '../codex-model-guard/backend/index.mjs';
import {score,probe,library,challenges} from '../codex-model-guard/backend/engine.mjs';
import {advance,due,quota,day,judge} from '../codex-model-guard/shared/rules.mjs';
import {validate} from '../codex-api-providers/shared/providers.mjs';
const samples=JSON.parse(await readFile(new URL('./guard-samples.json',import.meta.url))).outputs;
const first=samples.slice(0,3);
const secret='local-key-not-real';
const args={name:'Primary',baseUrl:'https://example.test/v1',model:'gpt-5.5',expected:'gpt-5.5',wireApi:'responses',
  apiKey:secret,threshold:95,required:2,limit:6,autoBlock:true,stream:true,interval:60,scheduled:true};
const severe={status:'severe',family:'claude',candidate:'claude-sonnet-5',confidence:.99};
async function wait(fn){
  for(let n=0;n<200;n++){if(await fn())return;await delay(20);}
  assert.fail('Condition did not complete');
}
async function fake(t,callback){
  const server=createServer((req,res)=>{callback(req,res).catch(()=>res.destroy());});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  return 'http://127.0.0.1:'+server.address().port+'/v1';
}
async function env(t,detect){
  let time=Date.now();
  const root=await mkdtemp(path.join(tmpdir(),'guard-tests-'));
  const dir=path.join(root,'codex-model-guard');
  const methods={};
  const init=()=>start({dataDir:dir,handle:(m,f)=>{methods[m]=f;}},{detect,now:()=>time,tickMs:20});
  let close=await init();
  t.after(async()=>{await close();await rm(root,{recursive:true,force:true});});
  const status=()=>methods.status();
  const current=async()=> (await status()).tasks[0];
  const exec=async(m,p={})=>{
    const task=await current();
    return methods[m]({id:task.id,revision:task.revision,...p});
  };
  const idle=()=>wait(async()=>!(await status()).active);
  return {methods,status,current,exec,idle,dir,root,move:ms=>time+=ms,close:()=>close(),restart:async()=>{await close();close=await init();}};
}
test('Real offline SDK + bundled 90-model reference data. Weak samples never block',()=>{
  assert.equal(library.length,90);
  assert.equal(new Set(challenges().map(c=>c.expected_count)).size,3);
  const a=score(first,'claude-sonnet-5');
  assert.equal(a.status,'match');assert.equal(a.candidate,'claude-sonnet-5');
  assert.equal(score(first,'gpt-5.5').status,'severe');
  const sibling=score(first,'claude-opus-5');
  assert.equal(sibling.status,'severe');
  assert.match(sibling.reason,/claude-opus-5.*claude-sonnet-5/);
  assert.equal(score(first.map(o=>({...o,truncated:true})),'gpt-5.5').status,'uncertain');
  assert.equal(score(first.map(o=>({...o,text:'12 13'})),'gpt-5.5').status,'uncertain');
  assert.throws(()=>score(first,'unknown'));
  assert.throws(()=>score([],'gpt-5.5'));
});
function gptComparison(confidence=.99,expectedProbability=.01,threshold=95) {
  const expected=library.find(m=>m.id==='gpt-6.3-astra');
  const candidate=library.find(m=>m.id==='gpt-5.5');
  assert.equal(expected.family,candidate.family);
  return judge({results:[{model:candidate.id,family:candidate.family,probability:confidence},
    {model:expected.id,family:expected.family,probability:expectedProbability}],
    decision:'scored',used_outputs:3,sequence:{model_like:true},probability_status:'reference_calibrated',probability:confidence},
    expected,threshold,first.map(()=>({count:305,wanted:310})));
}
test('GPT-6.3 Astra vs GPT-5.5 uses the exact model with the same thresholds as across families',()=>{
  const diff=gptComparison();
  assert.equal(diff.status,'severe');
  assert.match(diff.reason,/gpt-6\.3-astra.*gpt-5\.5/);
  assert.equal(gptComparison(.95,.05).status,'severe');
  assert.equal(gptComparison(.94,.06).status,'mismatch');
  assert.equal(gptComparison(.94,.04,90).status,'severe');
  assert.equal(gptComparison(.94,.06,90).status,'mismatch');
  assert.equal(gptComparison(.99,null).status,'mismatch');
  assert.equal(gptComparison(.99,.01,100).status,'mismatch');
  assert.equal(gptComparison(.69,.01).status,'uncertain');
  for(const config of [{native:true},{expected:''},{autoBlock:false}]){
    const initial={...args,expected:'gpt-6.3-astra',...config};
    const once=advance(initial,diff,1000);
    assert(!advance(once,diff,2000).blocked);
  }
});
test('Two high-confidence same-series GPT mismatches stop a protected route, and manual recovery reopens it',async t=>{
  let calls=0;
  const baseUrl=await fake(t,async(req,res)=>{calls++;res.end('{"ok":true}');});
  const e=await env(t,async()=>gptComparison());
  const model='gpt-6.3-astra';
  await e.methods.save({...args,model,baseUrl,expected:''});
  const {providers:[p]}=await e.exec('profile',{consent:true});
  const send=async()=>{const r=await fetch(p.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+p.apiKey},
    body:JSON.stringify({model,input:'test'})});await r.text();return r.status;};
  await e.exec('run');await e.idle();
  const once=await e.current();
  assert.equal(once.expected,model);assert.equal(once.strikes,1);assert.equal(once.latest.status,'severe');
  assert.equal(await send(),200);
  e.move(300000);await wait(async()=> (await e.current()).blocked);
  assert.equal(await send(),403);assert.equal(calls,1);
  await e.exec('block',{blocked:false});assert.equal(await send(),200);
});
test('Strict thresholds, evidence freshness, different-family reset and no blocking on errors',()=>{
  const now=Date.now();
  const a=advance({...args,strikes:0},severe,now);
  assert.equal(a.nextAt,now+300000);
  assert(!a.blocked);
  for(const r of ['error','cancelled','uncertain','match','related','mismatch']){
    const next=advance(a,{status:r},now+1);assert.equal(next.strikes,0);assert(!next.blocked);
  }
  assert(!advance(a,{...severe,family:'gemini'},now+1).blocked);
  assert(!advance(a,severe,now+3*day).blocked);
  assert(!advance({...a,autoBlock:false},severe,now+1).blocked);
  assert(advance(a,severe,now+1).blocked);
  const hypothetical={results:[{model:'y',family:'two',probability:.94},{model:'x',family:'one',probability:.06}],
    used_outputs:3,probability_status:'reference_calibrated',decision:'scored',probability:.94,sequence:{model_like:true}};
  assert.equal(judge(hypothetical,{id:'x',family:'one'},95,first.map(()=>({count:310,wanted:310}))).status,'mismatch');
});
test('Confidence rules compare unrounded numbers independently from low top confidence, support 1–5 rounds',()=>{
  const setup={...args,expected:'gpt-6.3-astra',required:1,rule:'expected',floor:50};
  const sample=gptComparison(.602,.393);
  assert.equal(sample.scored,true);
  assert.equal(sample.status,'uncertain');
  const assess=(over={},r=sample)=>advance({...setup,...over},r,10000);
  assert(assess().blocked);
  assert(!assess({rule:'top'}).blocked);
  assert(assess({rule:'top',floor:75}).blocked);
  assert(!assess({rule:'top',floor:60.2}).blocked);
  assert(!assess({floor:39.3}).blocked);
  assert(assess({floor:39.4}).blocked);
  assert(!assess({expected:''}).blocked);
  assert(!assess({rule:'top',floor:75},gptComparison(.99,.01)).blocked);
  assert(assess({},gptComparison(.99,.01)).blocked);
  assert(!assess({autoBlock:false}).blocked);
  assert(!assess({native:true}).blocked);
  assert(advance({...setup,native:true,agent:'codex'},sample,10000,true).blocked);
  assert(!advance({...setup,native:true,agent:'other'},sample,10000,true).blocked);
  for(const over of [{status:'error'},{status:'cancelled'},{scored:false},{expectedProbability:null},{expectedProbability:NaN}])
    assert(!assess({}, {...sample,...over}).blocked);
  const firstRound=assess({required:2});
  assert.equal(firstRound.strikes,1);assert(!firstRound.blocked);
  assert(advance(firstRound,{...sample,family:'changed'},11000).blocked);
  assert(!advance(advance(firstRound,{status:'error'},10500),sample,11000).blocked);
  assert(!assess({},score(first.map(o=>({...o,truncated:true})),'gpt-6.3-astra')).blocked);
});
test('A single low score blocks on the gateway and keeps a private, bounded history detail',async t=>{
  let count=0;
  const baseUrl=await fake(t,async(req,res)=>{count++;res.end('{"ok":true}');});
  const e=await env(t,async()=>({...gptComparison(.602,.393),detail:score(first,'gpt-6.3-astra').detail}));
  const p={...args,model:'gpt-6.3-astra',expected:'',rule:'expected',required:1,floor:50,baseUrl,scheduled:false};
  for(const floor of [-1,0,101,30.25,null,'80'])await assert.rejects(e.methods.save({...p,floor}));
  await assert.rejects(e.methods.save({...p,rule:'unknown'}));
  await e.methods.save(p);
  const {providers:[route]}=await e.exec('profile',{consent:true});
  const send=async()=>{const r=await fetch(route.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+route.apiKey},
    body:JSON.stringify({model:p.model,input:'test'})});await r.text();return r.status;};
  await e.exec('run');await e.idle();
  const report=await e.status();
  assert.equal(report.tasks[0].latest.policy.limit,50);
  assert(report.tasks[0].latest.auto);
  assert.equal(await send(),403);assert.equal(count,0);
  assert(report.events[0].hasDetail);assert.equal(report.events[0].detail,undefined);
  const details=await e.methods.historyDetail(report.events[0]);
  assert.equal(details.detail.groups.length,3);assert.equal(details.detail.rows.length,90);
  assert(!JSON.stringify(details).includes(secret));
  await e.exec('block',{blocked:false});
  assert.equal(await send(),200);
  e.move(8*day);assert.equal((await e.methods.historyDetail(report.events[0])).detail,undefined);
});
test('Scheduler executes with no page, enforces a rolling budget, persists block and recovery across restart',async t=>{
  let runs=0;
  const e=await env(t,async()=>{runs++;return severe;});
  await e.methods.save({...args,limit:2});
  e.move(3600000);await wait(async()=> (await e.current()).strikes===1);
  assert.equal(runs,1);assert.equal((await e.current()).latest.trigger,'scheduled');
  e.move(300000);await wait(async()=> (await e.current()).blocked);
  assert.equal(runs,2);const before=await e.status();
  await e.restart();assert((await e.current()).blocked);assert.equal((await e.status()).port,before.port);
  await e.exec('block',{blocked:false});assert(!(await e.current()).blocked);
  await assert.rejects(e.exec('run'),/上限/);
  e.move(day);await wait(()=>runs===3);
  await e.idle();await e.exec('schedule',{scheduled:false});e.move(day);await delay(75);assert.equal(runs,3);
  assert.equal(quota({...args,attempts:[]},Date.now()).remaining,6);
  assert(!due({...args,nextAt:0,attempts:[]},Date.now()));
});
test('Protected gateway actually forwards, denies after two strong results and resumes only after manual restore',async t=>{
  let calls=0;
  const baseUrl=await fake(t,async(req,res)=>{
    calls++;assert.equal(req.headers.authorization,'Bearer '+secret);
    assert.equal(req.headers.cookie,undefined);
    res.writeHead(200,{'content-type':'application/json'});
    res.write('{"answer":"'+secret.slice(0,3));res.end(secret.slice(3)+'"}');
  });
  const e=await env(t,async()=>severe);
  await e.methods.save({...args,baseUrl});
  const api=await e.exec('profile',{consent:true});
  const provider=validate(api.providers[0],undefined,true);
  assert(!JSON.stringify([api,await e.status()]).includes(secret));
  const headers={authorization:'Bearer '+provider.apiKey,cookie:'secret=do-not-forward'};
  const post=(model=args.model,auth=headers)=>fetch(provider.baseUrl+'/responses',{method:'POST',headers:auth,body:JSON.stringify({model,input:'ok'})});
  assert.equal((await post('other')).status,403);assert.equal((await post(args.model,{})).status,401);
  assert.equal((await post(args.model,{...headers,origin:'https://example.test'})).status,403);
  assert.equal((await (await post()).json()).answer,'[redacted]');
  for(let i=0;i<2;i++){await e.exec('run');await e.idle();}
  assert.equal((await post()).status,403);assert.equal(calls,1);
  const models=await fetch(provider.baseUrl+'/models',{headers});assert.deepEqual((await models.json()).data,[]);
  await e.exec('block',{blocked:false});assert.equal((await post()).status,200);
  await e.exec('rotate');assert.equal((await post()).status,401);
  await e.close();await assert.rejects(post());
});
test('No overlapping jobs, active cancellation, cleanup on deactivation, and optimistic concurrency',async t=>{
  let cancels=0;
  const e=await env(t,async(_,signal)=>new Promise((resolve,reject)=>{
    const end=()=>{cancels++;reject(new Error(secret));};
    if(signal.aborted)end();else signal.addEventListener('abort',end,{once:true});
  }));
  await e.methods.save(args);
  const prev=await e.current();await e.exec('run');
  await assert.rejects(e.exec('run'));await assert.rejects(e.exec('remove'));
  await e.exec('cancel');await e.idle();
  assert.equal((await e.current()).latest.status,'cancelled');
  await assert.rejects(e.methods.save({...args,id:prev.id,revision:prev.revision}),/更新/);
  await assert.rejects(e.exec('save',{...args,baseUrl:'https://new.example',apiKey:''}),/地址/);
  await e.exec('run');await e.close();assert.equal(cancels,2);
});
test('Linked provider keys stay in the provider plugin, changed addresses fail closed',async t=>{
  let calls=0;
  const e=await env(t,async p=>{calls++;assert(p.apiKey===secret);return severe;});
  const folder=path.join(e.root,'codex-api-providers');
  await mkdir(folder);
  const origin={...args,id:'up',enabled:true,models:[{id:args.model,enabled:true}]};
  const write=p=>writeFile(path.join(folder,'providers.json'),JSON.stringify({providers:[p]}));
  await write(origin);
  assert(!JSON.stringify(await e.methods.sources()).includes(secret));
  await e.methods.save({...args,apiKey:'',link:'up'});
  await e.exec('run');await e.idle();
  assert.equal(calls,1);assert(!(await readFile(path.join(e.dir,'guard.json'),'utf8')).includes(secret));
  await write({...origin,baseUrl:'https://changed.example/v1'});await e.exec('run');await e.idle();
  assert.equal(calls,1);assert.equal((await e.current()).latest.status,'error');
  assert.equal((await e.current()).strikes,0);
});
test('HTTP failures and redirects do not leak text, discriminate models or count as strikes',async t=>{
  let code=401;
  const baseUrl=await fake(t,async(req,res)=>{res.writeHead(code,{Location:'/redirect'});res.end(secret);});
  for(const status of [401,403,404,429,302]){
    code=status;
    await assert.rejects(probe({...args,baseUrl},new AbortController().signal,()=>{}),e=>!e.message.includes(secret)&&
       (status===302?e.message.includes('重定向'):e.message.includes(String(status))));
  }
});
