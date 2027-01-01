import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {check,inCodex,modelLabel} from '../shared/providers.mjs';
import {hash,json,read} from './files.mjs';
import {agentPreferences,updateDefaults} from './host.mjs';

const q=JSON.stringify;
const slug=m=>m.slug??m.id;
const visible=m=>m.visibility!=='hide'&&m.visibility!=='none';
const key=pair=>pair.key.keys[0].name??pair.key.keys[0].value;
const field=(table,name)=>table.body.find(pair=>key(pair)===name);
function gatewayUrl(url,port) {
  const match=typeof url==='string'&&/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1$/.exec(url);
  return match&&Number(match[1])<=65535&&Number(match[1])!==port;
}
const localUrl=port=>'http://127.0.0.1:'+port+'/_codex/v1';
const providerRows=providers=>providers.filter(p=>inCodex(p)&&!p.requiresOpenaiAuth)
  .map(({id,name,baseUrl,wireApi,instance,models})=>({id,name,baseUrl,wireApi,instance,
    models:models.filter(m=>m.enabled).sort((a,b)=>a.sort-b.sort)})).filter(p=>p.models.length);
const fingerprint=providers=>hash(q(providerRows(providers)));
const changed='多中转配置已被手工修改，请先核对 config.toml 与插件管理的模型目录。';
const incompatible='多中转需要已配置本机 Responses 网关、关闭 WebSocket 并指定模型目录。';
export const multiFile=state=>path.join(path.dirname(state.config),'agent-relays.models.json');

export function multiInfo(binding,providers) {
  return {active:!!binding,dirty:!!binding&&binding.fingerprint!==fingerprint(providers),
    count:binding?.routes?.length??0,legacy:binding?.legacy??'',reason:''};
}

// Invalidate an old Host catalog as soon as an approved supplier, endpoint
// or model becomes unavailable. A re-created supplier needs a fresh preview.
export function activeModels(binding,providers) {
  const models=new Set(binding.official);
  const byId=new Map(providerRows(providers).map(p=>[p.id,p]));
  for(const route of binding.routes) {
    const p=byId.get(route.provider);
    if(p&&p.baseUrl===route.baseUrl&&p.wireApi===route.wireApi&&p.instance===route.instance&&
        p.models.some(m=>m.id===route.model))models.add(route.slug);
  }
  return models;
}

// The public preview never includes the TOML block with its relay token.
export function checkMulti(state,raw,parseConfig) {
  const {meta:{multi:m},selected,doc,text}=state;
  const table=doc.providers.get(selected);
  check(m && m.selected===selected && table && !doc.extended.has(selected) &&
    doc.get('model_catalog_json')===multiFile(state)&&raw!==null&&hash(raw)===m.catalogHash&&
    hash(text.slice(...table.range))===m.section&&Number.isInteger(m.port)&&m.port>0&&m.port<=65535&&
    gatewayUrl(m.gateway,m.port)&&field(table,'base_url')?.value.value===localUrl(m.port)&&
    typeof m.token==='string'&&/^[a-f0-9-]{72}$/.test(m.token)&&
    field(table,'http_headers')?.value.body?.[0]?.value.value===m.token&&
    Array.isArray(m.official)&&Array.isArray(m.routes),changed);
  // The saved destination must still be the one taken from the user's
  // original table. Never rely on a standalone address edited in the record.
  const original=parseConfig('model_catalog_json = '+m.originalCatalog+'\n'+m.originalSection);
  const prior=original.providers.get(selected);
  check(prior&&field(prior,'base_url')?.value.value===m.gateway&&
    original.get('model_catalog_json')===m.source&&prior.range[1]-prior.range[0]===m.originalSection.length,changed);
}

export async function readMulti(state,providers,port,asCatalog,guards,parseConfig) {
  const {selected,doc,meta:{multi}}=state;
  const table=doc.providers.get(selected);
  const catalog=multiFile(state);
  const source=multi?.source??doc.get('model_catalog_json');
  check(table&&source&&!doc.extended.has(selected),incompatible);
  const gateway=multi?.gateway??field(table,'base_url')?.value.value;
  check(gatewayUrl(gateway,port)&&field(table,'wire_api')?.value.value==='responses'&&
    field(table,'supports_websockets')?.value.value===false,incompatible);
  const before=await read(catalog);
  if(multi)checkMulti(state,before,parseConfig);
  else {
    const allowed=['name','base_url','wire_api','requires_openai_auth','supports_websockets'];
    check(table.body.every(p=>p.key.keys.length===1&&allowed.includes(key(p)))&&
      typeof field(table,'name')?.value.value==='string'&&
      (!field(table,'requires_openai_auth')||typeof field(table,'requires_openai_auth').value.value==='boolean'),
      '网关含额外配置或认证，无法安全接入多中转。');
    check(before===null,'多中转目录文件已存在且不属于本插件，请先保留并移走该文件。');
  }
  const file=path.resolve(path.dirname(state.config),source);
  check(file!==catalog&&!file.startsWith('\\\\')&&/\.json$/i.test(file)&&
    !/(^|[\\/])(auth|providers|settings)\.json$/i.test(file),'请核对本机原模型目录路径。');
  const raw=await read(file);
  check(raw!==null,'无法读取原模型目录，请先恢复原文件。');
  guards.push({file,before:raw});
  const original=asCatalog(raw,'原模型目录');
  const sourceRows=new Map(original.models.map(m=>[slug(m),m]));
  check(sourceRows.size&&sourceRows.size===original.models.length,'原模型目录为空或含重复型号。');
  // Older single-provider configs retained original native rows in the
  // ownership record. Only that catalog's own rows can be offered again.
  const candidate=selected.endsWith('-gateway')?selected.slice(0,-8):'';
  const removed=file===state.catalog?(state.meta.rules??[]).filter(r=>r.action==='remove'&&
    r.original&&slug(r.original)===r.id&&!sourceRows.has(r.id)&&!(candidate&&r.id.startsWith(candidate+'-'))):[];
  const legacy=multi?.legacy??(candidate&&original.models.some(m=>slug(m).startsWith(candidate+'-'))?candidate:'');
  check(multi||!legacy||providers.some(p=>p.id===legacy),'请先添加与原网关别名对应的供应商 '+legacy+'。');
  const previous=before===null?sourceRows:new Map(asCatalog(before,'多中转目录').models.map(m=>[slug(m),m]));
  const stamp=fingerprint(providers);
  return {state,table,catalog,before,source,sourceRows,original,removed,previous,legacy,gateway,stamp,
    inputs:[hash(state.before),hash(state.tracked),hash(raw),stamp]};
}

function alias(id) {
  if(id.length<=180)return id;
  return id.slice(0,147).replace(/[\uD800-\uDBFF]$/,'')+'-'+hash(id).slice(0,32);
}
const hostLabel=s=>String(s).slice(0,256).replace(/[\uD800-\uDBFF]$/,'');
export function multiCatalog(base,providers,entry,warnings) {
  const {sourceRows,legacy,state,original}=base;
  const rows=new Map(),sources=new Map(),links=new Map(),names=new Set();
  const prior=state.meta.multi;
  const applied=prior?activeModels(prior,providers):new Set(original.models.filter(visible).map(slug));
  const rules=new Map((prior?.rules??[]).map(r=>[r.id,r]));
  for(const [id,row] of sourceRows) {
    if(legacy&&id.startsWith(legacy+'-'))continue;
    check(!id.startsWith('ch-relay-'),'原模型目录与插件的多中转标识冲突。');
    rows.set(id,row);sources.set(id,'原网关');names.add(hostLabel(row.display_name??id));
  }
  for(const {id,original:row} of base.removed) {
    if(id.startsWith('ch-relay-')||(legacy&&id.startsWith(legacy+'-')))continue;
    rows.set(id,row);sources.set(id,'原网关');names.add(hostLabel(row.display_name??id));
    if(!applied.has(id)&&!rules.has(id))rules.set(id,{id,action:'remove'});
  }
  const native=new Map(rows);
  if(legacy)warnings.push('沿用 '+legacy+'- 开头的旧别名。新目录只保留该供应商当前启用的型号，原文件不变。');
  if(providers.some(p=>inCodex(p)&&p.requiresOpenaiAuth))warnings.push('使用账号登录的供应商不参与多中转。');
  const enabled=providerRows(providers);
  if(enabled.some(p=>p.wireApi==='chat'))warnings.push('Chat 转换仅支持文本和函数工具。');
  for(const p of enabled)for(const m of p.models) {
    const id=alias((p.id===legacy?legacy+'-':'ch-relay-'+p.id+'--')+m.id);
    check(!rows.has(id),'中转模型标识与已有条目冲突，请核对供应商 ID。');
    const prior=p.id===legacy?sourceRows.get(id):null;
    const template=prior??native.get(m.id)??entry(m);
    let label=hostLabel(m.prefix?modelLabel(m):prior?.display_name&&m.displayName===m.id?prior.display_name:p.name+' · '+m.displayName);
    if(names.has(label))label=hostLabel(id+' · '+label);
    check(!names.has(label),'模型显示名重复，请调整显示名前缀。');
    names.add(label);
    const row={...template,slug:id,display_name:label,visibility:'list',supported_in_api:true,
      ...(m.contextWindow?{context_window:m.contextWindow,max_context_window:m.contextWindow}:{})};
    if(Object.hasOwn(row,'id'))row.id=id;
    rows.set(id,row);sources.set(id,p.name+' · 发送 '+m.id);
    links.set(id,{slug:id,provider:p.id,instance:p.instance,baseUrl:p.baseUrl,wireApi:p.wireApi,model:m.id});
  }
  if(prior?.keepIds)for(const id of rows.keys())if(!applied.has(id)&&rules.get(id)?.action!=='hide')
    rules.set(id,{id,action:'remove'});
  return {...base,existing:original,rows,sources,rules,managed:new Set(rows.keys()),links,applied};
}

function edit(text,changes) {
  for(const [a,b,value] of changes.sort((a,b)=>b[0]-a[0]))text=text.slice(0,a)+value+text.slice(b);
  return text;
}

function defaultId(id,exact) {
  if(id&&id.startsWith('auto/')&&!exact.has(id))return id.slice(5);
  return id;
}
export function protect(defaults,doc,exact,visible) {
  const retained=id=>!id||visible.has(defaultId(id,exact));
  check(retained(doc.get('model')),'Codex 默认模型将不可用，请先更换默认模型。');
  check(Object.values(defaults).every(key=>retained(key.split('\x1f')[0])),
    'Host 新会话或委派仍在使用该模型，请先更换 Agent 默认值。');
}

// Changing a set of approved models must never replace a retained default,
// nor synchronize the two independent Host preferences as a side effect.
export function replaceRemoved(doc,prefs,view,visible,replacement) {
  const {rows,literalAutoIds}=view;
  const removed=id=>!!id&&!visible.has(defaultId(id,literalAutoIds));
  const root=removed(doc.get('model'));
  const affected=Object.entries(agentPreferences(prefs,'codex')).filter(([,key])=>removed(key.split('\x1f')[0]));
  if(!root&&!affected.length) {
    check(!replacement,'当前默认模型仍保留，无需指定替代型号。');
    return {};
  }
  check(typeof replacement==='string'&&visible.has(replacement),'要移除的型号仍是默认模型，请选择一个保留型号替代。');
  const choices=Object.fromEntries(affected.map(([kind])=>[kind,replacement]));
  const thinking=rows.get(replacement).supported_reasoning_levels?.map(x=>x.effort);
  const host=affected.length?updateDefaults(prefs,'codex',choices,id=>({ref:{id},thinking})):null;
  return {model:root?replacement:null,host};
}

export function multiPlan({base,view,warnings,port,prefs,catalogView,catalogChanges,catalogRevision,parseConfig,keepIds,replacement}) {
  const {state,table,sourceRows,catalog,before,previous,source,gateway,legacy}=base;
  const {config,tracking,tracked,selected,doc,bom,text,meta}=state;
  const prior=meta.multi;
  const defaults=agentPreferences(prefs,'codex');
  const root=doc.root.get('model_catalog_json').value;
  let output=text,multi=null,diff,modelsDiff,after=null,update={};
  const next={...meta};
  if(!view) {
    check(prior&&!catalogChanges.length,'当前没有可退出的多中转，或仍有未保存的目录操作。');
    const exact=new Set([...sourceRows.keys(),...previous.keys(),...(prior.rules??[]).map(r=>r.id)]);
    protect(defaults,doc,exact,new Set(base.original.models.filter(visible).map(slug)));
    output=edit(text,[[...root.range,prior.originalCatalog],[...table.range,prior.originalSection]]);
    const restored=parseConfig(output);
    check(restored.get('model_catalog_json')===source&&field(restored.providers.get(selected),'base_url').value.value===gateway,changed);
    diff='~ 恢复原网关 '+selected+' 的地址和模型目录，移除插件专用请求头。';
    modelsDiff='- 移除插件生成的多中转目录，恢复 '+sourceRows.size+' 个原始目录条目。';
    delete next.multi;
  } else {
    const projection=catalogView(view);
    if(keepIds||catalogChanges.length||catalogRevision!=null)check(catalogRevision===projection.revision,'模型目录已更新，请刷新再设置。');
    const saved={};
    const result=projection.project(catalogChanges,saved,keepIds);
    after=result.edit.after;
    if(keepIds)update=replaceRemoved(doc,prefs,projection,result.visible,replacement);
    else protect(defaults,doc,projection.literalAutoIds,result.visible);
    const rules=(saved.rules??[]).map(({id,action,label})=>({id,action,...(label&&{label})}));
    const routes=[...view.links.values()].filter(r=>result.visible.has(r.slug));
    const official=[...result.visible].filter(id=>!view.links.has(id));
    check(prior||routes.length||keepIds,'请先启用至少一个使用独立凭据的 Codex 中转模型。');
    check(gatewayUrl(gateway,port),'原网关与插件端口冲突。');
    const token=prior?.token??randomUUID()+randomUUID();
    const edits=[];
    if(update.model)edits.push([...doc.root.get('model').value.range,q(update.model)]);
    if(!prior) {
      const address=field(table,'base_url');
      const start=address.range[0];
      const indent=text.slice(text.lastIndexOf('\n',start-1)+1,start);
      const nl=text.includes('\r\n')?'\r\n':'\n';
      edits.push([...root.range,q(catalog)],[...address.value.range,q(localUrl(port))],
        [start,start,'http_headers = { "x-codex-relay" = '+q(token)+' }'+nl+indent]);
    }
    output=edit(text,edits);
    const updated=parseConfig(output);
    const section=hash(output.slice(...updated.providers.get(selected).range));
    multi=next.multi={selected,port,token,gateway,source,legacy,official,routes,rules,
      ...((keepIds||prior?.keepIds)&&{keepIds:[...result.visible]}),
      fingerprint:base.stamp,catalogHash:hash(after),section,
      originalCatalog:prior?.originalCatalog??text.slice(...root.range),
      originalSection:prior?.originalSection??text.slice(...table.range)};
    checkMulti({...state,meta:next,doc:updated,text:output},after,parseConfig);
    diff=prior?'~ 同步现有多中转。':
      '~ '+selected+' 通过插件本机端口 '+port+' 分流，官方型号仍交给原网关。\n+ 加入本机专用请求头。\n~ model_catalog_json = '+q(catalog);
    if(update.model)diff+='\n~ Codex 默认模型  '+doc.get('model')+' → '+update.model;
    if(update.host)diff+=update.host.diff.map(line=>'\n~ Host · '+line).join('');
    modelsDiff=[...routes.map(r=>r.slug+' → '+r.provider+' · '+r.model),...result.diff].join('\n');
    check(Buffer.byteLength(modelsDiff)<850000,'模型目录预览过大，请减少启用的中转模型。');
    warnings.push('多中转依赖运行中的插件和原网关。停用插件前请先退出多中转。');
  }
  warnings.push(view?'新会话按模型分流。旧会话继续走原线路，等任务结束再重载。':
    '已有会话可能仍用原线路。请在任务空闲时重载，再在新会话选择新型号。');
  const changes=[{file:catalog,before,after},{file:tracking,before:tracked,after:Object.keys(next).length?json(next):null},
    {file:config,before:state.before,after:bom+output}];
  if(update.host)changes.push(update.host.edit);
  if(!multi)changes.reverse();
  return {multi,changes,changed:changes.some(c=>c.before!==c.after),hostFile:update.host?.edit.file??null,diff,modelsDiff};
}
