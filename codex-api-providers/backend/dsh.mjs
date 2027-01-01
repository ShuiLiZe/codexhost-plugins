import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Notice,check,record,modelLabel,providerProtocols,protocols} from '../shared/providers.mjs';
import {hash,json,parse,read} from './files.mjs';
import {additiveFile} from './agent-files.mjs';
import {agentPaths,adapterRef} from './adapters.mjs';
import {hostData,preferences,agentPreferences,updateDefaults,restorePreferences} from './host.mjs';
import {boundProvider} from './chat.mjs';
import {parseDocument,isSeq} from './vendor/formats.mjs';

const agent='deepseek-harness',scope='dsh-models';
const rowName='@deepseek-ai/dsh-llm-pi-ai/provider';
const wires={responses:'openai-responses',chat:'openai-completions',anthropic:'anthropic-messages'};
const stale='DSH 配置、中转或默认模型已更新，请刷新后重新预览。';
const invalid='DSH Web 配置格式或模型标识不兼容，请核对 cordis.patch.yml。';
const refs=(provider,id)=>provider+'/'+id;
const wireId=id=>hash(id).slice(0,16);
const routeId=id=>agent+'-'+wireId(id);
const envKey=id=>'CODEXHOST_DSH_RELAY_'+wireId(id).toUpperCase();
const localId=p=>adapterRef(agent,p,'').slice(0,-1);
const validId=value=>typeof value==='string'&&value.trim()!==''&&value.length<=512&&!/\p{Cc}/u.test(value);
const labelOf=(p,m)=>p+' / '+m;

function patches(raw) {
  try {
    const doc=parseDocument(raw??'');
    check(!doc.errors.length&&!doc.warnings.length&&(!doc.contents||isSeq(doc.contents)),invalid);
    return doc.toJS({maxAliasCount:0})??[];
  } catch {throw new Notice(invalid);}
}

// Cordis applies rows in order. A later config replaces the whole earlier
// config. Keep the original bytes and generate a removable Web-only overlay.
// Do not replicate inline credentials into the overlay or the management data.
function copyable(value) {
  if(typeof value!=='object'||!value)return true;
  return Object.entries(value).every(([key,child])=>{
    if(key==='apiKeyEnv')return typeof child==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(child);
    if(key==='baseURL') {
      try { const url=new URL(child);return !url.username&&!url.password&&!url.search&&!url.hash; }
      catch {return false;}
    }
    if(key==='headers')return !Object.keys(child??{}).length;
    return !/^(api[-_]?key|token|secret|password|authorization|cookie|auth|__proto__|constructor|prototype|<<)$/i.test(key)&&copyable(child);
  });
}

function entries(rows) {
  const map=new Map();
  for(const row of rows) {
    record(row);
    if(row.insert) {
      check(Array.isArray(row.insert),invalid);
      for(const child of row.insert)if(child.id) {
        check(!map.has(child.id),invalid);map.set(child.id,child);
      }
    } else if(row.id)map.set(row.id,{...map.get(row.id),...row});
  }
  return map;
}
function nativeModelRows(source,common,selected) {
  const options=[],groups=[],slots=[],warnings=[];
  const rows=entries(patches(source)),higher=entries(patches(common));
  const dict=rows.get('llm-pi-ai'),claimed=new Set();
  const blocked=higher.has('llm-pi-ai');
  check(!dict?.disabled&&!higher.get('llm-pi-ai')?.disabled,'DSH 的自定义模型服务已停用，请先在 DSH 启用。');
  const dictionary=dict?.config?.providers??{};
  record(dictionary);
  const protectedProviders=new Set([...higher.values()].filter(row=>row.name===rowName).map(row=>row.config?.provider));
  if(blocked||protectedProviders.size)warnings.push('DSH 全局配置会覆盖部分 Web 线路，对应原生模型只读。');
  function add(row,key,config,standalone) {
    check(validId(key)&&!key.includes('/')&&!claimed.has(key),'DSH 供应商标识重复或含斜杠，请先在 DSH 核对。');
    claimed.add(key);
    if(!config?.models?.length) {
      warnings.push('DSH 自动发现的原生目录由客户端管理，只能在 DSH 中修改。');return;
    }
    check(Array.isArray(config.models),invalid);
    const locked=(!standalone&&blocked)||higher.has(row.id)||protectedProviders.has(key)||!copyable(row.config);
    if(locked)warnings.push('部分原生配置由全局设置覆盖或包含专用认证字段，保留原设置。');
    const source=config.displayName||key;
    for(const model of config.models) {
      check(validId(model?.id)&&validId(refs(key,model.id)),invalid);
      const id=refs(key,model.id);
      options.push({id,label:labelOf(source,model.name||model.id),source:'本机 · '+source,
        applied:!selected||selected.has(id),...(locked?{locked:true,reason:'此原生线路需在 DSH 中管理。'}:{})});
    }
    if(!locked)groups.push({row,key,config,standalone});
  }
  for(const [key,cfg] of Object.entries(dictionary))add(dict,key,cfg,false);
  for(const row of rows.values()) {
    if(row.disabled)continue;
    if(row.name===rowName)add(row,row.config?.provider,row.config,true);
    if(row.id==='agent-default-model'||row.id?.startsWith('auxiliary-model-')) {
      const primary=row.id==='agent-default-model';
      const model=primary?row.config:row.config?.model;
      if(model?.model&&model?.provider)
        slots.push({row,primary,ref:refs(model.provider,model.model),locked:higher.has(row.id)});
    }
  }
  function overlay(keep) {
    const edits=[];
    let next;
    for(const {row,key,config,standalone} of groups) {
      const models=config.models.filter(m=>keep.has(refs(key,m.id)));
      if(standalone) {
        edits.push(models.length?{id:row.id,config:{...config,models}}:{id:row.id,disabled:true});
      } else {
        next??={...dictionary};
        // For pi-ai both absent models and [] request the built-in catalog.
        if(models.length)next[key]={...config,models};
        else delete next[key];
      }
    }
    if(next)edits.unshift({id:dict.id,config:{...dict.config,providers:next}});
    return edits;
  }
  return {options,slots,overlay,claimed,protectedProviders,warnings};
}

function relayPatch(route,provider,models) {
  const {wireApi,port}=route;
  return {id:'llm-pi-ai-codexhost-'+wireId(provider.id),name:rowName,config:{
    provider:localId(provider),displayName:provider.name,apiKeyEnv:envKey(provider.id),api:wires[wireApi],
    baseURL:'http://127.0.0.1:'+port+'/agent/'+routeId(provider.id)+(wireApi==='anthropic'?'':'/v1'),
    models:models.map(m=>({id:m.id,name:modelLabel(m).slice(0,240),contextWindow:m.contextWindow??128000}))
  }};
}

export async function dshManager({ctx,env=process.env,tx,providers,snapshotDb,routes,bridge,listen,release,invalidate}) {
  const dir=ctx.dataDir,data=hostData(dir),file=path.join(dir,'dsh-models.json');
  const oldFile=path.join(dir,'route-'+agent+'.json');
  const damaged='DSH 模型记录损坏，已暂停其转发。请核对本机备份。';
  const config=raw=>{
    if(raw==null)return null;
    const s=parse(raw,'DSH 模型记录');
    check(s?.version===1&&Array.isArray(s.bindings)&&Array.isArray(s.known)&&Array.isArray(s.approved)&&
      s.known.every(m=>validId(m.id)&&typeof m.label==='string')&&s.approved.every(validId)&&
      Array.isArray(s.files)&&s.files.length===2&&s.ownership?.[0]?.written&&Array.isArray(s.slots)&&
      new Set(s.bindings.map(r=>r.id)).size===s.bindings.length&&new Set(s.bindings.map(r=>r.token)).size===s.bindings.length,damaged);
    const approved=new Set(s.approved);
    for(const r of s.bindings)check(routeId(r.provider)===r.id&&r.port===s.port&&Number.isInteger(r.port)&&r.port>0&&r.port<=65535&&
      typeof r.token==='string'&&r.token.length===72&&Array.isArray(r.models)&&r.models.length>0&&r.models.length===r.refs?.length&&
      r.refs.every((ref,i)=>ref===adapterRef(agent,{id:r.provider},r.models[i])&&approved.has(ref)),damaged);
    return s;
  };
  let state,pending,blocked=false;
  try {
    state=config(await read(file));
    check(!state||!routes.has(agent),damaged);
  } catch {
    // Do not take down other Agents, nor fall back to the old single relay.
    blocked=true;state=null;routes.delete(agent);
  }
  const port=()=>state?.bindings.length?state.port:undefined;
  const resolve=id=>state?.bindings.find(r=>r.id===id);
  const bindings=()=>state?.bindings.map(({provider,wireApi,models})=>({agent,provider,wireApi,models}))??[];
  const usable=route=>{
    const p=boundProvider(route,providers());
    return new Set(p?.models.filter(m=>m.enabled).map(m=>m.id));
  };
  function picker() {
    if(blocked)return {known:[],allowed:[]};
    if(!state)return null;
    const allowed=new Set(state.approved);
    for(const r of state.bindings) {
      const valid=usable(r);
      r.refs.forEach((ref,i)=>{if(!valid.has(r.models[i])||bridge.port()!==r.port)allowed.delete(ref);});
    }
    return {known:state.known,allowed:state.known.filter(row=>allowed.has(row.id))};
  }
  async function snapshot() {
    check(!blocked,damaged);
    const files=await agentPaths(agent,env),[profile,dotenv]=files;
    const old=routes.get(agent),prior=state??old;
    if(prior)check(json(prior.files)===json(files),'DSH 目录已更换，请先核对原接入配置。');
    const global=path.join(path.dirname(dotenv),'cordis.patch.yml');
    const [patch,keys,common,prefs,raw,oldRaw]=await Promise.all([
      additiveFile(profile,prior?.ownership?.[0],null,'dsh'),additiveFile(dotenv,prior?.ownership?.[1],null,'env'),
      read(global),preferences(data),read(file),read(oldFile)
    ]);
    check((state?json(state):null)===raw&&(old?json(old):null)===oldRaw&&!(state&&old),stale);
    const db=snapshotDb(),globalGuard={file:global,before:common};
    const revision=hash(json([files,hash(patch.edit.before),hash(keys.edit.before),hash(common),
      hash(db.before),hash(raw),hash(oldRaw),prefs?.revision]));
    const native=nativeModelRows(patch.edit.after,common,state&&new Set(state.approved));
    const items=native.options,warnings=new Set(native.warnings),protocolList=[];
    const priorRoutes=state?.bindings??(old?[old]:[]);
    const seen=new Set();
    for(const p of providers()) {
      if(!p.enabled||p.requiresOpenaiAuth)continue;
      const usableModels=p.models.filter(m=>m.enabled);
      if(!usableModels.length)continue;
      const key=localId(p);
      check(!native.claimed.has(key)&&!native.protectedProviders.has(key),'DSH 已有同名供应商，请核对原生线路。');
      const previous=priorRoutes.find(r=>r.provider===p.id),options=providerProtocols(p);
      const same=previous&&boundProvider(previous,providers())===p;
      protocolList.push({provider:p.id,options,selected:same?previous.wireApi:p.wireApi});
      for(const m of usableModels) {
        const id=adapterRef(agent,p,m.id);
        seen.add(id);
        items.push({id,label:labelOf(p.name,modelLabel(m).slice(0,240)),source:p.name,provider:p.id,
          upstream:m.id,applied:!!same&&previous.models.includes(m.id)});
      }
      if(previous&&!same)warnings.add('已有中转更换了地址或协议，请重新勾选该站的模型。');
    }
    for(const r of priorRoutes)r.refs.forEach((id,i)=>{
      if(seen.has(id))return;
      const prior=state?.known.find(row=>row.id===id);
      items.push({id,label:prior?.label??id,source:r.provider,provider:r.provider,
        upstream:r.models[i],applied:true,reason:'线路已失效，请取消勾选或重新接入。'});
    });
    check(new Set(items.map(m=>m.id)).size===items.length,invalid);
    if(!prefs)throw new Notice('无法读取 Host 的 DSH 默认设置。');
    const defaults=agentPreferences(prefs,agent);
    for(const slot of native.slots)slot.ref=state?.slots?.find(x=>x.id===slot.row.id)?.ref??slot.ref;
    const referenced=[...native.slots.map(x=>x.ref),...Object.values(defaults).map(key=>key.split('\x1f')[0])];
    const view={revision,items,protocols:protocolList,defaults:[...new Set(referenced.filter(Boolean))],
      warnings:[...warnings],backup:tx.last(scope)?.time??null};
    check(Buffer.byteLength(json(view))<850000,'DSH 目录过大，请减少启用的中转型号。');
    return {view,files,native,priorRoutes,defaults,prior,old,keys,prefs,db,globalGuard,patch,raw,oldRaw};
  }
  async function preview({revision,keepIds,wireApis={},replacement}) {
    pending=null;
    const {view,files,native,priorRoutes,defaults,prior,old,keys,prefs,db,globalGuard,patch,raw,oldRaw}=await snapshot();
    check(revision===view.revision,stale);
    check(Array.isArray(keepIds),'请选择 DSH 模型。');
    const keep=new Set(keepIds),items=new Map(view.items.map(m=>[m.id,m]));
    check(keep.size===keepIds.length&&keepIds.every(id=>items.has(id)),'DSH 模型重复或已不在目录，请重新选择。');
    check(view.items.every(m=>!m.locked||m.applied===keep.has(m.id)),'请勿更改只读的 DSH 原生模型。');
    record(wireApis);
    const selected=view.items.filter(m=>keep.has(m.id));
    const oldApproved=new Set([...(state?.approved??[]),...view.items.filter(m=>m.applied).map(m=>m.id),
      ...priorRoutes.flatMap(r=>r.refs)]);
    check(!view.items.some(m=>m.locked&&!m.applied),
      '部分已移除的 DSH 模型现在由只读配置控制，请先在 DSH 核对原生线路。');
    const removed=id=>oldApproved.has(id)&&!keep.has(id);
    const replace=view.defaults.some(removed);
    check(!replace||keep.has(replacement),'删除的模型仍被 DSH 默认、辅助任务或 Host 引用，请指定一个保留型号替换。');
    const diff=[],updates=native.overlay(keep),slotRefs=[],warnings=[...view.warnings];
    for(const m of view.items) {
      if(removed(m.id))diff.push('- 移除 '+m.label+' · '+m.id);
      else if(keep.has(m.id)&&!m.applied)diff.push('+ 接入 '+m.label+' · '+m.id);
    }
    for(const {row,ref,primary,locked} of native.slots) {
      const next=removed(ref)?replacement:ref;
      const config={...row.config},source=primary?config:config.model;
      if(next===refs(source.provider,source.model))continue;
      check(!locked&&copyable(config),'DSH 全局配置或专用字段管理了此默认模型，请先在 DSH 更换。');
      const slash=next.indexOf('/'),model={provider:next.slice(0,slash),model:next.slice(slash+1)};
      if(primary)Object.assign(config,model);else config.model=model;
      delete config.reasoningEffort;
      updates.push({id:row.id,config});slotRefs.push({id:row.id,ref:next});
    }
    for(const {row,primary,ref} of native.slots)if(removed(ref))
      diff.push((primary?'DSH 默认模型':'DSH 辅助任务 '+row.id.slice('auxiliary-model-'.length))+'  '+ref+' → '+replacement+'（跟随新模型的推理设置）');
    const choices={};
    for(const [kind,value] of Object.entries(defaults))if(removed(value.split('\x1f')[0]))choices[kind]=replacement;
    const prefsPlan=updateDefaults(prefs,agent,choices,id=>({ref:{id}}));
    diff.push(...prefsPlan.diff.map(s=>'Host '+s));

    const inserted=[],envRows=[],bound=[];
    for(const p of providers()) {
      const chosen=selected.filter(m=>m.provider===p.id);
      if(!chosen.length)continue;
      const protocol=view.protocols.find(x=>x.provider===p.id);
      const api=wireApis[p.id]??protocol?.selected;
      check(protocol?.options.includes(api),'所选 DSH 中转已停用或协议不兼容，请先移除失效模型。');
      const models=p.models.filter(m=>m.enabled&&keep.has(adapterRef(agent,p,m.id))).sort((a,b)=>a.sort-b.sort);
      check(models.length===chosen.length,'DSH 中转有失效模型，请取消勾选或重新接入。');
      const previous=priorRoutes.find(r=>r.provider===p.id);
      const same=previous&&!old&&previous.wireApi===api&&boundProvider(previous,providers())===p;
      const name=envKey(p.id);
      check(!new RegExp('^\\s*(export\\s+)?'+name+'\\s*=','im').test(keys.edit.after??'')&&!Object.hasOwn(env,name),
        'DSH 中转的本机令牌变量已被占用。');
      const route={id:routeId(p.id),provider:p.id,wireApi:api,instance:p.instance,baseUrl:p.baseUrl,
        models:models.map(m=>m.id),refs:models.map(m=>adapterRef(agent,p,m.id)),
        token:same?previous.token:randomUUID()+randomUUID(),port:await listen()};
      bound.push(route);
      inserted.push(relayPatch(route,p,models));
      envRows.push(name+'='+route.token);
      if(!same||json(route.models)!==json(previous.models))
        diff.push(p.name+' · '+protocols[api]+'  '+route.models.join('、'));
    }
    check(selected.filter(m=>m.provider).length===bound.reduce((sum,r)=>sum+r.models.length,0),
      'DSH 中转已删除，请取消勾选失效模型。');
    const body=[...updates.map(row=>'- '+JSON.stringify(row)),'- insert: '+JSON.stringify(inserted)].join('\n');
    const overlay=await additiveFile(files[0],prior?.ownership?.[0],body,'dsh');
    const tokenFile=await additiveFile(files[1],prior?.ownership?.[1],envRows.join('\n')||null,'env');
    check(overlay.edit.before===patch.edit.before&&tokenFile.edit.before===keys.edit.before,stale);
    const known=new Map((state?.known??[]).map(row=>[row.id,row]));
    for(const {id,label,provider} of view.items)if(!provider||keep.has(id)||oldApproved.has(id))
      known.set(id,{id,label});
    const next={version:1,files,ownership:[overlay.state,envRows.length?tokenFile.state:null],
      bindings:bound,port:bound[0]?.port,slots:slotRefs,known:[...known.values()],approved:selected.map(m=>m.id)};
    const changes=[tokenFile.edit,overlay.edit,prefsPlan.edit,{file,before:raw,after:json(next)},
      {file:oldFile,before:oldRaw,after:null}];
    if(old)diff.push('将原 DSH 单条中转换成独立线路，撤销旧令牌。');
    const changed=changes.some(e=>e.before!==e.after),token=randomUUID();
    if(changed) {
      if(!diff.length)diff.push('按当前所选型号更新 DSH Web 模型清单。');
      pending={token,next,changes,guards:[db,globalGuard],expires:Date.now()+300000};
    }
    warnings.push('仅影响 CodexHost 中的 DSH。删除后插件中转立即拒绝新请求。本机模型的变更在 DSH 重载配置后生效，请等任务结束再重载。');
    return {changed,token,diff,warnings,files:changes.filter(e=>e.before!==e.after&&e.file!==file&&e.file!==oldFile).map(e=>e.file)};
  }
  async function apply({token}) {
    const plan=pending;
    check(plan&&plan.token===token&&plan.expires>Date.now(),'DSH 预览已失效，请重新预览。');
    pending=null;
    if(plan.next.bindings.length)check(bridge.port()===plan.next.port,'DSH 中转端口不可用，请重新预览。');
    await tx.commit(scope,plan.changes,plan.guards);
    state=plan.next;routes.delete(agent);
    invalidate();await release();
    return {ok:true};
  }
  async function restore({time}) {
    pending=null;
    check(!blocked,damaged);
    const files=await agentPaths(agent,env);
    const current=state??routes.get(agent);
    if(current)check(json(current.files)===json(files),'DSH 配置路径已变，请检查后再还原。');
    const changes=await tx.restoreEdits(scope,time,restorePreferences(data));
    const guards=[snapshotDb()];
    async function projected(target,ownership,kind) {
      const change=changes.find(e=>e.file===target);
      if(change)return change.after;
      // Unchanged files (e.g. .env on a model-only edit) have no backup.
      // Recheck the exact managed block before reviving the old binding.
      const before=ownership?(await additiveFile(target,ownership,null,kind)).edit.before:await read(target);
      guards.push({file:target,before});return before;
    }
    const next=config(await projected(file));
    const legacy=parse((await projected(oldFile))??'null','DSH 旧中转');
    const bound=next?.bindings??(legacy?[legacy]:[]);
    check(!next||!legacy,stale);
    const owner=next??legacy;
    if(owner)check(json(owner.files)===json(files),'DSH 配置路径已变，请检查后再还原。');
    const patch=await projected(files[0],owner?.ownership?.[0],'dsh');
    const keys=await projected(files[1],owner?.ownership?.[1],'env');
    // A catalog-only backup omits Host preferences. A newly selected default
    // must still be available after undo, including on the first unbind.
    const prefs=await preferences(data);
    check(prefs,'无法读取 Host 的 DSH 默认设置。');
    const edit=changes.find(e=>e.file===prefs.file);
    if(!edit)guards.push(prefs);
    const prefsAfter=edit?{values:parse(edit.after,'Host 偏好备份').scopes.external??{}}:prefs;
    const defaults=Object.values(agentPreferences(prefsAfter,agent)).map(key=>key.split('\x1f')[0]);
    const common=await projected(path.join(path.dirname(files[1]),'cordis.patch.yml'));
    const native=nativeModelRows(patch,common,null);
    const available=new Set(native.options.map(m=>m.id));
    const managed=new Set([...(state?.known??[]),...(next?.known??[])].map(m=>m.id));
    const removed=id=>managed.has(id)&&!available.has(id);
    check(!defaults.some(removed),'还原会移除 Host 正在使用的 DSH 默认模型，请先更换新会话或委派的默认模型。');
    check(!native.slots.some(slot=>removed(slot.ref)),'还原会移除 DSH 正在引用的型号，请先更换默认或辅助任务模型。');
    for(const route of bound) {
      const allowed=usable(route);
      const id=legacy?agent:route.id;
      check(route.models.every(m=>allowed.has(m))&&patch?.includes('/agent/'+id)&&keys?.includes(route.token),
        '备份引用的中转已变更或停用，无法还原。');
    }
    const listening=bridge.port();
    try {
      if(bound.length)await listen(bound[0].port);
      await tx.commit(scope,changes,guards);
    } catch(e) {if(!listening)await bridge.close();throw e;}
    state=next;
    if(legacy)routes.set(agent,legacy);else routes.delete(agent);
    invalidate();await release();
    return {ok:true};
  }
  return {get:async()=>(await snapshot()).view,preview,apply,restore,invalidate(){pending=null;},
    bindings,resolve,port,picker,active:()=>blocked||!!state};
}
