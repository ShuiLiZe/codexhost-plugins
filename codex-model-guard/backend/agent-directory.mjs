import path from 'node:path';
import {read,parse} from './files.mjs';
import {check,Notice,modelId} from '../shared/providers.mjs';

// The Host registers adapters for programs that may not be installed. A
// registered ID alone is never enough to put an Agent in the model picker.
const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(id);
const noList='无法读取本机 Agent 列表。请检查 CodexHost CLI 和本地外部客户端监听。';
const stale='此 Agent 已停用或不可用，请刷新列表。';
const unavailable='此 Agent 没有可选模型，请在 CodexHost 中确认安装与登录，再刷新列表。';
// CodexHost 0.71 default order, after the user's Main / More preferences.
const preferred=['codex','pi','claude-code','deepseek-harness','opencode','grok','omp','antigravity',
  'kiro-cli','codebuddy','workbuddy','workbuddy-cn','cursor-cli','hermes','qoder','qoder-cn','kimi-code','zcode'];

function ordered(items,settings) {
  const rank=new Map(),more=new Set();
  const saved=Array.isArray(settings)?settings.filter(e=>valid(e?.agent)):[];
  if(!saved.some(e=>e.agent==='codex'))rank.set('codex',0);
  for(const {agent,section} of saved){
    if(!rank.has(agent))rank.set(agent,rank.size);
    if(section==='more')more.add(agent);
  }
  for(const id of preferred)if(!rank.has(id))rank.set(id,rank.size);
  return items.sort((a,b)=>Number(more.has(a.id))-Number(more.has(b.id))||
    (rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}

function modelsOf(catalog) {
  const models=new Map();
  for(const m of catalog.models) {
    let id;
    try {id=modelId(m?.ref?.id);}catch{continue;}
    if(id.startsWith('-')||m.hidden)continue;
    models.set(id,{id,label:typeof m.label==='string'&&m.label.trim()?m.label.trim().slice(0,180):id,default:catalog.defaultModel?.id===id});
  }
  return [...models.values()];
}

export function directory({dir,cli,codex,name,stop,now=Date.now,budget=18000}) {
  let pending;
  const cache=new Map();
  async function settings(file){
    // Read only the two non-secret preference files of this installation.
    if(path.basename(path.dirname(dir))!=='host-extension-data')return null;
    const raw=await read(path.resolve(dir,'../..',file));
    return raw===null?null:parse(raw,'Agent 设置');
  }
  async function disabled(){
    const state=await settings('harness-enablement.json');
    if(state===null)return new Set();
    check(state.version===1&&Array.isArray(state.disabledIds)&&state.disabledIds.every(valid),noList);
    // A disabled adapter can still be loaded until existing sessions end.
    return new Set(state.disabledIds);
  }
  async function ids(signal) {
    const blocked=await disabled();
    const data=await cli(['harness','list'],signal,6000);
    check(Array.isArray(data?.harnesses),noList);
    return [...new Set(data.harnesses.filter(id=>valid(id)&&!blocked.has(id)))];
  }
  async function inspect(id,signal,refresh=false,discovery=false){
    const query=(force,timeout)=>cli(['harness','inspect',id,'--refresh',String(force)],signal,timeout);
    let result;
    try {result=await query(refresh,discovery?6500:24000);}
    catch (e) {
      // A cold adapter can finish in the Host just after the short CLI call
      // ends. Re-read the Host cache once, inside the same overall deadline.
      if(!discovery||signal.aborted)throw e;
      result=await query(false,7500);
    }
    check(result?.harnessId===id&&typeof result.inspection?.status==='string',stale);
    const {status,catalog}=result.inspection;
    if(status!=='ready')return [];
    check(Array.isArray(catalog?.models),unavailable);
    return modelsOf(catalog);
  }
  async function selected(id,signal){
    check(valid(id)&&(await ids(signal)).includes(id),stale);
    const models=await inspect(id,signal);
    if(!models.length)cache.delete(id);
    check(models.length,unavailable);
    check(!(await disabled()).has(id),stale);
    return models;
  }
  async function discover(refresh){
    let list;
    try {list=await ids(stop);}
    catch {
      // Older Hosts may lack the external CLI. Only offer native Codex
      // after its own read-only model catalogue actually succeeds.
      let nativeReady=false;
      if(!stop.aborted)try {nativeReady=!(await disabled()).has('codex')&&!!(await codex.list()).models.length;}catch{}
      return {items:nativeReady?[{id:'codex',name:'Codex'}]:[],warning:noList};
    }
    const allowed=new Set(list);
    for(const id of cache.keys())if(!allowed.has(id))cache.delete(id);
    const signal=AbortSignal.any([stop,AbortSignal.timeout(budget)]);
    const active=[];
    let index=0,partial=false;
    // Bounded, shared reads. Never create a session or run a challenge here.
    // Only readiness is cached, never accounts, keys or model catalogues.
    async function worker(){
      while(index<list.length&&!signal.aborted) {
        const id=list[index++],hit=cache.get(id);
        if(!refresh&&hit&&now()<hit.until){if(hit.ready)active.push(id);continue;}
        try {
          const ready=(await inspect(id,signal,refresh,true)).length>0;
          if(signal.aborted)break;
          cache.set(id,{ready,until:now()+30000});
          if(ready)active.push(id);
        } catch {cache.delete(id);partial=true;}
      }
    }
    await Promise.all(Array.from({length:Math.min(4,list.length)},worker));
    stop.throwIfAborted();
    const blocked=await disabled();
    for(const id of blocked)cache.delete(id);
    const order=await settings('harness-display-settings-v1.json').catch(()=>null);
    const items=[];
    for(let i=0;i<active.length;i+=6) {
      const chunk=active.slice(i,i+6).filter(id=>!blocked.has(id));
      items.push(...await Promise.all(chunk.map(async id=>({id,name:await name(id)}))));
    }
    return {items:ordered(items,order),warning:partial||signal.aborted?'部分 Agent 状态未能确认，已暂时隐藏。可刷新重试。':''};
  }
  function groups(refresh=false){
    pending??=discover(refresh).finally(()=>{pending=undefined;});
    return pending;
  }
  async function checkEnabled(id){check(valid(id)&&!(await disabled()).has(id),stale);}
  return {groups,selected,checkEnabled};
}

// The Host terminates the entire extension worker on a 10 s invoke timeout.
// Keep the read in this worker and let the page continue it in short calls.
// Each ticket is private to this method and Agent, single-use, and expires.
export function catalogReads(createId,waitMs=4000) {
  const pending=new Map(),stop=new AbortController();
  const busy=Symbol('busy');
  const expire=token=>{
    const entry=pending.get(token);
    if(entry)clearTimeout(entry.timer);
    pending.delete(token);
  };
  async function read(key,token,run) {
    const entry=typeof token==='string'?pending.get(token):null;
    check(token===undefined||entry?.key===key,'目录读取已过期，请刷新重试。');
    if(entry)expire(token);
    const task=entry?.task??Promise.resolve().then(run);
    let timer,finish;
    const wait=new Promise(resolve=>{
      finish=()=>resolve(busy);
      timer=setTimeout(finish,waitMs);
      stop.signal.addEventListener('abort',finish,{once:true});
    });
    try {
      const value=await Promise.race([task,wait]);
      check(!stop.signal.aborted,'插件已停止。');
      if(value!==busy)return value;
      check(pending.size<32,'目录读取较多，请稍后刷新。');
      const readToken=createId();
      const expiry=setTimeout(()=>expire(readToken),60000);
      expiry.unref();
      pending.set(readToken,{task,key,timer:expiry});
      return {readToken};
    } finally {
      clearTimeout(timer);
      stop.signal.removeEventListener('abort',finish);
    }
  }
  return {read,close(){
    stop.abort();
    for(const token of pending.keys())expire(token);
  }};
}

// Writes cannot be retried by the page. Recheck only the selected catalogues
// before any mutation, leaving time for the Host to commit under its deadline.
export async function checkCatalogs(client,agents,timeout=6500) {
  const ids=[...new Set(agents)],catalogs=new Map(),controller=new AbortController();
  let index=0,timer;
  async function worker() {
    while(index<ids.length&&!controller.signal.aborted) {
      const agent=ids[index++];
      catalogs.set(agent,await client.list(agent,controller.signal));
    }
  }
  try {
    await Promise.race([
      Promise.all(Array.from({length:Math.min(ids.length,3)},worker)),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Notice('核对 Agent 目录超时，未提交更改，请刷新后重试。')),timeout);})
    ]);
    return catalogs;
  } finally {clearTimeout(timer);controller.abort();}
}
