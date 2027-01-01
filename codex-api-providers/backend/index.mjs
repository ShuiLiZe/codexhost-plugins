import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {stat} from 'node:fs/promises';
import {check,Notice,record,publicProvider,validate,inCodex,usesBridge,providerProtocols} from '../shared/providers.mjs';
import {transactions,read,parse,json,hash} from './files.mjs';
import {configManager} from './config.mjs';
import {activeModels} from './multi.mjs';
import {testConnection,discover} from './network.mjs';
import {chatBridge} from './chat.mjs';
import {relayHealth} from './relay-health.mjs';
import {agents,loadRoutes} from './agents.mjs';
import {dshManager} from './dsh.mjs';
import {pickerData,dshId} from './picker-data.mjs';
import {listRemovedModels} from './recover.mjs';
import {checkVisible} from './visibility.mjs';

const message = e => {
  if (e instanceof Notice) return e.message;
  if (['EPERM','EACCES','EBUSY'].includes(e?.code)) return '文件被占用或无权限，请检查目录后重试。';
  if (e?.code==='ENOSPC') return '磁盘空间不足，已停止写入。';
  return '操作失败，请检查文件格式、目录权限和宿主设置。';
};
function local(p,prior) {
  const same=prior?.baseUrl===p.baseUrl && prior?.wireApi===p.wireApi;
  return {...p,instance:same?(prior.instance??hash(JSON.stringify([p.id,p.baseUrl,p.wireApi]))):randomUUID(),
    bridgeToken:usesBridge(p)?(same&&inCodex(prior)===inCodex(p)&&prior.bridgeToken||randomUUID()+randomUUID()):''};
}
function expose({bridgeToken,instance,...p}) { return publicProvider(p); }
export async function activate(ctx,{cli,env}={}) {
  const dir=ctx.dataDir;
  const dbPath=path.join(dir,'providers.json');
  const tx=await transactions(dir);
  const stop=new AbortController();
  // Host 0.71 may launch the backend with a reduced environment.
  const portable=path.resolve(dir,'..','..','..','codex-home');
  const isPortable=path.basename(path.resolve(dir,'..','..')).toLowerCase()==='data' &&
    (await stat(path.join(portable,'config.toml')).catch(()=>null))?.isFile();
  const fallback=process.env.CODEX_HOME || (isPortable ? portable : path.join(os.homedir(),'.codex'));
  const resolveHome=value=>{
    check(typeof value==='string' && (!value || (path.isAbsolute(value) && !/[\x00-\x1f]/.test(value))),
      'Codex Home 必须是宿主机上的绝对路径。');
    const resolved=path.resolve(value||fallback);
    check(resolved!==path.parse(resolved).root && resolved!==path.resolve(dir),'请选择独立的 Codex Home 文件夹。');
    return resolved;
  };
  let settings=await ctx.readSettings() || {};
  let home=resolveHome(settings.codexHome??'');
  let raw=await read(dbPath);
  const data=parse(raw??'{"providers":[]}','供应商数据');
  check(Array.isArray(data.providers),'供应商数据无效。');
  let list=data.providers.map(p=>local(validate(p),p));
  let chatPort=data.chatPort??0;
  const routes=await loadRoutes(dir);
  const bridge=chatBridge(()=>list,stop.signal,id=>routes.get(id)??dsh.resolve(id),()=>config.binding(),
    (provider,id,requested)=>config.allows(provider,id,requested));
  const needed=rows=>config.binding()||routes.size||dsh.port()||rows.some(p=>inCodex(p)&&usesBridge(p));
  const listen=async wanted=>{
    const current=routes.values().next().value?.port??config.binding()?.port??dsh.port()??chatPort;
    if(wanted!==undefined) {
      check((!bridge.port()||bridge.port()===wanted)&&(!needed(list)||!current||current===wanted),
        '备份端口与本机正在使用的中转端口不一致，已停止恢复。');
    }
    return bridge.listen(wanted??current);
  };
  const release=async()=>{if(!needed(list))await bridge.close();};
  const snapshotDb=()=>({file:dbPath,before:raw});
  const config=configManager({dir,tx,home:()=>home,providers:()=>list,port:bridge.port,snapshotDb,listen,release,
    checkHostDefault:model=>checkVisible(settings,'codex',[model])});
  const dsh=await dshManager({ctx,env,tx,providers:()=>list,snapshotDb,routes,bridge,listen,release,
    invalidate(){config.invalidate();manager.invalidate();}});
  const menus=pickerData({ctx,config,dsh,routes,providers:()=>list,settings:()=>settings,
    async write(values){await ctx.writeSettings(values);settings=values;}});
  // An unreadable Codex file must not prevent managing other Agents.
  await config.initialize().catch(()=>{});
  if (needed(list)) await listen().catch(()=>{});
  const manager=agents({ctx,stop:stop.signal,cli,env,tx,settings:()=>settings,providers:()=>list,bridge,listen,release,routes,snapshotDb,
    menus,invalidate(){config.invalidate();dsh.invalidate();},filterCodex:config.filterModels});
  // Upgrades can start with an existing catalog but no menu projection.
  // Preserve any old menu preferences until the user confirms their choice.
  await menus.refresh(...(config.picker()?['codex']:[]),...menus.managed());
  const health=await relayHealth(dir,bridge);
  const revision=()=>hash(raw)??'empty';
  function result() {
    const bindings=[...routes.values()].map(r=>({agent:r.agent,provider:r.provider,wireApi:r.wireApi,models:r.models}));
    bindings.push(...dsh.bindings());
    const multi=config.binding();
    if(multi) {
      const active=activeModels(multi,list),codex=new Map();
      for(const {slug,provider,wireApi,model} of multi.routes)if(active.has(slug)) {
        if(!codex.has(provider))codex.set(provider,{agent:'codex',provider,wireApi,models:[]});
        codex.get(provider).models.push(model);
      }
      bindings.push(...codex.values());
    }
    return {revision:revision(),providers:list.map(expose),multi:config.summary(),bindings};
  }
  const get=id=>{
    const found=list.find(p=>p.id===id);
    check(found,'供应商不存在，请刷新。');
    return found;
  };
  function fresh(params) {
    check(params.revision===revision(),'其他页面已更新供应商，请刷新后重试。');
  }
  async function persist(next) {
    check(next.length<=100 && new Set(next.map(p=>p.id)).size===next.length,'ID 重复或超过 100 家供应商。');
    for(const p of next) {
      if (p.apiKey && p.apiKey.length>=6) check(!JSON.stringify(next.map(expose)).includes(p.apiKey),'密钥不能出现在公开字段中。');
    }
    const was=bridge.port();
    let nextPort=chatPort;
    try {
      if (needed(next)) nextPort=await listen();
      const after=json({version:1,chatPort:nextPort,providers:next});
      check(Buffer.byteLength(after)<850000,'配置总量过大，请减少模型或供应商数量。');
      await tx.commit('providers',[{file:dbPath,before:raw,after}]);
      list=next;raw=after;chatPort=nextPort;config.invalidate();manager.invalidate();dsh.invalidate();
    } catch(e) { if (!was) await bridge.close(); throw e; }
    await release();
    const {menuWarning}=await menus.refresh('codex',...menus.managed());
    return {...result(),...(menuWarning&&{menuWarning})};
  }
  function imported(payload) {
    check(payload?.version===1 && Array.isArray(payload.providers) && payload.providers.length<=100,
      '请选择版本 1 的供应商 JSON 文件，最多 100 项。');
    const rows=payload.providers.map(item=>{
      const prior=list.find(p=>p.id===item?.id);
      return local(validate(item,prior,true),prior);
    });
    check(new Set(rows.map(p=>p.id)).size===rows.length,'导入文件含重复 ID。');
    return rows;
  }
  const methods={
    ping:()=>({pid:process.pid,ok:true}),
    getRelayHealth:health.snapshot,
    listProviders:result,
    listRemovedModels:params=>{fresh(params);return listRemovedModels(tx,dbPath,params);},
    getSettings:()=>({codexHome:settings.codexHome??'',effectiveHome:home,defaultHome:fallback}),
    async saveSettings(params) {
      const value=params.codexHome?.trim()??'';
      const next=resolveHome(value);
      if(next!==home)await config.checkHome(next);
      check((await stat(next).catch(()=>null))?.isDirectory(),'Codex Home 目录不存在或不可访问。');
      const current=await ctx.readSettings()||{};
      const file=path.join(dir,'settings.previous.json');
      await tx.commit('preferences',[{file,before:await read(file),after:json({codexHome:current.codexHome??''})}]);
      const updated={...current,codexHome:value};
      try {await ctx.writeSettings(updated);}
      catch (e) {await Promise.resolve(ctx.writeSettings({...current,codexHome:current.codexHome??''})).catch(()=>{});throw e;}
      const moved=home!==next;
      settings=updated;home=next;config.invalidate();manager.invalidate();dsh.invalidate();
      if(moved) {
        await config.initialize().catch(()=>{});
        await menus.refresh('codex');
      }
      return methods.getSettings();
    },
    async saveProvider(params) {
      fresh(params);
      const input=record(params.provider);
      const prior=params.edit ? get(input.id) : undefined;
      check(prior || !list.some(p=>p.id===input.id),'ID 已存在，请换一个。');
      const item=local(validate(input,prior),prior);
      return persist(prior?list.map(p=>p===prior?item:p):[...list,item]);
    },
    async deleteProvider(params) {
      fresh(params);const item=get(params.id);
      return persist(list.filter(p=>p!==item));
    },
    async duplicateProvider(params) {
      fresh(params);
      const p=get(params.id);
      let n=1,id;
      do { id=p.id.slice(0,48).replace(/[._-]+$/,'')+'-copy'+(n===1?'':n); n++; } while (list.some(item=>item.id===id));
      const copy=local(validate({...p,id,name:p.name.slice(0,75)+' 副本',enabled:false}));
      return {...await persist([...list,copy]),id};
    },
    fetchModels:async params=>({models:await discover(get(params.id),stop.signal)}),
    testConnection:params=>{
      const p=get(params.id);
      const {wireApi=p.wireApi}=params;
      check(providerProtocols(p).includes(wireApi),'供应商未启用此协议，请先保存供应商。');
      return testConnection({...p,wireApi},params,stop.signal);
    },
    getConfig:config.info,
    getCatalog:config.catalog,
    getConfigPreview:params=>{fresh(params);manager.invalidate();dsh.invalidate();return config.preview(params);},
    async applyConfig(params){await config.apply(params);return menus.publish('codex');},
    async restoreBackup(params){await config.restore(params);return menus.publish('codex');},
    getDshModels:dsh.get,
    previewDshModels:params=>{config.invalidate();manager.invalidate();return dsh.preview(params);},
    async applyDshModels(params){await dsh.apply(params);return menus.publish(dshId);},
    async restoreDshModels(params){await dsh.restore(params);return menus.publish(dshId);},
    listAgents:manager.list,
    async getAgent(params) {
      const item=await manager.get(params);
      const multi=config.binding();
      if(params.id==='codex'&&multi&&!item.readToken) {
        const ids=new Set(item.visibility.models.map(m=>m.id));
        item.multi={count:multi.routes.length,listed:multi.routes.filter(r=>ids.has(r.slug)).length};
      }
      return item;
    },
    async saveModelVisibility(params) {
      const edit=await manager.visibilityEdit(params);
      if(edit.readToken)return edit;
      await ctx.writeSettings(edit.values);
      settings=edit.values;
      return {ok:true};
    },
    getAgentPreview:params=>{fresh(params);config.invalidate();dsh.invalidate();return manager.preview(params);},
    applyAgent:manager.apply,
    restoreAgent:manager.restore,
    exportProviders:()=>({version:1,providers:list.map(({apiKey,bridgeToken,instance,...p})=>p)}),
    inspectImport:({payload})=>{
      const rows=imported(payload);
      return {count:rows.length,conflicts:rows.filter(p=>list.some(x=>p.id===x.id)).map(p=>p.id)};
    },
    async importProviders(params) {
      fresh(params);
      const rows=imported(params.payload);
      const next=[...list];
      let added=0,overwritten=0,skipped=0;
      for (const item of rows) {
        const i=next.findIndex(p=>p.id===item.id);
        if (i<0) {next.push(item);added++;continue;}
        const action=params.choices?.[item.id];
        check(['overwrite','skip'].includes(action),'请为每个冲突选择覆盖或跳过。');
        if (action==='skip') skipped++;
        else {next[i]=item;overwritten++;}
      }
      return {...await persist(next),added,overwritten,skipped};
    }
  };
  let queue=Promise.resolve();
  const active=new Set();
  const run=async(fn,params)=>{
    try {
      check(!stop.signal.aborted,'扩展已停用。');
      return await fn(record(params??{}));
    } catch(e) {
      // Host 0.71 replaces rejected calls with a generic IPC error. The page
      // opts in to receiving only our sanitized, user-facing explanations.
      if(params?.pageErrors===true)return {failure:message(e)};
      throw new Error(message(e));
    }
  };
  for (const [name,fn] of Object.entries(methods)) {
    ctx.handle(name,params=>{
      const net=['testConnection','fetchModels','listAgents','getAgent'].includes(name);
      const job=net?run(fn,params):queue.then(()=>run(fn,params));
      if (!net) queue=job.catch(()=>{});
      active.add(job);
      job.then(()=>active.delete(job),()=>active.delete(job));
      return job;
    });
  }
  return async()=>{
    stop.abort();
    await Promise.allSettled([...active]);
    await bridge.close();
    await health.close();
    config.invalidate();dsh.invalidate();manager.close();list=[];raw=null;
  };
}
