import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {hash} from './files.mjs';
import {check} from '../shared/providers.mjs';

export const resumeMessage='模型指纹守卫已连续两轮确认预期型号恢复。上一轮由守卫中断。请先检查现场，包括工作区更改、正在运行的进程、测试和已经提交的操作，再按本会话原要求继续未完成的工作。不要重复执行已经完成的操作，不确定有无副作用时先停下核实。保留原有权限与确认要求。如果任务已完成或用户已经要求停止，不要再执行。';
const uuid=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const invalid='宿主会话信息不完整，本次未自动操作。';
const empty=a=>Array.isArray(a)&&!a.length;
const same=(row,model)=>row?.harnessId==='codex'&&row.model===model&&uuid(row.threadId);
const space=cwd=>typeof cwd==='string'&&path.isAbsolute(cwd)?hash(path.normalize(cwd)):null;
const watchInvolves=(v,id)=>Array.isArray(v)?v.some(it=>watchInvolves(it,id)):
  !!v&&typeof v==='object'?Object.values(v).some(it=>watchInvolves(it,id)):
    typeof v==='string'&&(v===id||v.endsWith('/'+id));

// External CLI, scoped by the Host data directory. Never accept a thread ID,
// command, host override or continuation text from the page.
export function workSessions(ctx,cli,stop,{now=Date.now,pollMs=300}={}) {
  const run=(args,signal)=>cli(args,signal,6000);
  const activity=async()=>{
    if(!ctx.activity?.read)return null;
    const snapshot=await ctx.activity.read();
    check(Array.isArray(snapshot.sessions),invalid);
    return snapshot.sessions;
  };
  async function list(signal,cwd,findId) {
    const rows=new Map(),seen=new Set();
    let cursor;
    do {
      signal.throwIfAborted();
      const page=await run(['thread','list','--limit','100','--sort','updated-desc',
        ...(cwd?['--cwd',cwd]:[]),...(cursor?['--cursor',cursor]:[])],signal);
      check(Array.isArray(page?.threads),invalid);
      for(const r of page.threads){
        if(!uuid(r?.threadId)||r.harnessId!=='codex')continue;
        // Only keep the minimum metadata. Never retain Host titles, messages or results.
        const {threadId,harnessId,model,status,cwd,turnCount,turnStartedAt}=r;
        rows.set(threadId,{threadId,harnessId,model,status,cwd,turnCount,turnStartedAt});
        if(threadId===findId)return rows;
      }
      cursor=page.nextCursor;
      check(!cursor||typeof cursor==='string'&&!seen.has(cursor)&&seen.size<99,invalid);
      if(cursor)seen.add(cursor);
    }while(cursor);
    return rows;
  }
  // Explicit empty range. Read only the current Turn's identity and status.
  async function readTurn(id,signal) {
    const r=await run(['thread','read',id,'--view','messages','--from','9999999'],signal);
    check(r?.threadId===id&&r.harnessId==='codex'&&uuid(r.turn?.turnId)&&r.status===r.turn.status&&
      Number.isSafeInteger(r.totalTurns)&&r.totalTurns>0&&empty(r.turns)&&empty(r.pendingQuestions),invalid);
    return {turnId:r.turn.turnId,status:r.status,count:r.totalTurns,space:space(r.cwd)};
  }
  async function verify(row,ticket,model,stopping,signal) {
    const id=row.threadId;
    check(uuid(id)&&space(row.cwd)&&space(row.cwd)===ticket.space,invalid);
    const [watches,groups,live,rows]=await Promise.all([
      run(['thread','watches'],signal),run(['group','list','--thread',id],signal),activity(),
      list(signal,row.cwd,id)
    ]);
    check(Array.isArray(watches?.watches)&&!watchInvolves(watches,id)&&empty(groups?.rooms),invalid);
    const a=live?.find(r=>r.threadId===id);
    check(!a||a.harness?.id==='codex'&&a.state!=='waiting',invalid);
    const current=rows.get(id);
    check(same(current,model)&&space(current.cwd)===ticket.space,invalid);
    check(stopping?current.status==='running'&&current.turnCount===ticket.count&&current.turnStartedAt===row.turnStartedAt:
      ['completed','interrupted','idle'].includes(current.status),invalid);
    const turn=await readTurn(id,signal);
    check(turn.turnId===ticket.turnId&&turn.space===ticket.space&&turn.count===ticket.count&&
      turn.status===(stopping?'running':'interrupted'),invalid);
  }
  async function pause(row,t,live,signal) {
    const id=row.threadId;
    const started=Date.parse(row.turnStartedAt);
    check(started>0&&started<=t.incident.since&&row.turnCount>0,invalid);
    const before=await readTurn(id,signal);
    check(before.status==='running'&&before.count===row.turnCount&&before.space===space(row.cwd),invalid);
    const ticket={threadId:id,turnId:before.turnId,count:before.count,space:before.space};
    await verify(row,ticket,t.model,true,signal);
    signal.throwIfAborted();
    check(live()&&now()>=t.incident.since&&now()-t.incident.since<90000,invalid);
    // The public cancel command accepts a Thread ID, not a conditional Turn ID.
    // Confirm which Turn it actually accepted and then verify terminal state.
    const r=await run(['thread','cancel',id],signal);
    check(r?.cancelled===true&&r.threadId===id&&r.harnessId==='codex'&&r.turnId===ticket.turnId,invalid);
    for(let i=0;i<10;i++) {
      const current=await readTurn(id,signal);
      check(current.turnId===ticket.turnId&&current.count===ticket.count&&current.space===ticket.space,invalid);
      if(current.status==='interrupted')return ticket;
      check(current.status==='running',invalid);
      await delay(pollMs,undefined,{signal});
    }
    throw new Error(invalid);
  }
  async function resume(row,ticket,t,live,signal) {
    check(same(row,t.model)&&ticket.threadId===row.threadId&&uuid(ticket.turnId),invalid);
    await verify(row,ticket,t.model,false,signal);
    signal.throwIfAborted();
    check(live()&&now()>=t.incident.since&&now()<t.incident.expires,invalid);
    // Plain send rejects busy Threads and queued follow-ups. Never retry an
    // uncertain send and never steer, interrupt, queue or watch a continuation.
    const r=await run(['thread','send',row.threadId,'--watch','false','--message',resumeMessage],signal);
    check(r.threadId===row.threadId&&r.harnessId==='codex'&&r.status==='running'&&
      uuid(r.turnId)&&r.turnId!==ticket.turnId,invalid);
  }
  async function perform(t,live) {
    const stopping=t.incident.phase==='stopping';
    const signal=AbortSignal.any([stop,AbortSignal.timeout(90000)]);
    const rows=await list(signal);
    const items=stopping?[...rows.values()].filter(r=>same(r,t.model)&&r.status==='running'):t.incident.tickets;
    const tickets=[];
    let index=0,skipped=0,resumed=0;
    async function worker() {
      while(index<items.length){
        const item=items[index++];
        try {
          signal.throwIfAborted();
          check(live(),invalid);
          if(stopping)tickets.push(await pause(item,t,live,signal));
          else {await resume(rows.get(item.threadId),item,t,live,signal);resumed++;}
        } catch {skipped++;}
      }
    }
    await Promise.all(Array.from({length:Math.min(3,items.length)},worker));
    return {tickets,skipped,resumed};
  }
  let last=0,signature='',cached=new Map();
  async function active() {
    const rows=await activity().catch(()=>null);
    const key=rows?.filter(r=>r.state==='running'&&r.harness?.id==='codex').map(r=>r.threadId).sort().join(',')??'?';
    if(last&&now()>=last&&now()-last<(key===''?90000:45000)&&signature===key)return cached;
    const current=new Map();
    const sessions=await list(AbortSignal.any([stop,AbortSignal.timeout(10000)]));
    for(const r of sessions.values())if(r.status==='running'&&r.model)current.set(r.model,(current.get(r.model)||0)+1);
    signature=key;last=now();cached=current;
    return current;
  }
  return {active,perform};
}
