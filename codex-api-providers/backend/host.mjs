import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {stat} from 'node:fs/promises';
import path from 'node:path';
import {check,Notice,record} from '../shared/providers.mjs';
import {read,parse,hash,json} from './files.mjs';

const execute=promisify(execFile);
const missing='无法读取本机 Agent。请检查 CodexHost CLI 和本机外部客户端监听，再刷新。';
const valid=id=>typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(id) && !['constructor','prototype'].includes(id);
const prefsName='harness-preferences-v1.json';
export function hostData(dir) {
  if(path.basename(path.dirname(dir))==='host-extension-data' && path.basename(dir)==='codex-api-providers')return path.resolve(dir,'../..');
}

async function binary(data) {
  const exe=process.platform==='win32'?'codexhost.exe':'codexhost';
  const pkg='cli-'+process.platform+'-'+process.arch;
  const candidates=[process.env.CODEXHOST_CLI_PATH];
  for(const folder of [path.resolve(data,'../npm-global'),...(process.env.PATH||'').split(path.delimiter)]) {
    if(path.isAbsolute(folder))candidates.push(path.join(folder,exe),path.join(folder,'node_modules','@codexhost',pkg,'bin',exe));
  }
  for(const file of candidates)if(file&&path.isAbsolute(file)&&(await stat(file).catch(()=>null))?.isFile())return file;
  throw new Notice(missing);
}

function hostCli(data) {
  let cli;
  const env={...process.env,CODEXHOST_DATA_DIR:data,CODEXHOST_CLI_NODE_PATH:process.execPath};
  for(const key of ['CODEXHOST_RUNTIME_ENDPOINT','CODEXHOST_RUNTIME_TOKEN','CODEXHOST_CLIENT_TOKEN','CODEXHOST_CLIENT_TOKEN_FILE',
    'CODEXHOST_THREAD_ID','CODEX_THREAD_ID','CODEX_SESSION_ID'])delete env[key];
  return async(args,signal,timeout)=>{
    try {
      cli??=await binary(data);
      const {stdout}=await execute(cli,['harness',...args,'--format','json'],{env,windowsHide:true,timeout,signal,maxBuffer:5*1024*1024});
      return JSON.parse(stdout);
    } catch {throw new Notice(args[0]==='list'?missing:'读取 Agent 超时或不可用，请刷新重试。');}
  };
}

export const refKey=ref=>ref?.id ? ref.id+(ref.serviceTier?'\x1f'+ref.serviceTier:'') : '';
const printable=key=>key?.replace('\x1f',' · ')||'跟随 Agent';
const nameOf={newThread:'新会话',delegation:'委派'};
export function agentPreferences(snapshot,agent) {
  return Object.fromEntries(Object.keys(nameOf).map(kind=>[kind,refKey(snapshot?.values[kind]?.byHarness?.[agent]?.model)]));
}
export async function preferences(data) {
  if(!data)return null;
  const file=path.join(data,prefsName),before=await read(file);
  const doc=before===null?{version:1,revision:0,scopes:{}}:parse(before,'Host 偏好');
  check(doc?.version===1 && Number.isSafeInteger(doc.revision) && doc.revision>=0 && doc.revision<Number.MAX_SAFE_INTEGER,
    'Host 偏好版本不兼容，已停止修改。');
  const scopes=record(doc.scopes),values=record(scopes.external??{favorites:{}});
  for(const kind of Object.keys(nameOf))if(values[kind]!==undefined)record(record(values[kind]).byHarness);
  return {file,before,doc,values,revision:hash(before)??'empty'};
}
// Only the two model fields for one Agent may be changed. In particular,
// permissionModeId, lastHarness, other Agents and unowned scopes survive.
export function updateDefaults(snapshot,agent,choices,lookup,restore={}) {
  check(snapshot&&valid(agent),'无法定位宿主偏好。');
  const {file,before,doc,values}=snapshot;
  const diff=[];
  for(const [kind,title] of Object.entries(nameOf)) {
    const key=choices[kind];
    if(key===undefined)continue;
    const old=values[kind]?.byHarness[agent];
    if(old)record(old);
    const restoring=Object.hasOwn(restore,kind);
    const original=restore[kind];
    if(key===refKey(old?.model)&&(!restoring||old?.thinkingOptionId===original?.thinkingOptionId))continue;
    const row={...old};
    if(restoring) {
      for(const field of ['model','thinkingOptionId']) {
        if(original&&Object.hasOwn(original,field))row[field]=original[field];
        else delete row[field];
      }
    } else {
      const model=key?lookup(key):null;
      check(key==='' || (model&&refKey(model.ref)===key),'模型已不可用，请刷新 Agent 后重选。');
      if(model)row.model=model.ref;
      else delete row.model;
      if(row.thinkingOptionId&&!model?.thinking?.includes(row.thinkingOptionId))delete row.thinkingOptionId;
    }
    const section=values[kind]??={byHarness:{}};
    if(Object.keys(row).length)section.byHarness[agent]=row;
    else delete section.byHarness[agent];
    if(!Object.keys(section.byHarness).length && Object.keys(section).length===1)delete values[kind];
    const effort=row.thinkingOptionId===old?.thinkingOptionId?'':row.thinkingOptionId?'（恢复原推理强度）':'（重置推理强度）';
    diff.push(title+'  '+printable(refKey(old?.model))+' → '+printable(key)+effort);
  }
  if(diff.length) {doc.scopes.external=values;doc.revision++;}
  return {edit:{file,before,after:diff.length?json(doc):before},diff};
}
// Restoring settings is also a new publication. Never move the Host revision backwards.
export function restorePreferences(data) {
  return ({file,before,after})=>{
    if(!data||file!==path.join(data,prefsName))return after;
    const previous=after===null?{version:1,scopes:{}}:parse(after,'偏好备份');
    previous.revision=parse(before,'Host 偏好').revision+1;
    return json(previous);
  };
}

function catalogOf(inspection) {
  const {catalog,capabilities}=inspection;
  const models=new Map();
  const validRef=r=>typeof r?.id==='string'&&r.id.trim()&&r.id.length<=512&&!/\p{Cc}/u.test(r.id)&&
    (r.serviceTier===undefined||['priority','ultrafast'].includes(r.serviceTier));
  if(inspection.status==='ready' && Array.isArray(catalog?.models))for(const m of catalog.models) {
    if(!m||m.hidden||!validRef(m.ref))continue;
    for(const r of validRef(m.fastModel)?[m.ref,m.fastModel]:[m.ref]) {
      const ref={id:r.id,...(r.serviceTier?{serviceTier:r.serviceTier}:{})};
      const key=refKey(ref);
      if(models.has(key))continue;
      const title=typeof m.label==='string'&&m.label.trim()?m.label.slice(0,256):ref.id;
      // The Host picker groups a fast reference with its original catalog row.
      models.set(key,{ref,key,baseId:m.ref.id,title,
        label:title.trim()+(r.serviceTier==='ultrafast'?' · 超快':r===m.fastModel||r.serviceTier?' · 快速':''),
        thinking:m.supportedThinkingOptionIds??catalog.thinkingOptions?.map(t=>t.id)??[]});
    }
  }
  // Some CLIs report a missing first-run login as an inspection error.
  // A supported native relay can supply that authentication.
  const status=inspection.status==='error'&&inspection.error?.code==='authenticationRequired'?'unavailable':inspection.status;
  return {status,selectable:!!models.size&&capabilities?.configuration?.selectModel===true,
    defaultKey:refKey(catalog?.defaultModel),models:[...models.values()]};
}

export function hostDirectory(ctx,stop,cli=hostCli(hostData(ctx.dataDir)),filterAvailable) {
  const data=hostData(ctx.dataDir);
  const names=new Map();
  async function disabled(){
    check(data,missing);
    const raw=await read(path.join(data,'harness-enablement.json'));
    if(raw===null)return new Set();
    const value=parse(raw,'Agent 开关');
    check(value?.version===1 && Array.isArray(value.disabledIds) && value.disabledIds.every(valid),missing);
    return new Set(value.disabledIds);
  }
  async function registered(signal) {
    const blocked=await disabled();
    const {harnesses}=await cli(['list'],signal,4500);
    check(Array.isArray(harnesses),missing);
    return [...new Set(harnesses.filter(id=>valid(id)&&!blocked.has(id)))];
  }
  async function name(id){
    if(names.has(id))return names.get(id);
    let title;
    try {title=(await ctx.harnesses?.describe(id))?.name;} catch {}
    const label=id==='codex'?'Codex':typeof title==='string'&&title.trim()?title.trim().slice(0,80):id;
    names.set(id,label);
    return label;
  }
  async function inspect(id,refresh,signal,timeout) {
    const reply=await cli(['inspect',id,'--refresh',String(refresh)],signal,timeout);
    check(reply?.harnessId===id && ['ready','unavailable','notInstalled','error'].includes(reply.inspection?.status),'未能确认 Agent 状态。');
    const item=catalogOf(reply.inspection);
    if(filterAvailable&&item.models.length) {
      item.models=await filterAvailable(id,item.models);
      item.selectable=item.selectable&&item.models.length>0;
      if(!item.models.some(m=>m.key===item.defaultKey))item.defaultKey='';
    }
    return item;
  }
  async function selected(id,refresh=false,signal=stop) {
    check(valid(id)&&(await registered(signal)).includes(id),'此 Agent 已停用或未注册，请刷新。');
    const item=await inspect(id,refresh,signal,24000);
    check(!(await disabled()).has(id),'此 Agent 已停用。');
    return {...item,id,name:await name(id)};
  }
  let listing;
  async function scan(refresh) {
    const ids=await registered(stop);
    const signal=AbortSignal.any([stop,AbortSignal.timeout(18000)]);
    const items=new Array(ids.length);
    let next=0;
    async function worker() {
      while(next<ids.length) {
        const i=next++,id=ids[i];
        let status='unknown',selectable=false,keys=[],baseIds=[];
        if(!signal.aborted)try {
          const item=await inspect(id,refresh,signal,8500);
          status=item.status;selectable=item.selectable;keys=item.models.map(m=>m.key);
          baseIds=item.models.map(m=>m.baseId);
        }catch {}
        items[i]={id,name:await name(id),status,keys,baseIds,selectable};
      }
    }
    await Promise.all(Array.from({length:Math.min(4,ids.length)},worker));
    stop.throwIfAborted();
    const blocked=await disabled();
    const raw=await read(path.join(data,'harness-display-settings-v1.json'));
    let saved;
    try {saved=JSON.parse(raw);}catch {}
    const order=Array.isArray(saved)?saved.filter(v=>valid(v?.agent)):[];
    if(!order.some(v=>v.agent==='codex'))order.unshift({agent:'codex'});
    const rank=id=>{const index=order.findIndex(row=>row.agent===id);return index<0?order.length:index+(order[index].section==='more'?order.length+1:0);};
    return items.filter(item=>!blocked.has(item.id)).sort((a,b)=>Number(b.status==='ready')-Number(a.status==='ready')||rank(a.id)-rank(b.id));
  }
  function pickerName({id,name}) {
    // Web only exposes a display name. Never use a known ambiguous one.
    for(const [other,label] of names)if(other!==id&&label===name)return '';
    return name;
  }
  return {data,selected,disabled,pickerName,list(refresh){
    listing??=scan(refresh).finally(()=>{listing=null;});
    return listing;
  }};
}

// Host 0.71 stops a worker after a 10 s invoke. Break long read-only CLI
// calls into bounded waits. Mutations are never replayed by this mechanism.
export function shortReads(wait=3500) {
  const pending=new Map();
  const expire=key=>{clearTimeout(pending.get(key)?.timer);pending.delete(key);};
  async function run(key,readToken,load) {
    const entry=pending.get(readToken);
    check(readToken===undefined||entry?.key===key,'Agent 查询已过期，请刷新。');
    if(entry)expire(readToken);
    const operation=entry?.operation??Promise.resolve().then(load);
    let timer;
    const symbol=Symbol();
    try {
      const result=await Promise.race([operation,new Promise(resolve=>{timer=setTimeout(()=>resolve(symbol),wait);})]);
      if(result!==symbol)return result;
      check(pending.size<32,'查询较多，请稍后刷新。');
      const token=randomUUID();
      pending.set(token,{key,operation,timer:setTimeout(()=>expire(token),60000).unref()});
      return {readToken:token};
    } finally {clearTimeout(timer);}
  }
  return {run,close(){for(const key of pending.keys())expire(key);}};
}
