import path from 'node:path';
import {readFileSync} from 'node:fs';
import {realpath} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {check,record} from '../shared/providers.mjs';
import {isCodex} from '../shared/rules.mjs';
import {hash,read,parse,json} from './files.mjs';
import {approvalReceipt,isOnlyApproval,withdrawApproval} from './approval.mjs';

const program=readFileSync(new URL('./prompt-guard.mjs',import.meta.url),'utf8');
const key='UserPromptSubmit';
const changed='接入文件已变动，请核对 hooks.json 和扩展数据目录。未修改现有文件。';
function quote(p) {
  check(path.isAbsolute(p)&&/^[\p{L}\p{N} .:_/\\()~\-]+$/u.test(p),'当前路径包含不支持的命令字符，请更换安装目录。');
  return '"'+p.split(path.sep).join('/')+'"';
}
function hookCommand(script) {
  const exe=quote(process.execPath);
  // Codex on Windows uses PowerShell. A quoted path alone is a string expression.
  const run=process.platform!=='win32'?exe:/[ ()]/.test(exe)?'& '+exe:exe.slice(1,-1);
  return run+' '+quote(script);
}
const ids=tasks=>json([...new Set(tasks.filter(t=>isCodex(t)&&t.blocked).map(t=>t.model))].sort());
const entry=command=>({hooks:[{type:'command',command,timeout:4}]});
export function protection(dir,client,tx) {
  const script=path.join(dir,'prompt-guard.mjs');
  const list=path.join(dir,'blocked-models.json');
  const reviews=new Map();
  const stale='审核内容已改变或已过期，请点「检查状态」重新核对。';
  async function inspect(db,verify=true) {
    check(client.home&&client.hooks,'当前 Codex 客户端不支持防护钩子。');
    const home=await client.home();
    check(path.isAbsolute(home)&&(!db.hook||db.hook.home===home),'Codex Home 已变化，请切回原目录管理防护。');
    const file=path.join(home,'hooks.json');
    const command=db.hook?.command??hookCommand(script);
    const [before,body,models]=await Promise.all([read(file),read(script),read(list)]);
    const cfg=before===null?{}:record(parse(before,'hooks.json'));
    if(Object.hasOwn(cfg,'hooks'))record(cfg.hooks);
    const groups=Object.hasOwn(cfg.hooks??{},key)?cfg.hooks[key]:[];
    check(Array.isArray(groups),'UserPromptSubmit 格式异常，请核对 hooks.json。');
    const own=entry(command);
    const installed=!!db.hook;
    const same=groups.filter(g=>isDeepStrictEqual(g,own)).length;
    check(installed?same===1&&body===program&&models===ids(db.tasks):
      !same&&body===null&&models===null&&!groups.some(g=>g?.hooks?.some?.(h=>h.command===command)),changed);
    let candidate,ready=false,reason='尚未接入。确认后仅添加一个本机 UserPromptSubmit 钩子。';
    let state=installed?'unavailable':'disconnected';
    if(installed&&verify) {
      try {
        const rows=await client.hooks();
        const source=await realpath(file);
        const matches=[];
        for(const h of rows){
          if(h.eventName==='userPromptSubmit'&&h.command===command&&h.handlerType==='command'&&
            !h.async&&h.source==='user'&&path.relative(source,await realpath(h.sourcePath))==='')matches.push(h);
        }
        const hook=matches.length===1?matches[0]:null;
        ready=!!hook?.enabled&&['trusted','managed'].includes(hook.trustStatus)&&command===hookCommand(script);
        state=ready?'ready':!hook?'unavailable':!hook.enabled?'disabled':'review';
        reason=ready?'Codex 已加载并信任此钩子。':!hook?'Codex 未加载唯一匹配的钩子，请检查版本与钩子设置。':
          !hook.enabled?'钩子已停用。请在 /hooks 中启用。':'尚未信任。请在同一 Codex Home 的 /hooks 中核对并信任此命令。';
        if(state==='review'&&hook.trustStatus==='untrusted'&&typeof client.approveHook==='function'&&
          !hook.isManaged&&!hook.pluginId&&!hook.environmentId&&hook.async===false&&hook.matcher==null&&
          hook.timeoutSec===4&&command===hookCommand(script)&&typeof hook.sourcePath==='string'&&
          hook.key===hook.sourcePath+':user_prompt_submit:'+
            groups.findIndex(g=>isDeepStrictEqual(g,own))+':0'){
          const config=path.join(home,'config.toml');
          const before=await read(config);
          if(before!==null){
            const receipt=approvalReceipt(before,hook);
            candidate={config,before,receipt,hook};
            reason='已接入，等待你核对并信任下方命令。';
          }
        }
      } catch {reason='无法在页面验证此授权，请在 Codex 的 /hooks 中核对后重新检查。';}
    }
    const digest=hash(JSON.stringify([file,command,hash(before),hash(body),hash(models),installed,hash(program)]));
    const preview={installed,ready,reason,state,digest,file,command,count:groups.length,script:program};
    return {preview,home,cfg,groups,own,candidate,guards:[{file,before},{file:script,before:body},{file:list,before:models}]};
  }
  const fingerprint=({preview,candidate:c})=>hash(json([preview.digest,c.config,hash(c.before),c.receipt]));
  async function preview(db,review=false) {
    const info=await inspect(db);
    if(review&&info.candidate){
      const time=Date.now();
      for(const [id,v] of reviews)if(v.until<time)reviews.delete(id);
      while(reviews.size>=12)reviews.delete(reviews.keys().next().value);
      const id=randomUUID();
      reviews.set(id,{until:time+300000,signature:fingerprint(info)});
      info.preview.review={id,config:info.candidate.config};
    }
    return info.preview;
  }
  async function authorize(db,p) {
    check(db.hook&&p.consent===true&&p.action==='trust-this-command'&&typeof p.reviewId==='string',
      '请先审核并确认仅信任守卫命令。');
    const proof=reviews.get(p.reviewId);
    reviews.delete(p.reviewId);
    check(proof&&proof.until>=Date.now(),stale);
    const info=await inspect(db);
    const {candidate:c,guards}=info;
    check(c&&proof.signature===fingerprint(info)&&p.command===info.preview.command,stale);
    const receipt={...c.receipt,id:randomUUID()};
    const config={file:c.config,before:c.before,approval:receipt};
    const verifyFiles=async()=>{
      for(const f of [...guards,config])check(await read(f.file)===f.before,stale);
    };
    config.apply=()=>client.approveHook(c.config,c.hook,verifyFiles);
    const verify=async()=>{
      for(const f of guards)check(await read(f.file)===f.before,stale);
      const {preview}=await inspect(db);
      check(preview.ready,'Codex 未确认信任，已取消本次授权。请在 /hooks 核对。');
    };
    return {config,guards,verify,hook:{...db.hook,approval:receipt}};
  }
  async function requireReady(db) {
    check(db.hook,'请先接入 Codex 防护并审核守卫命令。');
    const {preview:p,guards}=await inspect(db);
    check(p.ready,p.reason);
    return guards.slice(0,2);
  }
  async function plan(db,p) {
    check(p.consent===true&&typeof p.install==='boolean'&&p.install===!db.hook,'请明确确认接入或解除防护。');
    const {preview:view,home,cfg,groups,own,guards:[config,code,data]}=await inspect(db,false);
    check(p.digest===view.digest,'预览已变化，请重新打开接入窗口。');
    if(p.install) {
      const hook={home,command:view.command,created:config.before===null,original:hash(config.before),
        hadHooks:!!cfg.hooks,hadEvent:Object.hasOwn(cfg.hooks??{},key)};
      cfg.hooks??={};
      cfg.hooks[key]=[...groups,own];
      return {hook,changes:[{...code,after:program},{...data,after:ids(db.tasks)},{...config,after:json(cfg)}]};
    }
    check(!db.tasks.some(t=>isCodex(t)&&(t.autoBlock||t.blocked)),'请先恢复已禁用的 Codex 模型并关闭它们的自动禁用。');
    const keep=groups.filter(g=>!isDeepStrictEqual(g,own));
    if(keep.length||db.hook.hadEvent)cfg.hooks[key]=keep;
    else delete cfg.hooks[key];
    if(!Object.keys(cfg.hooks).length&&!db.hook.hadHooks)delete cfg.hooks;
    let after=!Object.keys(cfg).length&&db.hook.created?null:json(cfg);
    if(db.hook.original){
      const original=tx.last('hook-connect');
      const slot=original?.items.findIndex(i=>i.file===config.file&&i.before===db.hook.original&&i.after===hash(config.before))??-1;
      if(slot>=0){
        const saved=await read(path.join(original.folder,slot+'.bak'));
        if(saved!==null&&hash(saved)===db.hook.original&&isDeepStrictEqual(parse(saved,'钩子备份'),cfg))after=saved;
      }
    }
    const changes=[{...config,after},{...data,after:null},{...code,after:null}];
    // Only remove approvals created in this interface. A preexisting /hooks
    // decision belongs to Codex and is never overwritten or withdrawn here.
    const receipt=db.hook.approval;
    if(receipt){
      const file=path.join(home,'config.toml');
      const before=await read(file);
      let updated=withdrawApproval(before,receipt);
      const prior=tx.last('hook-approval');
      const i=prior?.items.findIndex(x=>x.file===file&&x.approval?.id===receipt.id)??-1;
      if(i>=0&&updated!==before){
        const saved=await read(path.join(prior.folder,i+'.bak'));
        const written=await read(path.join(prior.folder,i+'.approved'));
        if(saved!==null&&hash(saved)===prior.items[i].before&&written===hash(before)&&
          isOnlyApproval(saved,before,receipt))updated=saved;
      }
      if(before!==updated)changes.unshift({file,before,after:updated});
    }
    return {hook:null,changes};
  }
  function changes(db,next) {
    if(!db.hook||!next.hook)return [];
    const before=ids(db.tasks),after=ids(next.tasks);
    return before===after?[]:[{file:list,before,after}];
  }
  return {preview,requireReady,plan,changes,authorize};
}
