import {busyAction,canReview,isWork,nextTime} from '../shared/work.mjs';
import {check} from '../shared/providers.mjs';

export function automated(t,events) {
  if(!t.blocked)return false;
  if(t.blockSource==='manual')return false;
  if(canReview(t)||t.blockSource==='auto')return true;
  // Legacy reports can share a timestamp. The most recent state transition wins.
  const last=events.find(e=>e.id===t.id&&(e.type==='blocked'||e.type==='restored'||e.auto||e.recovered));
  return !!last&&last.model===t.model&&last.expected===t.expected&&last.type==='probe'&&last.auto===true&&
    last.time===t.blockedAt;
}

export function coordinator({client,hook,now,uid,db,enqueue,change,stopped,fault}) {
  const jobs=new Set();
  let counts=new Map(),unavailable=false,reading,checked=false;
  const activity=t=>isWork(t)?{count:checked?counts.get(t.model)??0:null,unavailable}:null;
  const when=nextTime;
  function poll() {
    if(stopped()||reading||!db().tasks.some(t=>isWork(t)&&!t.blocked))return;
    reading=(async()=>{
      try {counts=await client.sessions.active();unavailable=false;}
      catch {counts=new Map();unavailable=true;}
      finally {checked=true;reading=null;}
    })();
  }
  async function complete(t,result) {
    const current=db().tasks.find(x=>x.id===t.id);
    if(!current||current.incident?.id!==t.incident.id||current.incident.phase!==t.incident.phase)return;
    const i=current.incident,stopping=i.phase==='stopping';
    const failed=!result&&!i.cancelled;
    const skipped=i.skipped+(result?.skipped??i.tickets.length);
    const tickets=result?.tickets??[];
    const cancelled=i.cancelled||now()>=i.expires;
    const next=stopping?{...i,phase:'waiting',failed,stopped:tickets.length,cancelled,skipped:skipped+(cancelled?tickets.length:0),
      tickets:cancelled?[]:tickets}:{...i,phase:'finished',tickets:[],resumed:result?.resumed??0,skipped,failed};
    const reason=(stopping?'已确认中断 '+next.stopped+' 个会话。':'已向 '+next.resumed+' 个原会话提交继续指令。')+
      (failed?'宿主状态未确认，停止自动操作，请人工检查。':next.skipped?'另有 '+next.skipped+' 个会话需人工检查。':'');
    await change({...current,incident:next,revision:uid()},{type:stopping?'workStopped':'workResumed',reason});
  }
  // The caller has already committed a one-shot action marker and the hook.
  // Never hold the extension RPC queue across external Host commands.
  function launch(t) {
    if(stopped()||!busyAction(t))return;
    const stopping=t.incident.phase==='stopping';
    const live=()=>{
      const current=db().tasks.find(x=>x.id===t.id);
      return !stopped()&&isWork(current)&&current.incident?.id===t.incident.id&&
        current.incident.phase===t.incident.phase&&current.blocked===stopping&&
        (stopping||!current.incident.cancelled&&!db().tasks.some(x=>x.native&&x.agent==='codex'&&x.model===t.model&&x.blocked));
    };
    const task=(async()=>{
      let result;
      try {
        check(live(),'工作保护已取消。');
        const [catalog]=await Promise.all([client.list('codex'),hook.requireReady(db())]);
        check(catalog.agent==='codex'&&catalog.provider===t.provider&&catalog.binding===t.binding&&
          catalog.models.some(m=>m.id===t.model)&&live(),'模型线路已变化。');
        result=await client.sessions.perform(t,live);
      }catch{}
      counts.delete(t.model);
      if(!stopped())await enqueue(()=>complete(t,result));
    })().catch(fault).finally(()=>jobs.delete(task));
    jobs.add(task);
  }
  async function reconcile(startup=false) {
    for(const t of db().tasks){
      if(startup&&busyAction(t)){
        // A command accepted just before a crash cannot safely be repeated.
        await complete(t,null);
      }else if(canReview(t)&&t.incident.tickets.length&&(now()<t.incident.since||now()>=t.incident.expires)){
        const i=t.incident;
        await change({...t,revision:uid(),incident:{...i,tickets:[],cancelled:true,reason:'expired',skipped:i.skipped+i.tickets.length}},
          {type:'workCancelled',reason:'超过 '+t.work.hours+' 小时等待时限或系统时钟发生变化，不再自动继续。模型仍可复查。'});
      }
    }
  }
  return {activity,when,poll,launch,reconcile,close:()=>Promise.allSettled([...jobs,reading])};
}
