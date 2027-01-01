import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {check,Notice,record,normalizeBaseUrl,modelId} from '../shared/providers.mjs';
import {advance,due,quota,isCodex,day,ruleDescription} from '../shared/rules.mjs';
import {initialDefaults,template,timing,criteria,integer as int,ruleFor} from '../shared/defaults.mjs';
import {historyStore} from './history.mjs';
import {protection} from './protection.mjs';
import {read,parse,json,transactions,hash} from './files.mjs';
import {library,built,detectorVersion,probe,score,challenges,comparePrevious,example} from './engine.mjs';
import {gateway,profile,route} from './gateway.mjs';
import {agents} from './agents.mjs';
import {catalogReads,checkCatalogs} from './agent-directory.mjs';
import {referenceFor} from '../shared/reference.mjs';
import {isWork,resumeHours,canReview,busyAction,workIssue,incident,incidentSummary,minute,fresh} from '../shared/work.mjs';
import {automated,coordinator} from './work-coordinator.mjs';

const uid=()=>randomBytes(8).toString('hex');
const token=()=>randomBytes(32).toString('hex');
const clean=()=>({strikes:0,suspect:'',lastEvidence:0});
const safe=e=>e instanceof Notice?e.message:'操作失败，请检查本机数据目录、请求参数与访问权限。';
const option=v=>{check(typeof v==='boolean','开关参数无效。');return v;};
function policy(p,t) {
  const {threshold,rule,floor,required}=criteria(p);
  const autoBlock=option(p.autoBlock);
  check(!autoBlock||!t.native||isCodex(t),'此 Agent 仅支持告警。');
  check(!autoBlock||rule==='top'||t.expected,'该规则需要精确参考型号，缺少参考时可按首位候选判定。');
  return {rule,floor,threshold,required,autoBlock};
}
const differs=(t,p)=>!t||t.threshold!==p.threshold||t.required!==p.required||p.autoBlock!==t.autoBlock||
  (t.rule??'severe')!==p.rule||(t.floor??75)!==p.floor;
const targetUrl=url=>{
  const base=normalizeBaseUrl(url);
  check(!/\/guard\/[0-9a-f]{16}\/v1$/i.test(base),'防护入口不能作为上游，请选择原始供应商。');
  return base;
};
const defaultState=()=>({version:1,port:0,tasks:[],events:[]});
function publicTask(t,now,port,work,events) {
  const {apiKey,access,attempts,incident,...fields}=t;
  const {remaining,resume}=quota(t,now);
  const at=work.when(t);
  if(isWork(t)&&!t.blocked&&!fresh(t.lastEvidence,now,t))fields.strikes=0;
  return {...fields,hasKey:!!apiKey,remaining,resume,route:port&&!fields.native?route(port,fields.id):'',
    ...(isCodex(t)?{incident:incidentSummary(incident,now,t),activity:work.activity(t),automated:automated(t,events)}:{}),
    dueAt:at?Math.max(at,resume):0};
}
function editWork(previous,next,now) {
  if(!previous?.work)return next;
  const keep=previous.expected===next.expected&&previous.model===next.model&&previous.binding===next.binding&&
    !workIssue(next,previous.work.recovery)&&previous.work.hours*60>2*next.interval+5;
  const reset=!keep||differs(previous,next)||previous.interval!==next.interval||previous.limit!==next.limit;
  if(!reset)return {...next,work:previous.work,incident:previous.incident,nextAt:previous.nextAt};
  const review=keep&&canReview(previous);
  return {...next,...clean(),work:keep?previous.work:null,
    incident:review?incident(previous.incident.id,now,true,previous.work.hours):null,
    nextAt:review||next.scheduled&&!next.blocked?now+next.interval*minute:0};
}
async function sources(dir) {
  const raw=await read(path.join(dir,'..','codex-api-providers','providers.json'));
  if(!raw)return [];
  const rows=parse(raw,'供应商配置').providers;
  check(Array.isArray(rows),'供应商数据不兼容。');
  return rows.filter(p=>p.enabled&&p.id&&!/\/guard\/[0-9a-f]{16}\/v1$/i.test(p.baseUrl)&&
    ['chat','responses'].includes(p.wireApi)&&Array.isArray(p.models));
}
async function linked(dir,id,model) {
  const p=(await sources(dir)).find(p=>p.id===id);
  check(p&&p.models.some(m=>m.id===model&&m.enabled),'已关联的供应商或模型不存在、已停用或已取消勾选，请重新关联。');
  return p;
}
async function resolve(dir,t) {
  if(!t.link)return t;
  const p=await linked(dir,t.link,t.model);
  check(p.baseUrl===t.baseUrl&&p.wireApi===t.wireApi,'关联地址或协议已经改变，已停止请求，请编辑任务重新确认。');
  return {...t,apiKey:p.apiKey};
}
async function normalize(dir,input,prev,now,host) {
  const p=record(input);
  check(typeof p.name==='string'&&p.name.trim()&&p.name.length<=60&&!/[\x00-\x1f]/.test(p.name),'名称必须为 1 至 60 个字符。');
  const model=modelId(p.model);
  const isNative=!!host;
  check(!prev||!!prev.native===isNative,'切换原生和外部接口请另建任务。');
  const row=host?.models.find(x=>x.id===model);
  if(isNative)check(row&&host.binding===p.binding,'当前 Codex 线路或模型已变化，请刷新模型列表。');
  const autoReference=!p.expected;
  const expected=autoReference?referenceFor(library,model,row?.label):p.expected;
  check(!expected||library.some(x=>x.id===expected),'参考库中没有此型号。');
  const link=isNative?'':p.link||'';
  const origin=link?await linked(dir,link,model):p;
  const baseUrl=isNative?'':targetUrl(origin.baseUrl),wireApi=isNative?'codex':origin.wireApi;
  check(isNative||['chat','responses'].includes(wireApi),'请选择接口协议。');
  if(link)check(baseUrl===p.baseUrl&&wireApi===p.wireApi,'供应商信息已改变，请重新选择。');
  const switched=!!prev&&(isNative&&((prev.agent||'codex')!==host.agent||prev.binding!==host.binding)||prev.baseUrl!==baseUrl||prev.wireApi!==wireApi||prev.link!==link||model!==prev.model);
  let apiKey='';
  if(!link&&!isNative) {
    check(p.apiKey===undefined || typeof p.apiKey==='string','密钥格式无效。');
    apiKey=(p.apiKey??'').trim();
    check(/^[!-~]{0,4096}$/.test(apiKey),'密钥不能包含空格或控制字符。');
    if(!apiKey&&!p.clearKey&&prev?.apiKey) {
      check(baseUrl===prev.baseUrl,'地址已改变，请重新输入密钥，或明确清除旧密钥。');
      apiKey=prev.apiKey;
    }
  }
  const secret=link?origin.apiKey:apiKey;
  check(!secret||secret.length<6||![p.name,baseUrl,model].some(v=>v.includes(secret)),'请勿在公开字段中填写密钥。');
  const {interval,limit,timeout,scheduled}=timing(p);
  const rules=policy(p,{native:isNative,agent:host?.agent,expected});
  const stream=option(p.stream);
  const changed=switched||prev?.expected!==expected||prev?.apiKey!==apiKey||prev?.stream!==stream||prev?.binding!==host?.binding;
  const reset=changed||differs(prev,rules);
  const blocked=prev?.blocked??false;
  return {id:prev?.id??uid(),revision:uid(),name:p.name.trim(),link,apiKey,model,baseUrl,wireApi,
    ...(isNative?{native:true,agent:host.agent,agentName:host.agentName,provider:host.provider,binding:host.binding}:{}),
    access:isNative?'':prev&&!switched?prev.access:token(),expected,autoReference,stream,interval,...rules,limit,scheduled,timeout,
    blocked,blockSource:prev?.blockSource,blockedAt:prev?.blockedAt??0,blockReason:prev?.blockReason??'',
    targetSince:changed?now:prev?.targetSince??0,attempts:prev?.attempts??[],latest:changed?null:prev?.latest??null,
    ...(reset?clean():{strikes:prev.strikes,suspect:prev.suspect,lastEvidence:prev.lastEvidence}),
    nextAt:scheduled&&!blocked?(!changed&&prev?.scheduled&&prev.interval===interval?prev.nextAt:now+interval*60000):0};
}

export async function activate(ctx) {return start(ctx);}
export async function start(ctx,{now=Date.now,detect=probe,tickMs=15000,client=agents(ctx)}={}) {
  const dir=ctx.dataDir,file=path.join(dir,'guard.json');
  const tx=await transactions(dir);
  const journal=historyStore(dir,tx,uid);
  const catalogIO=catalogReads(uid);
  let raw=await read(file);
  let db=raw===null?defaultState():parse(raw,'防护设置');
  check(db.version===1&&Array.isArray(db.tasks)&&Array.isArray(db.events),'无法读取防护数据，请检查备份。');
  db.archives??=[];db.recoveredIds??=[];db.defaults??=initialDefaults;
  check(Array.isArray(db.archives)&&Array.isArray(db.recoveredIds)&&typeof db.defaults.revision==='string','历史索引或默认设置无效，请检查备份。');
  template(db.defaults);
  const checkDefaults=revision=>check(revision===db.defaults.revision,'任务默认设置已更新，请刷新并核对后再保存。');
  let stopped=false,flight=null,queue=Promise.resolve(),timer,problem='',batch=null,generation=uid();
  const needsPort=tasks=>tasks.some(t=>!t.native);
  const pending=id=>batch?.ids.includes(id);
  const find=id=>db.tasks.find(t=>t.id===id);
  const proxy=gateway(find,t=>resolve(dir,t));
  const hook=protection(dir,client,tx);
  let hookStatus=null,checkedAt=0;
  async function checkHook(review=false) {
    const info=await hook.preview(db,review);
    const {installed,ready,reason,state}=info;
    hookStatus={installed,ready,reason,state};checkedAt=now();
    return info;
  }
  const summary=({detail,...e})=>e;
  const retained=e=>!!e.detail&&now()-e.time<=7*day;
  const get=id=>{const t=find(id);check(t,'任务已删除，请刷新。');return t;};
  const edit=p=>{const t=get(p.id);check(t.revision===p.revision,'任务已更新，请刷新后重试。');
    check(!busyAction(t),'正在核对会话，请稍后再试。');
    check(t.id!==flight?.id&&!pending(t.id),'请先停止正在进行或排队的检测。');return t;};
  const enqueue=fn=>{
    const op=queue.then(fn);
    queue=op.catch(()=>{});return op;
  };
  async function commit(next,extra=[],guards=[],scope='guard',verify) {
    next={...next,historyVersion:1,events:next.events.slice(0,200).map((e,i)=>i<50&&retained(e)?e:summary(e))};
    const after=json(next);
    await tx.commit(scope,[{file,before:raw,after},...extra,...hook.changes(db,next)],guards,verify);
    db=next;raw=after;generation=uid();if(proxy.port()||!needsPort(db.tasks))problem='';
  }
  // Store the immutable archive and the updated live index in one journalled
  // transaction. The task ID and rolling spend survive an in-place retarget.
  function snapshot(t,reason){
    const events=db.events.filter(e=>e.id===t.id).map(e=>retained(e)?e:summary(e));
    const base={...db,events:db.events.filter(e=>e.id!==t.id)};
    return journal.archive(base,t,events,reason,now());
  }
  function change(t,event,options={},guards=[],archive=null) {
    const tasks=find(t.id)?db.tasks.map(x=>x.id===t.id?t:x):[...db.tasks,t];
    const base=archive?.next??db;
    const events=event?[{...event,id:t.id,time:now(),name:t.name,agentName:t.agentName,model:t.model,expected:t.expected},...base.events]:base.events;
    return commit({...base,...options,tasks,events},archive?.files??[],guards);
  }
  const work=coordinator({client,hook,now,uid,db:()=>db,enqueue,change,stopped:()=>stopped,
    fault:()=>{problem='工作保护结果无法保存。已暂停定时检测，请人工检查受影响的会话和数据目录。';}});
  await work.reconcile(true);
  function checkConflicts(tasks) {
    for(const t of tasks)if(isWork(t))check(!tasks.some(x=>x.id!==t.id&&isCodex(x)&&x.model===t.model&&
      (x.work||x.blocked||x.autoBlock)),'此完整模型 ID 已在另一条任务中启用防护，请先解除冲突。');
  }
  async function open() {
    return proxy.start(db.port);
  }
  if(needsPort(db.tasks)) {
    try {await open();}
    catch(e){problem=safe(e);}
  }
  const status=async(p={})=>{
    if(db.hook&&(!hookStatus||now()-checkedAt>90000)){
      try {await checkHook();}
      catch(e){hookStatus={installed:true,ready:false,reason:safe(e)};checkedAt=now();}
    }
    const time=now(),port=proxy.port();
    const tasks=db.tasks.map(t=>publicTask(t,time,port,work,db.events));
    const hook=hookStatus??{installed:false,ready:false};
    const active=flight?{id:flight.id,done:flight.done,start:flight.start,trigger:flight.trigger,
      stepStart:flight.stepStart,stage:flight.stage,wanted:flight.wanted??null,samples:flight.samples,tokens:flight.tokens}:null;
    const group=batch?{id:batch.id,ids:batch.ids,total:batch.total}:null;
    // Remote phones pay only for changes while they watch a long-running round.
    const cursor=hash(JSON.stringify([generation,port,problem,hook,active,group,tasks.map(t=>[t.remaining,t.strikes,t.activity,t.incident?.healthy]),db.events.filter(retained).length]));
    if(p.since===cursor)return {unchanged:true,serverTime:time,cursor};
    return {tasks,hook,active,batch:group,serverTime:time,cursor,defaults:db.defaults,archives:db.archives,
      events:db.events.map(e=>({...summary(e),hasDetail:retained(e)})),port,problem,built};
  };
  async function begin(t,trigger,shared) {
    check(!stopped&&!flight&&!busyAction(t),'已有检测或会话操作在进行，请稍后再试。');
    check(!problem,'防护服务不可用，请核对端口和数据目录后重试。');
    const time=now();
    const {recent,remaining}=quota(t,time);
    check(remaining>0,'已达到滚动 24 小时轮次上限，请等待额度恢复。');
    const reserved={...t,revision:uid(),attempts:[...recent,time],
      nextAt:t.scheduled&&(!t.blocked||canReview(t))?time+t.interval*minute:0};
    await change(reserved);
    if(stopped)return;
    const job={id:t.id,controller:new AbortController(),trigger,done:0,start:time,tokens:0,
      stage:'preparing',stepStart:time,samples:[],batch:batch?.total>1?
        {batchId:batch.id,batchIndex:batch.total-batch.ids.length,batchTotal:batch.total}:{}};
    flight=job;
    job.promise=(async()=>{
      let result;
      try {
        const source=await resolve(dir,reserved);
        const progress=(n,tokens,stats={})=>{
          job.done=n;job.tokens=tokens;job.stepStart=now();job.wanted=stats.wanted;
          job.stage=stats.stage??(n>=3?'scoring':'sampling');job.samples=stats.samples??[];
        };
        result=t.native?await client.probe(source,job.controller.signal,progress,shared):await detect(source,job.controller.signal,progress);
      } catch(e) {
        result={status:'error',reason:safe(e)};
      }
      await enqueue(async()=>{
        try {
          if(job.controller.signal.aborted)result={status:'cancelled',reason:'检测已取消。'};
          if(['cancelled','error'].includes(result.status)) {
            result={...result,stage:job.stage,done:job.done,samples:job.samples,
              timeout:result.status==='error'&&/超时|超过 .* 秒/.test(result.reason)};
          }
          const {detail,...outcome}=comparePrevious(result,db.events.filter(e=>e.id===t.id&&e.model===t.model&&retained(e)));
          let guards=[],ready=false;
          if(isCodex(t)&&t.autoBlock&&(!t.blocked||canReview(t))&&outcome.scored) {
            try {guards=await hook.requireReady(db);ready=true;}
            catch(e){hookStatus={installed:!!db.hook,ready:false,reason:safe(e)};}
            if(ready)hookStatus={installed:true,ready:true,reason:'Codex 已加载并信任此钩子。'};
            checkedAt=now();
          }
          // Respect a cancellation or ticket expiry that happened during this probe.
          const updated=advance(get(reserved.id),{...outcome,...job.batch,trigger,duration:now()-time,tokens:job.tokens,eventId:uid()},now(),ready);
          if(updated.latest.auto)updated.blockSource='auto';
          if(updated.latest.recovered)updated.blockSource=null;
          updated.revision=uid();
          await change(updated,{type:'probe',...updated.latest,detail,strikes:updated.strikes},{},guards);
          work.launch(updated);
        } finally {flight=null;}
        if(batch&&!stopped){
          if(batch.ids.length)await begin(get(batch.ids.shift()),'manual',batch.prompts);
          else batch=null;
        }
      });
    })().catch(async()=>{
      batch=null;problem='检测记录无法保存，已暂停定时检测并关闭防护端口。检查磁盘后请重新启用插件。';
      await proxy.close();
    });
  }
  const dispatch=()=>enqueue(async()=>{
    if(stopped||problem)return;
    await work.reconcile();
    if(flight)return;
    const next=db.tasks.filter(t=>due(t,now()))
      .sort((a,b)=>work.when(a)-work.when(b))[0];
    if(next)await begin(next,'scheduled');
  }).catch(()=>{problem='无法保存轮次，请检查数据目录。定时检测已暂停。';});
  const tick=()=>{
    if(!problem)work.poll();
    return dispatch();
  };
  const methods={
    ping:()=>({pid:process.pid}),
    status,
    async saveDefaults(p){
      checkDefaults(p.revision);
      const defaults={...template(p),revision:uid()};
      await commit({...db,defaults});
      return defaults;
    },
    archiveEvents:p=>journal.rows(db,p),
    async purgeArchive(p){
      const {next,files}=await journal.purge(db,p);
      await commit(next,files);
      return {ok:true};
    },
    legacyPreview:()=>journal.legacy(db,raw),
    async restoreArchive(p){
      const {next,files,id}=await journal.legacy(db,raw,p);
      await commit(next,files);
      return {id};
    },
    historyDetail(p) {
      if(p.archiveId)return journal.detail(db,p);
      const item=db.events.find(e=>e.eventId&&e.eventId===p.eventId);
      check(item,'该记录已移除，请刷新列表。');
      return retained(item)?item:summary(item);
    },
    hookPreview:()=>checkHook(true),
    async hookAuthorize(p) {
      check(!flight&&!batch,'请等待当前检测完成。');
      const {hook:reviewed,config,verify,guards}=await hook.authorize(db,p);
      hookStatus=null;
      await commit({...db,hook:reviewed},[config],guards,'hook-approval',verify);
      hookStatus={installed:true,ready:true,state:'ready',reason:'Codex 已加载并信任此钩子。'};
      checkedAt=now();
      return {ready:true};
    },
    async hookApply(p) {
      check(!flight&&!batch,'请等待当前检测完成。');
      const update=await hook.plan(db,p);
      await commit({...db,hook:update.hook},update.changes,[],p.install?'hook-connect':'guard');
      hookStatus=null;
      return {installed:!!db.hook};
    },
    library:()=>({built,detectorVersion,models:library}),
    agents:p=>catalogIO.read('agents',p.readToken,()=>client.groups(p.refresh===true)),
    hostModels:p=>catalogIO.read('models:'+p.agent,p.readToken,async()=>{
      const catalog=await client.list(p.agent);
      return {...catalog,models:catalog.models.map(row=>({...row,reference:referenceFor(library,row.id,row.label)}))};
    }),
    async quick(p) {
      const run=option(p.run),scheduled=option(p.scheduled??false),defaults=db.defaults;
      if(p.defaultsRevision!==undefined||scheduled)checkDefaults(p.defaultsRevision);
      check(!scheduled||!run&&p.confirmSchedule===true,'请确认新增定时任务和消耗上限。');
      check(!run||!flight&&!batch&&!problem,'已有检测在运行，或服务暂不可用。');
      check(Array.isArray(p.items)&&p.items.length>0&&p.items.length<=12&&
        new Set(p.items.map(x=>JSON.stringify([x?.agent,x?.model]))).size===p.items.length,'一次请选择 1 至 12 个不同的模型。');
      const selected=[],added=[];
      const catalogs=await checkCatalogs(client,p.items.map(entry=>{
        const {agent}=record(entry);
        check(typeof agent==='string'&&(!(run||scheduled)||agent==='codex'||p.consent===true),'请确认 Agent 会话和额度消耗。');
        return agent;
      }));
      for(const entry of p.items){
        const {agent,model:id,binding}=entry;
        const catalog=catalogs.get(agent);
        check(catalog.binding===binding&&catalog.agent===agent,'Agent 或线路有变化，请刷新后重新选择。');
        const row=catalog.models.find(m=>m.id===id);
        check(row,'所选模型已不在当前 Agent 目录中，请刷新后重试。');
        const existing=db.tasks.find(t=>t.native&&(t.agent||'codex')===agent&&t.binding===catalog.binding&&t.model===id);
        check(!run||!existing||!busyAction(existing),'此模型正在核对会话，请稍后再试。');
        if(scheduled||run&&(Object.hasOwn(entry,'revision')||existing?.autoBlock))
          check(entry.revision===(existing?.revision??null),'任务设置已变化，请刷新并核对禁用规则后再运行。');
        const task=existing??await normalize(dir,{
          ...defaults,model:id,name:row.label.slice(0,60),binding,stream:true,scheduled,autoBlock:false,
          rule:ruleFor(defaults,referenceFor(library,id,row.label))
        },null,now(),catalog);
        check(!run||quota(task,now()).remaining>0,task.name+' 已达检测上限，请取消勾选后重试。');
        if(!existing)added.push(task);
        selected.push(task);
      }
      check(db.tasks.length+added.length<=40,'监测任务最多 40 个，请先删除不需要的任务。');
      if(added.length)await commit({...db,tasks:[...db.tasks,...added],
        events:[...added.map(t=>({type:'created',time:now(),id:t.id,name:t.name,agentName:t.agentName,model:t.model,expected:t.expected,reason:t.scheduled?'已添加定时任务，每 '+t.interval+' 分钟检测。':'已加入监测任务'})),
          ...db.events].slice(0,200)});
      if(run) {
        batch={id:uid(),total:selected.length,ids:selected.slice(1).map(t=>t.id),prompts:challenges()};
        try {await begin(selected[0],'manual',batch.prompts);} catch(e){batch=null;throw e;}
      }
      return {id:selected[0].id,ids:selected.map(t=>t.id),added:added.length};
    },
    async sources() {
      return (await sources(dir)).map(({id,name,models,baseUrl,wireApi})=>({id,name,baseUrl,wireApi,
        models:models.filter(m=>m.enabled).map(m=>m.id)})).filter(p=>p.models.length);
    },
    async setPolicy(p) {
      check(Array.isArray(p.items)&&p.items.length>=1&&p.items.length<=40&&
        new Set(p.items.map(x=>x?.id)).size===p.items.length,'请选择不同的任务。');
      const selected=p.items.map(item=>edit(record(item)));
      check(selected.every(t=>!!t.native===!!selected[0].native&&(t.agent||'codex')===(selected[0].agent||'codex')),
        '一次只可修改同一 Agent 内的任务。');
      check(selected.length===1||p.confirmBatch===true,'请核对批量修改的范围。');
      const updates=new Map();
      for(const t of selected){
        const next=policy(p,t);
        check(next.rule==='top'||t.expected,'未匹配精确参考型号的任务只能使用首位指标。');
        if(!differs(t,next))continue;
        updates.set(t.id,editWork(t,{...t,...next,...clean(),revision:uid()},now()));
      }
      const guards=p.autoBlock&&isCodex(selected[0])?await hook.requireReady(db):[];
      if(updates.size){
        const tasks=db.tasks.map(t=>updates.get(t.id)??t);
        checkConflicts(tasks);
        const events=Array.from(updates.values(),t=>({type:'policy',id:t.id,time:now(),name:t.name,agentName:t.agentName,
          model:t.model,expected:t.expected,reason:ruleDescription(t)+' · '+t.required+' 轮 · '+(t.autoBlock?'自动禁用':'仅告警')}));
        await commit({...db,tasks,events:[...events,...db.events]},[],guards);
      }
      return {count:updates.size};
    },
    async setWork(p) {
      const t=edit(p),enabled=option(p.enabled);
      check(isCodex(t)&&p.consent===true,'请先确认工作保护范围。');
      let workSettings=null,guards=[],review=false;
      if(enabled){
        const issue=workIssue(t,p.recovery);
        check(!issue,issue);
        check(resumeHours.includes(p.hours)&&Number.isInteger(p.recovery),'请检查等待时限和恢复线。');
        check(p.hours*60>2*t.interval+5,'请选更长的续跑等待时限，至少要留出两次定时复查的时间。');
        check(client.sessions?.perform&&client.sessions.active,'此宿主缺少会话管理能力。');
        check(!db.tasks.some(x=>x.id!==t.id&&isCodex(x)&&x.model===t.model&&(x.work||x.blocked||x.autoBlock)),
          '此模型 ID 已有其他防护规则，请先解除冲突。');
        review=automated(t,db.events);
        check(!review||p.reviewExisting===true,'原有自动禁用将保留，需确认开始重新验证恢复条件。');
        guards=await hook.requireReady(db);
        workSettings={hours:p.hours,recovery:p.recovery,parallel:option(p.parallel??t.work?.parallel??false)};
      }
      const time=now();
      const updated={...t,...clean(),work:workSettings,revision:uid(),
        incident:review?incident(uid(),time,true,p.hours):null,
        nextAt:review?(canReview(t)&&t.nextAt?t.nextAt:time+t.interval*minute):
          t.scheduled&&!t.blocked?(t.nextAt||time+t.interval*minute):0};
      const reason=enabled?'已开启工作保护。'+(workSettings.parallel?'三组并行':'逐组采样')+'，每 '+t.interval+' 分钟检测，连续两轮预期首位且 ≥ '+p.recovery+
        '% 自动恢复。'+(review?'原禁用仅重新复查，不追溯中断。':''):'已关闭工作保护，取消待继续会话。保留原禁用规则。';
      await change(updated,{type:'workSettings',reason},{},guards);
      if(enabled)work.poll();
      return {ok:true};
    },
    async cancelContinue(p) {
      const t=get(p.id),i=t.incident;
      check(isWork(t)&&i&&i.id&&['waiting','stopping','resuming'].includes(i.phase)&&
        t.revision===p.revision&&!i.cancelled,'状态已变化，请刷新后重试。');
      const pending=i.phase==='waiting';
      await change({...t,revision:uid(),incident:{...i,cancelled:true,
        tickets:pending?[]:i.tickets,skipped:i.skipped+(pending?i.tickets.length:0)}},
        {type:'workCancelled',reason:'已取消本次尚未提交的自动继续。模型仍按规则复查。'});
      return {ok:true};
    },
    async setTimeout(p) {
      const t=edit(p);
      check(isCodex(t),'仅 Codex 任务支持调整采样超时。');
      const timeout=int(p.timeout,30,600,'单组超时秒数');
      await change({...t,timeout,revision:uid()},{type:'edited',reason:'单组采样超时调整为 '+timeout+' 秒。'});
      return {ok:true};
    },
    async save(p) {
      const prev=p.id?edit(p):null;
      check(prev||db.tasks.length<40,'最多 40 个任务。');
      check(!p.native||prev?.native,'请从 Agent 目录选择模型。');
      const agent=p.agent??prev?.agent??'codex';
      const catalog=p.native===true?(await checkCatalogs(client,[agent])).get(agent):undefined;
      if(p.native)check(catalog&&catalog.agent===agent,'Agent 已变化，请刷新模型目录。');
      if(!prev&&p.defaultsRevision!==undefined)checkDefaults(p.defaultsRevision);
      const draft=await normalize(dir,p,prev,now(),catalog);
      const switched=prev&&(prev.model!==draft.model||prev.binding!==draft.binding||prev.link!==draft.link||
        prev.baseUrl!==draft.baseUrl||prev.wireApi!==draft.wireApi||draft.native&&(prev.agent||'codex')!==draft.agent);
      if(switched){
        check(!prev.blocked,'请先恢复旧模型，再更换检测目标。');
        check(p.confirmTarget===true,'请确认更换检测目标，旧记录将单独归档。');
        check(!draft.autoBlock||p.confirmAutoBlock===true,'请单独确认新模型的自动禁用规则。');
        check(!draft.native||draft.autoReference||p.manualReference===true,'更换模型后请重新确认参考型号。');
        if(!draft.expected)draft.rule='top';
        draft.work=null;draft.incident=null;draft.blockSource=null;draft.blockReason='';draft.blockedAt=0;
      }
      const t=switched?draft:editWork(prev,draft,now());
      const guards=isCodex(t)&&t.autoBlock?await hook.requireReady(db):[];
      if(t.native&&t.agent!=='codex'&&t.scheduled)check(p.consent===true,'请确认允许定时创建 Agent 检测会话。');
      check(!db.tasks.some(x=>x.id!==t.id&&x.binding===t.binding&&x.baseUrl===t.baseUrl&&x.model===t.model&&x.link===t.link&&x.wireApi===t.wireApi),
        '同一接口和模型已存在，请编辑原任务。');
      if(isCodex(t))checkConflicts([...db.tasks.filter(x=>x.id!==t.id),t]);
      const port=t.native?db.port:await open();
      const archive=switched?snapshot(prev,'switched'):null;
      try {await change(t,{type:prev?'edited':'created',reason:switched?'已更换检测目标，原记录单独归档。':t.name},{port},guards,archive);}
      catch(e){if(!needsPort(db.tasks))await proxy.close();throw e;}
      return {id:t.id,reconnect:!!prev&&t.access!==prev.access,archiveId:archive?.id};
    },
    async remove(p) {
      const t=edit(p);
      const {next,files,id}=snapshot(t,'removed');
      await commit({...next,tasks:db.tasks.filter(x=>x!==t)},files);
      if(!needsPort(db.tasks))await proxy.close();
      return {ok:true,archiveId:id};
    },
    async run(p) {
      const t=edit(p);
      if(t.native&&t.agent&&t.agent!=='codex')check(p.consent===true,'请确认创建 Agent 检测会话。');
      await begin(t,'manual');return {ok:true};
    },
    cancel(p){check(flight&&flight.id===p.id,'该轮已结束。');if(p.all===true)batch=null;flight.controller.abort();return {ok:true};},
    async block(p) {
      const t=edit(p),blocked=option(p.blocked);
      check(!t.native||isCodex(t),'此 Agent 仅支持检测和告警。');
      const guards=blocked&&t.native?await hook.requireReady(db):[];
      if(blocked&&isCodex(t))checkConflicts(db.tasks.map(x=>x.id===t.id?{...x,blocked:true}:x));
      const reason=blocked?'用户手动禁用此模型。':'用户手动恢复此模型。';
      await change({...t,...clean(),incident:null,revision:uid(),blocked,blockSource:blocked?'manual':null,blockedAt:blocked?now():0,blockReason:blocked?reason:'',
        nextAt:!blocked&&t.scheduled?now()+t.interval*60000:0},{type:blocked?'blocked':'restored',reason},{},guards);
      return {ok:true};
    },
    async schedule(p) {
      const t=edit(p),scheduled=option(p.scheduled);
      if(t.native&&t.agent&&t.agent!=='codex'&&scheduled)check(p.consent===true,'请确认允许定时创建 Agent 检测会话。');
      await change(editWork(t,{...t,scheduled,revision:uid(),nextAt:scheduled&&!t.blocked?now()+t.interval*minute:0},now()),
        {type:scheduled?'resumed':'paused',reason:scheduled?'已启用定时检测。':'定时检测已暂停。'});
      return {ok:true};
    },
    async rotate(p) {
      const t=edit(p);
      check(!t.native,'原生检测没有防护令牌。');
      await change({...t,access:token(),revision:uid()},{type:'rotated',reason:'本机访问令牌已轮换，旧配置失效。'});
      return {ok:true};
    },
    async profile(p) {
      const t=get(p.id);
      check(!t.native,'原生检测不提供转发通道。');
      check(t.revision===p.revision&&p.consent===true,'请确认导出本地访问令牌。');
      check(proxy.port(),'本机防护端口不可用。');
      return profile(t,proxy.port());
    },
    challenges:()=>challenges(),
    example:p=>example(p.mode),
    analyze:p=>score(Array.isArray(p.outputs)?p.outputs.map(o=>({text:o?.text,expected_count:o?.expected_count,truncated:o?.truncated===true})):null,p.expected),
  };
  const readonly=new Set(['ping','library','hostModels','agents','sources','historyDetail','archiveEvents','challenges','example','analyze']);
  for(const [name,fn] of Object.entries(methods))ctx.handle(name,(p={})=>{
    async function invoke(){
      try {
        check(!stopped,'插件已停止。');
        const value=await fn(record(p??{}));
        // Optional SDK diagnostics and third-party Harness fields may be absent.
        // Never forward non-JSON properties to the shared Host.
        return JSON.parse(JSON.stringify(value));
      } catch(e){throw new Error(safe(e));}
    }
    return readonly.has(name)?invoke():enqueue(invoke);
  });
  timer=setInterval(tick,tickMs);timer.unref();
  await tick();
  return async()=>{
    stopped=true;batch=null;clearInterval(timer);catalogIO.close();client.close();
    flight?.controller.abort();
    await proxy.close();
    await queue;
    await flight?.promise;
    await work.close();
    await queue;
    await proxy.close();
  };
}
