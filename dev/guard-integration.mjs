// Integration test for the dedicated work/lab05 Host. All credentials are synthetic.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const data='work/lab05/host';
const login=new URL(JSON.parse(fs.readFileSync(data+'/web-service-ready.json','utf8')).loginUrl);
assert.equal(login.hostname,'127.0.0.1');assert.equal(login.protocol,'http:');assert.notEqual(login.port,'4400');
assert(fs.readFileSync('work/lab05/codex-home/config.toml','utf8').includes('model_provider = "lab"'));
const response=await fetch(login,{redirect:'manual'});
const cookie=response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
async function rpc(method,params={}) {
 const r=await fetch(login.origin+'/api/ch/v1/rpc',{method:'POST',headers:{cookie,origin:login.origin,'content-type':'application/json'},body:JSON.stringify({method:'codexhost/extensions/'+method,params})});
 const out=await r.json();
 if(!r.ok||out.error)throw Error('RPC '+method+' HTTP '+r.status+' '+(out?.error?.code||'failed'));
 return out.result??out;
}
const id='codex-model-guard';
const state=async()=>(await rpc('list')).extensions.find(ext=>ext.id===id);
const invoke=async(method,params={})=>(await rpc('backend/invoke',{id,method,params})).result;

import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
assert.equal(data,'work/lab05/host');
const providerId='codex-api-providers';
const installed=async()=>(await rpc('list')).extensions.find(e=>e.id===providerId);
if(!(await installed()))await rpc('install',{source:{type:'zip',base64:fs.readFileSync('outputs/codex-api-providers-0.0.1.zip').toString('base64')}});
if(!(await installed()).enabled)await rpc('enable',{id:providerId,expectedRevision:(await rpc('list')).configuration.revision});
assert.equal((await installed()).manifest.version,'0.0.1');
const act=async(method,params={})=>(await rpc('backend/invoke',{id:providerId,method,params})).result;
const update=async(method,params)=>act(method,{...params,revision:(await act('listProviders')).revision});
assert.equal((await act('listProviders')).providers.length,0,'Use an empty test provider database');
const pid=(await act('ping')).pid;assert.notEqual(pid,(await invoke('ping')).pid);
const account=randomUUID(),key=randomUUID();
const home=fs.mkdtempSync(path.resolve('work/lab05/provider-home')+'-');
const currentFile=f=>fs.readFileSync(path.join(home,f),'utf8');
const original={'auth.json':JSON.stringify({chatgpt:account}),'config.toml':'model_provider = "openai"\nmodel = "official" # keep\nforced_login_method = "chatgpt"\n[profiles.keep]\ncustom = "keep"\n',
'models.json':JSON.stringify({etag:'unchanged',models:[{slug:'official',display_name:'Official'},{slug:'keep',display_name:'Keep'}]})};
for(const [f,v] of Object.entries(original))fs.writeFileSync(path.join(home,f),v);
const settings=await act('saveSettings',{codexHome:home});assert.equal(settings.effectiveHome,home);
const model='lab-gpt-6.3-astra';
const samples=JSON.parse(fs.readFileSync('codex-model-guard/backend/vendor/examples.json')).models['gpt-5.5'].samples;
let asked=0,seen=0;
const fake=createServer(async(req,res)=>{
 let body='';for await(const c of req)body+=c;
 if(req.headers.authorization!=='Bearer '+key){res.writeHead(401);res.end();return;}
 seen++;
 res.setHeader('Content-Type','application/json');
 if(req.url==='/v1/models')res.end(JSON.stringify({data:[{id:model,context_window:128000},{id:'other-model'}]}));
 else if(req.url==='/v1/responses'){
  const input=JSON.parse(body);assert.equal(input.model,model);
  let output_text='OK';
  if(input.max_output_tokens>50) {
    const n=Number(JSON.stringify(input.input).match(/\b(29[2-9]|3[0-2]\d|33[0-2])\b/)?.[1]||310);
    const numbers=samples[asked++%3].text.split(' ');
    output_text=numbers.concat(numbers).slice(0,n).join(' ');
  }
  res.end(JSON.stringify({output_text,status:'completed',usage:{total_tokens:700}}));
 }else{res.writeHead(404);res.end();}
});
await new Promise(r=>fake.listen(0,'127.0.0.1',r));
const baseUrl='http://127.0.0.1:'+fake.address().port+'/v1';
const provider={id:'local-'+randomUUID().slice(0,7),name:'test guard provider',baseUrl,apiKey:key,defaultModel:model,models:[{id:model,enabled:true,displayName:'Astra',prefix:'Lab ',sort:23,contextWindow:128000}]};
try{
 const saved=await update('saveProvider',{provider});
 assert(!JSON.stringify(saved).includes(key));
 const {models}=await act('fetchModels',{id:provider.id});assert.equal(models.length,2);
 const test=await act('testConnection',{id:provider.id,sendRequest:true});assert(test.ok);
 const miss=await act('testConnection',{id:provider.id,model:'not-listed',sendRequest:true});assert(!miss.ok);
 const duplicate=await update('duplicateProvider',{id:provider.id});
 const copy=duplicate.providers.find(p=>p.id===duplicate.id);assert(!copy.enabled);
 await update('deleteProvider',{id:duplicate.id});
 await update('saveProvider',{edit:true,provider:{...provider,apiKey:'',name:'Lab edit'}});
 const payload=await act('exportProviders');
 assert(!JSON.stringify(payload).includes(key));
 assert((await act('inspectImport',{payload})).conflicts.includes(provider.id));
 for(const choice of ['skip','overwrite']){
  const choices=Object.fromEntries(payload.providers.map(p=>[p.id,choice]));
  const imported=await update('importProviders',{payload,choices});assert(imported[choice==='skip'?'skipped':'overwritten']>0);
 }
 const preview=await update('getConfigPreview',{target:provider.id});
 assert(preview.changed);assert(!JSON.stringify(preview).includes(key));assert.equal(currentFile('config.toml'),original['config.toml']);
 await act('applyConfig',{token:preview.token});
 const text=currentFile('config.toml');assert(text.includes(provider.id)&&text.includes('model_catalog_json')&&text.includes('forced_login_method = "chatgpt"')&&text.includes('[profiles.keep]')&&!text.includes(key));
 assert.deepEqual(JSON.parse(currentFile('models.json')).models.slice(0,2),JSON.parse(original['models.json']).models);
 assert.equal(currentFile('auth.json'),original['auth.json']);
 await act('restoreBackup',{time:(await act('getConfig')).backup.time});
 assert(Object.entries(original).every(([f,v])=>currentFile(f)===v));
 console.log('provider CRUD/duplicate/test/list/secret-free export/conflict decisions/preview/apply/restore/official sentinels passed');
 const source=(await invoke('sources')).find(x=>x.id===provider.id);assert(source&&!JSON.stringify(source).includes(key));
 const created=await invoke('save',{name:'Isolated API',baseUrl,wireApi:'responses',link:source.id,model,stream:false,scheduled:false,autoBlock:true,rule:'expected',expected:'',floor:75,required:1,threshold:95,limit:5,interval:60});
 const current=async()=>(await invoke('status')).tasks.find(t=>t.id===created.id);
 let t=await current();assert.equal(t.expected,'gpt-6.3-astra');
 const prof=await invoke('profile',{id:t.id,revision:t.revision,consent:true});assert(!JSON.stringify(prof).includes(key));
 const proxied=()=>fetch(t.route+'/responses',{method:'POST',body:JSON.stringify({model,input:'hello'}),headers:{Authorization:'Bearer '+prof.providers[0].apiKey}});
 assert.equal((await proxied()).status,200);
 await invoke('run',{id:t.id,revision:t.revision});
 for(let i=0;i<70&&(await invoke('status')).active;i++)await new Promise(r=>setTimeout(r,150));
 t=await current();assert(t.blocked&&t.latest.auto);const earlier=seen;assert.equal((await proxied()).status,403);assert.equal(earlier,seen);
 assert(!fs.readFileSync(data+'/host-extension-data/'+id+'/guard.json','utf8').includes(key));
 await invoke('block',{id:t.id,revision:t.revision,blocked:false});t=await current();assert.equal((await proxied()).status,200);
 await invoke('remove',{id:t.id,revision:t.revision});
 await update('deleteProvider',{id:provider.id});
 console.log('guard linked source, no key copy, protected inference 200 -> 403 -> 200',asked, 'probes');
}finally{
 fake.closeAllConnections();fake.close();
 await rpc('disable',{id:providerId,expectedRevision:(await rpc('list')).configuration.revision});
 await new Promise(r=>setTimeout(r,1000));
 let alive=true;try{process.kill(pid,0);}catch{alive=false;}
 assert(!alive);console.log('isolated provider worker stopped',pid);
}

