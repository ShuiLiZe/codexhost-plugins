import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {check,Notice,record,protocols,providerProtocols} from '../shared/providers.mjs';
import {read,parse,json,hash} from './files.mjs';
import {preferences,agentPreferences,hostDirectory,updateDefaults,restorePreferences,shortReads,refKey} from './host.mjs';
import {adapters,agentPaths,adapterEdits,adapterRef} from './adapters.mjs';
import {boundProvider} from './chat.mjs';
import {checkVisible,hiddenIds,modelVisibility} from './visibility.mjs';

const stateFile=(dir,id)=>path.join(dir,'route-'+id+'.json');
const scope=id=>'agent-'+id;
const compatible=id=>Object.hasOwn(adapters,id)?adapters[id]:null;
const onRoute=(route,key)=>route?.refs.includes(key.split('\x1f')[0]);
const types=['newThread','delegation'];
const stale='模型、Agent 或默认设置已更新，请刷新并重新预览。';

function parseRoute(raw,id) {
  if(raw===null)return null;
  const route=parse(raw,'Agent 中转');
  check(route?.version===1 && route.agent===id && Array.isArray(route.models) && route.models.length &&
    Array.isArray(route.refs)&&route.refs.length===route.models.length&&Array.isArray(route.files) &&
    typeof route.token==='string'&&/^[A-Za-z0-9_-]{32,256}$/.test(route.token) &&
    Number.isInteger(route.port)&&route.port>0&&route.port<=65535,'Agent 中转记录损坏。');
  return route;
}
export async function loadRoutes(dir) {
  const routes=new Map();
  for(const id of Object.keys(adapters)) {
    const item=parseRoute(await read(stateFile(dir,id)),id);
    if(item)routes.set(id,item);
  }
  return routes;
}

export function agents({ctx,stop,cli,env,tx,settings,providers,bridge,listen,release,routes,invalidate,snapshotDb,filterCodex,menus}) {
  const dir=ctx.dataDir;
  const host=hostDirectory(ctx,stop,cli,filterAvailable),reads=shortReads();
  const matches=route=>boundProvider(route,providers());
  function filterAvailable(id,models) {
    menus.observe(id,models);
    if(id==='codex')return filterCodex(models);
    models=menus.current(id,models);
    const r=routes.get(id);
    if(!r)return models;
    const p=matches(r);
    const enabled=new Set(p?.models.filter(m=>m.enabled).map(m=>m.id));
    const denied=new Set(r.refs.filter((key,i)=>!enabled.has(r.models[i])||bridge.port()!==r.port));
    return models.filter(m=>!denied.has(m.ref.id));
  }
  let pending;
  function summary(id,keys,selectable) {
    const r=routes.get(id);
    if(!r)return null;
    const p=matches(r);
    const valid=r.models.filter(id=>p?.models.some(m=>m.id===id&&m.enabled));
    const state=!p?'invalid':bridge.port()!==r.port?'offline':valid.length!==r.models.length?'outdated':'active';
    const catalog=new Set(keys);
    const listed=r.refs.filter(key=>catalog.has(key)).length;
    const verified=state==='active'&&selectable&&listed===r.models.length;
    return {provider:r.provider,wireApi:r.wireApi,models:r.models,model:r.model,files:r.files,state,active:valid.length,listed,verified};
  }
  async function list(params) {
    return reads.run('list',params.readToken,async()=>{
      let items=[],warning='';
      try {items=await host.list(params.refresh===true);}catch(e){warning=e instanceof Notice?e.message:'读取 Agent 失败，请刷新。';}
      const ids=new Set(items.map(item=>item.id));
      // Always permit detaching an existing route after uninstall or logout.
      for(const id of menus.managed())if(!ids.has(id))items.push({id,name:id,status:'inactive',count:0,selectable:false,keys:[]});
      return {items:items.map(({keys,baseIds=[],...item})=>{
        const adapter=compatible(item.id),hidden=hiddenIds(settings(),item.id);
        return {...item,relay:!!adapter||item.id==='codex',protocols:adapter?.protocols??[],
          count:menus.count(item.id)??new Set(baseIds.filter(key=>!hidden.has(key))).size,binding:summary(item.id,keys,item.selectable)};
      }),warning};
    });
  }
  async function get({id,refresh,readToken}) {
    return reads.run('agent:'+id,readToken,async()=>{
      let item;
      try {item=await host.selected(id,refresh===true);}catch(e){
        if(!menus.managed().has(id))throw e;
        item={id,name:id,status:'inactive',selectable:false,models:[],defaultKey:''};
      }
      const prefs=await preferences(host.data);
      const binding=summary(id,item.models.map(m=>m.key),item.selectable),adapter=compatible(id);
      if(binding)binding.refs=[...routes.get(id).refs];
      const latest=tx.last(scope(id));
      const {hidden,view}=modelVisibility(item,settings(),host.pickerName(item));
      const models=item.models.filter(m=>!hidden.has(m.baseId)).map(({key,label})=>({key,label}));
      let files=binding?.files,notice=adapter?.notice??'';
      if(adapter&&!files) {
        // An unsupported relay path must not block the native model picker.
        // Preview validates the path again before preparing any writes.
        try {files=await agentPaths(id,env);}
        catch(e) {if(!(e instanceof Notice))throw e;notice=e.message;}
      }
      return {...item,models,visibility:view,managedCount:menus.count(id)??null,defaults:agentPreferences(prefs,id),
        preferenceRevision:prefs?.revision,backup:latest?.time??null,binding,
        protocols:adapter?.protocols??[],notice,files:files??[]};
    });
  }
  async function visibilityEdit(params) {
    const item=await current(params.id,'visibility',params);
    if(item.readToken)return item;
    const latest=await ctx.readSettings()||{};
    return {values:modelVisibility(item,latest,host.pickerName(item)).update(params)};
  }
  async function current(id,phase,{readToken,...request}) {
    // Only the read-only inspection can run between calls. Resume the exact
    // request before preparing or committing anything, including on slow CLIs.
    const key=phase+':'+id+':'+hash(json(request));
    const result=await reads.run(key,readToken,async()=>({item:await host.selected(id,true),at:Date.now()}));
    if(result.readToken)return result;
    check(Date.now()-result.at<5000&&!(await host.disabled()).has(id),stale);
    return result.item;
  }
  function valid(item,mode,keys,retained=false) {
    if(mode==='bind') {
      check(compatible(item.id)&&(item.status==='unavailable'||item.status==='ready'&&
        (item.selectable||!item.models.length)),'此 Agent 暂不支持接入中转。');
    }
    if(mode==='defaults'||keys.length) {
      check(item.selectable&&item.status==='ready','该 Agent 不支持手动选择或当前不可用。');
      const rows=keys.map(key=>item.models.find(m=>m.key===key));
      check(rows.every(Boolean),stale);
      if(!retained)checkVisible(settings(),item.id,rows.map(m=>m.baseId));
    }
  }
  function validateRelay(route,keys) {
    const p=matches(route);
    check(p&&adapters[route.agent].protocols.includes(route.wireApi),'此中转供应商已失效，请重新接入。');
    const enabled=new Set(p.models.filter(m=>m.enabled).map(m=>m.id));
    for(const key of keys) {
      const ref=key.split('\x1f')[0],model=route.models[route.refs.indexOf(ref)];
      check(enabled.has(model)&&adapterRef(route.agent,p,model)===ref,'此中转模型已失效或停用。');
    }
  }
  async function preview(params) {
    pending=null;
    const {id,mode}=params;
    const prior=routes.get(id);
    check(['defaults','bind','detach'].includes(mode),'未知操作。');
    if(mode!=='defaults')menus.checkLegacy(id);
    if(mode==='detach')check(prior,'此 Agent 未接入中转。');
    const item=mode==='detach'?null:await current(id,'preview',params);
    if(item?.readToken)return item;
    const prefs=await preferences(host.data);
    check(prefs&&prefs.revision===params.preferenceRevision,stale);
    const defaults=agentPreferences(prefs,id);
    const changes=[],warnings=[],diff=[],choices={},restore={},keys=[];
    const refs=new Map(item?.models.map(m=>[m.key,m]));
    let route=null,deferred=false,retained=false;
    if(mode==='defaults') {
      record(params.defaults);
      for(const kind of types) {
        const key=params.defaults[kind];
        check(typeof key==='string','请指定默认模型。');
        if(key!==defaults[kind]&&key)keys.push(key);
        choices[kind]=key;
      }
      valid(item,mode,keys);
      if(prior)route=structuredClone(prior);
    } else {
      const files=await agentPaths(id,env);
      let p,selected=[];
      if(mode==='bind') {
        valid(item,mode,[]);
        const source=providers().find(p=>p.id===params.provider);
        const {wireApi=source?.wireApi}=params;
        check(source?.enabled&&!source.requiresOpenaiAuth && providerProtocols(source).includes(wireApi) &&
          adapters[id].protocols.includes(wireApi),'请选择协议兼容且已启用的供应商。');
        p={...source,wireApi};
        check(Array.isArray(params.models)&&params.models.length&&params.models.length<=1000,'请至少选择一个模型。');
        const ids=new Set(params.models);
        selected=p.models.filter(m=>m.enabled && ids.has(m.id)).sort((a,b)=>a.sort-b.sort);
        check(selected.length===params.models.length&&ids.has(params.model),'所选模型有重复、已停用或不包含默认模型。');
        check(['both','newThread','delegation','catalog'].includes(params.use),'请选择默认模型使用范围。');
        check(!selected.some(m=>['__proto__','constructor','prototype'].includes(m.id)),'该模型 ID 不能安全写入客户端配置。');
        const same=prior?.wireApi===wireApi&&matches(prior)===source;
        route={version:1,agent:id,provider:p.id,instance:p.instance,baseUrl:p.baseUrl,wireApi:p.wireApi,files,
          models:selected.map(m=>m.id),model:params.model,refs:selected.map(m=>adapterRef(id,p,m.id)),
          port:await listen(),token:same?prior.token:randomUUID()+randomUUID(),original:structuredClone(prior?.original??{})};
        if(params.use!=='catalog') {
          const target=adapterRef(id,p,params.model);
          if(item.status==='ready'&&item.selectable&&refs.has(target)) {
            for(const kind of types)if(params.use==='both'||params.use===kind)choices[kind]=target;
            keys.push(target);
            retained=Object.keys(choices).every(kind=>choices[kind]===defaults[kind]);
            valid(item,mode,keys,retained);
          } else {
            deferred=true;
            warnings.push('Agent 尚未列出目标模型或仍需登录，本次仅登记线路，不设置新的 Host 默认模型。请刷新 Agent 后再选择默认模型。');
          }
        }
        diff.push('接入 '+p.name+' · '+protocols[p.wireApi],p.baseUrl,'线路模型  '+route.model,'允许模型  '+route.models.join('、'));
        if(adapters[id].notice)warnings.push(adapters[id].notice);
        warnings.push('客户端只保存本机访问令牌。请保持插件启用，重启对应客户端或宿主后刷新 Agent 核对。');
      } else diff.push('移除 '+id+' 的本机线路，撤销该线路的访问令牌。');
      changes.push(...await adapterEdits(id,files,prior,route,p,selected,env));
    }
    if(prior||route) {
      // Keep each use's snapshot across relay-to-relay switches. A later
      // switch from a native model starts a new takeover for that use.
      for(const kind of types) {
        const old=defaults[kind],next=choices[kind]??old;
        if(onRoute(route,next)) {
          if(!onRoute(prior,old)) {
            const row=prefs.values[kind]?.byHarness[id];
            route.original[kind]=row?{...(row.model&&{model:row.model}),
              ...(row.thinkingOptionId&&{thinkingOptionId:row.thinkingOptionId})}:null;
          }
        } else {
          if(choices[kind]===undefined&&onRoute(prior,old)) {
            // A user can also select the relay in Host after a catalog-only
            // install. Removing it must not leave that model as a default.
            restore[kind]=prior.original[kind]??null;
            choices[kind]=refKey(restore[kind]?.model);
          }
          if(route)delete route.original[kind];
        }
      }
      const relayKeys=keys.filter(key=>onRoute(route,key));
      if(relayKeys.length) {
        validateRelay(route,relayKeys);
        check(bridge.port()===route.port,'本机中转端口不可用。');
      }
      const file=stateFile(dir,id),before=await read(file);
      check((prior?json(prior):null)===before,stale);
      changes.push({file,before,after:route?json(route):null});
    }
    const prefsPlan=updateDefaults(prefs,id,choices,key=>refs.get(key),restore);
    changes.push(prefsPlan.edit);
    diff.push(...prefsPlan.diff);
    const changed=changes.some(e=>e.before!==e.after);
    const token=randomUUID();
    if(changed)pending={id,mode,keys,retained,token,route,changes,expires:Date.now()+300000,db:snapshotDb()};
    return {changed,token,diff,warnings,deferred,files:changes.filter(e=>e.before!==e.after&&e.file!==stateFile(dir,id)).map(e=>e.file)};
  }
  async function apply(params) {
    const {token}=params;
    const plan=pending;
    check(plan && token===plan.token && Date.now()<=plan.expires,'预览已失效，请重新预览。');
    const {id,mode,route,keys,changes}=plan;
    const item=mode==='detach'?null:await current(id,'apply',params);
    if(item?.readToken)return item;
    pending=null;
    if(mode!=='defaults')menus.checkLegacy(id);
    if(item)valid(item,mode,keys,plan.retained);
    const relayKeys=mode==='bind'?route.refs:keys.filter(key=>onRoute(route,key));
    if(relayKeys.length) {
      validateRelay(route,relayKeys);
      check(bridge.port()===route.port,stale);
    }
    await tx.commit(scope(id),changes,[plan.db]);
    if(route)routes.set(id,route);
    if(mode==='detach')routes.delete(id);
    invalidate();await release();
    return mode==='defaults'?{ok:true}:menus.publish(id);
  }
  async function checkRestoredRoute(route,edits,guards) {
    const {agent:id,models,refs,token,port}=route;
    validateRelay(route,refs);
    check(models.includes(route.model)&&new Set(refs).size===models.length&&new Set(models).size===models.length,
      '备份的中转模型不完整。');
    check(!providers().some(p=>p.bridgeToken===token)&&
      ![...routes.values()].some(r=>r.agent!==id&&r.token===token),'备份的中转令牌冲突。');
    const files=await agentPaths(id,env);
    check(json(files)===json(route.files),'Agent 配置目录已更改，已停止恢复。');
    // A preference-only transaction can leave native files out of the backup.
    // Check the projected contents and guard untouched files until commit.
    const contents=[];
    for(const file of files) {
      const edit=edits.find(e=>e.file===file);
      if(edit)contents.push(edit.after);
      else {
        const before=await read(file);
        guards.push({file,before});
        contents.push(before);
      }
    }
    check(contents[0]?.includes('http://127.0.0.1:'+port+'/agent/'+id)&&contents.at(-1)?.includes(token),
      '备份的中转地址或令牌与客户端配置不一致，已停止恢复。');
  }
  async function restore({id,time}) {
    check(typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(id),'Agent 不可用。');
    menus.checkLegacy(id);
    pending=null;
    const edits=await tx.restoreEdits(scope(id),time,restorePreferences(host.data));
    const file=stateFile(dir,id),state=edits.find(e=>e.file===file);
    const prior=routes.get(id),guards=[snapshotDb()];
    const route=state?parseRoute(state.after,id):prior;
    if(state)check(state.before===(prior?json(prior):null),stale);
    else if(prior)guards.push({file,before:json(prior)});
    if(route)await checkRestoredRoute(route,edits,guards);
    if(prior) {
      const prefs=await preferences(host.data);
      if(!edits.some(e=>e.file===prefs.file)) {
        check(Object.values(agentPreferences(prefs,id)).every(key=>!onRoute(prior,key)||onRoute(route,key)),
          'Host 默认模型仍在使用此中转，请先更换后再恢复。');
        guards.push({file:prefs.file,before:prefs.before});
      }
    }
    const wasListening=bridge.port();
    try {
      if(route)check(await listen(route.port)===route.port,'备份的中转端口不可用。');
      await tx.commit(scope(id),edits,guards);
    } catch(e) {
      if(!wasListening)await bridge.close();
      throw e;
    }
    if(route)routes.set(id,route);else routes.delete(id);
    invalidate();await release();
    return menus.publish(id);
  }
  return {list,get,visibilityEdit,preview,apply,restore,invalidate(){pending=null;},close(){reads.close();pending=null;}};
}
