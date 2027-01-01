import path from 'node:path';
import os from 'node:os';
import {mkdir,stat,realpath} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {Notice,check,modelId} from '../shared/providers.mjs';
import {hash} from './files.mjs';
import {challenges,runRound,parallelRound} from './engine.mjs';
import {simultaneous} from '../shared/work.mjs';

const file=async f=>(await stat(f).catch(()=>null))?.isFile();
const unavailable='未找到 Codex CLI，请检查宿主机上的 Codex 安装与 PATH。';
export async function locate(dir) {
  const root=path.resolve(dir,'../../..');
  const portable=path.join(root,'codex-home');
  const home=process.env.CODEX_HOME||((await file(path.join(portable,'config.toml')))?portable:path.join(os.homedir(),'.codex'));
  const win=process.platform==='win32',exe=win?'codex.exe':'codex';
  const triple={win32:'pc-windows-msvc',linux:'unknown-linux-musl',darwin:'apple-darwin'}[process.platform];
  const arch=process.arch==='arm64'?'aarch64':'x86_64';
  const dirs=[...(process.env.PATH||'').split(path.delimiter),path.join(root,'npm-global')];
  if(win&&process.env.APPDATA)dirs.push(path.join(process.env.APPDATA,'npm'));
  if(!win)dirs.push('/opt/homebrew/bin','/usr/local/bin','/usr/bin');
  for (const base of new Set(dirs.filter(p=>path.isAbsolute(p)))) {
    const binary=path.join(base,exe);
    if(await file(binary))return {binary,home};
    const pkg=path.join(base,'node_modules','@openai','codex');
    const bundle=path.join(pkg,'node_modules','@openai','codex-'+process.platform+'-'+process.arch);
    for(const p of [bundle,pkg])for(const sub of ['bin','codex']) {
      const alt=path.join(p,'vendor',arch+'-'+triple,sub,exe);
      if(await file(alt))return {binary:alt,home};
    }
  }
  throw new Notice(unavailable);
}

function failure(error,fallback) {
  const msg=String(error?.message??'');
  if(/\b401\b|not logged in|unauthorized|auth required/i.test(msg))return new Notice('Codex 当前账号未登录或授权已过期，请在宿主中检查登录。');
  if(/\b403\b|permission denied|forbidden/i.test(msg))return new Notice('当前 Codex 线路拒绝该模型请求（403）。');
  if(/\b429\b|quota|usage limit|rate limit/i.test(msg))return new Notice('Codex 额度不足或当前请求受限。');
  if(/\b404\b|model.*(unavailable|not found|not supported)/i.test(msg))return new Notice('当前 Codex 线路不支持该模型。');
  return new Notice(fallback);
}

// Only speak the native stdio protocol. The client never asks for credentials,
// supplies a custom endpoint or sends a tool approval to the server.
async function session(dir,location,signal,fn,inspectHooks=false) {
  const {home,binary}=await location(dir);
  const cwd=path.join(dir,'probe');
  await mkdir(cwd,{recursive:true,mode:0o700});
  signal.throwIfAborted();
  const child=spawn(binary,['app-server','--stdio','-c','analytics.enabled=false','-c','check_for_update_on_startup=false',
    ...(inspectHooks?[]:['-c','features.hooks=false']),'-c','web_search="disabled"'],{
    cwd,env:{...process.env,CODEX_HOME:home},windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
  let seq=0,listener,dead;
  const pending=new Map();
  const fatal=err=>{
    dead??=err;
    for(const {reject} of pending.values())reject(dead);
    pending.clear();
    listener?.fail(dead);
  };
  const abort=()=>fatal(new Notice('原生检测已取消。'));
  const exit=new Promise(r=>child.once('close',()=>{fatal(new Notice('Codex CLI 已退出，请检查版本、登录或配置。'));r();}));
  child.on('error',()=>fatal(new Notice(unavailable)));
  child.stdin.on('error',()=>fatal(new Notice('与 Codex CLI 的连接已关闭。')));
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
  const send=p=>child.stdin.write(JSON.stringify(p)+'\n');
  lines.on('line',line=>{
    if(dead)return;
    let p;
    try {p=JSON.parse(line);}catch{return;}
    if(!p||typeof p!=='object')return;
    if(p.method&&p.id!=null) {
      send({id:p.id,error:{code:-32601,message:'No client tools available'}});
      fatal(new Notice('Codex 请求了额外操作，本轮已停止。'));return;
    }
    if(p.id!=null) {
      const op=pending.get(p.id);
      if(!op)return;
      pending.delete(p.id);
      if(p.error)op.reject(failure(p.error,op.message));
      else op.resolve(p.result);
    } else listener?.on(p.method,p.params??{});
  });
  signal.addEventListener('abort',abort,{once:true});
  const rpc=(method,params,message,ms=16000)=>new Promise((resolve,reject)=>{
    if(dead)return reject(dead);
    const id=++seq;
    const timer=setTimeout(()=>fatal(new Notice('Codex CLI 响应超时，请检查本机服务。')),ms);
    pending.set(id,{message,resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
    send({method,id,params});
  });
  async function query(t,c) {
    const start=Date.now();
    const setup=await rpc('thread/start',{cwd,model:t.model,modelProvider:t.provider,allowProviderModelFallback:false,
      ephemeral:true,isolatedDynamicTools:true,dynamicTools:[],environments:[],approvalPolicy:'never',sandbox:'read-only',
      baseInstructions:'Follow the numeric sampling request.',developerInstructions:'Return only the requested integers. Do not use any tools.'},
      '无法建立隔离的 Codex 采样，请检查 CLI 版本和模型设置。');
    check(setup?.isolatedDynamicTools===true&&setup.thread?.ephemeral===true,'当前 CLI 未确认无工具临时模式，已停止检测。');
    check(setup.model===t.model&&setup.modelProvider===t.provider,'Codex 替换了请求的模型或供应商，已停止检测。');
    const threadId=setup.thread.id;
    let text='',tokens=0,timeout;
    try {
      await new Promise((resolve,reject)=>{
        const seconds=t.timeout??120;
        timeout=setTimeout(()=>reject(new Notice('单组 Codex 采样超过 '+seconds+' 秒，已停止本轮。')),seconds*1000);
        listener={fail:reject,on(method,p){
          if(p.threadId!==threadId)return;
          if(method==='model/rerouted')reject(new Notice('模型被重新路由，本轮不判定。'));
          if(method==='thread/tokenUsage/updated')tokens=p.tokenUsage?.total?.totalTokens||0;
          if(method==='item/completed'&&p.item?.type==='agentMessage')text=p.item.text;
          if(method==='turn/completed'){
            if(p.turn?.status!=='completed')return reject(failure(p.turn?.error,'Codex 请求失败，请检查线路、账号与模型权限。'));
            resolve();
          }
        }};
        rpc('turn/start',{threadId,input:[{type:'text',text:c.prompt,text_elements:[]}],environments:[]},
          'Codex 拒绝采样请求，请检查模型权限。').catch(reject);
      });
      check(typeof text==='string'&&text.length>0&&text.length<100000,'Codex 未返回有效的文本样本。');
      return {text,prompt:c.prompt,tokens:Number.isSafeInteger(tokens)?tokens:0,expected_count:c.expected_count,ms:Date.now()-start};
    } finally {clearTimeout(timeout);listener=null;}
  }
  try {
    await rpc('initialize',{clientInfo:{name:'codex_model_guard',title:'Codex Model Guard',version:'0.0.10'},
      capabilities:{experimentalApi:true}},'当前 Codex CLI 不支持原生模型检测。');
    send({method:'initialized'});
    return await fn({rpc,query});
  } finally {
    signal.removeEventListener('abort',abort);
    lines.close();child.stdin.end();
    const timeout=setTimeout(()=>{if(child.exitCode===null)child.kill();},signal.aborted?50:1000);
    await exit;clearTimeout(timeout);
  }
}

async function catalog({rpc}) {
  const result=await rpc('modelProvider/list',{},'读取 Codex 当前供应商失败，请升级 CLI 或检查配置。');
  const provider=result?.defaultProviderId;
  const active=result?.data?.find(x=>x.id===provider);
  check(typeof provider==='string'&&provider.length>0&&provider.length<=180&&active,'Codex 没有可用的默认供应商。');
  const binding=hash(JSON.stringify([provider,active.baseUrl??'']));
  const rows=new Map();
  let cursor;
  do {
    const page=await rpc('model/list',{includeHidden:false,limit:200,cursor},'无法读取当前 Codex 模型目录。');
    check(Array.isArray(page?.data),'当前 Codex 模型目录不可用。');
    for(const row of page.data){
      if(row.hidden)continue;
      let id;
      try{id=modelId(row.model??row.id);}catch{continue;}
      const label=typeof row.displayName==='string'?row.displayName.trim().slice(0,180):'';
      rows.set(id,{id,label:label||id,default:!!row.isDefault});
    }
    check(!page.nextCursor||page.nextCursor!==cursor&&rows.size<2000,'模型目录分页异常。');
    cursor=page.nextCursor;
  } while(cursor);
  return {provider,binding,models:[...rows.values()]};
}
export function native(dir,location=locate) {
  const controller=new AbortController();
  const run=(signal,fn)=>session(dir,location,AbortSignal.any([controller.signal,signal]),fn);
  async function hooks({rpc}){
    const result=await rpc('hooks/list',{cwds:[path.join(dir,'probe')]},'此 Codex CLI 无法检查钩子状态。');
    const entry=result?.data?.[0];
    check(Array.isArray(entry?.hooks)&&!entry.errors?.length,'Codex 无法加载钩子，请检查 hooks.json。');
    return entry.hooks;
  }
  return {
    close:()=>controller.abort(),
    home:async()=>(await location(dir)).home,
    hooks:async()=>session(dir,location,controller.signal,hooks,true),
    // Same operation as the interactive CLI's /hooks review for one command.
    // No client-provided paths, hash, scope or edits pass through to Codex.
    approveHook:async (file,reviewed,verify)=>session(dir,location,controller.signal,async api=>{
      const stale='Codex 钩子或配置在审核后发生变化，请重新检查。';
      // App-server expands Windows 8.3 user names. Compare physical paths.
      const actual=await realpath(file);
      const rows=await hooks(api);
      const hook=rows.find(h=>h.key===reviewed.key);
      check(hook&&hook.enabled&&hook.trustStatus==='untrusted'&&hook.source==='user'&&!hook.isManaged&&
        hook.handlerType==='command'&&hook.async===false&&hook.eventName==='userPromptSubmit'&&
        hook.sourcePath===reviewed.sourcePath&&hook.command===reviewed.command&&hook.currentHash===reviewed.currentHash,stale);
      const info=await api.rpc('config/read',{includeLayers:true,excludeOrigins:true},'无法核对 Codex 配置版本。');
      const layer=info.layers?.find(l=>l.name?.type==='user'&&!l.name.profile&&
        typeof l.name.file==='string'&&!path.relative(actual,l.name.file));
      check(layer?.version&&!layer.disabledReason&&!Object.hasOwn(layer.config?.hooks?.state??{},hook.key),stale);
      await verify();
      const result=await api.rpc('config/batchWrite',{
        edits:[{keyPath:'hooks.state',value:{[hook.key]:{trusted_hash:hook.currentHash}},mergeStrategy:'upsert'}],
        expectedVersion:layer.version,filePath:actual,reloadUserConfig:true
      },'Codex 拒绝保存授权，请检查配置是否变化，或在 /hooks 中授权。');
      check(result.status==='ok'&&typeof result.filePath==='string'&&!path.relative(actual,result.filePath),'Codex 授权被上层设置覆盖。');
    },true),
    list:(signal=controller.signal)=>run(signal,catalog),
    async probe(t,signal,progress,batch=challenges()) {
      const checked=(guard,fn)=>run(guard,async api=>{
        const current=await catalog(api);
        check(current.binding===t.binding&&current.provider===t.provider&&current.models.some(m=>m.id===t.model),
          'Codex 线路或模型目录已变化，未发送检测请求。请重新选择模型。');
        return fn(api);
      });
      if(simultaneous(t))return parallelRound(t,signal,progress,batch,(c,guard)=>checked(guard,api=>api.query(t,c)));
      return checked(signal,api=>runRound(t,signal,progress,batch,c=>api.query(t,c)));
    }
  };
}
