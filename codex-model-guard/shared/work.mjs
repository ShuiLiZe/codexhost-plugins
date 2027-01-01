// Only native Codex rules with an exact expected reference can control live work.
export const minute=60000;
// A scheduled interval plus bounded latency and scheduling slack. Never
// combine stale evidence after a long outage, suspended laptop or clock jump.
export const windowFor=t=>(t.interval+Math.max(5,Math.ceil((t.timeout??120)*(simultaneous(t)?1:3)/60)+2))*minute;
export const resumeHours=[2,6,12,24];
export const minWinner=t=>Math.max(95,t.threshold);
export const isWork=t=>!!t?.work&&t.native===true&&t.agent==='codex'&&t.rule==='expected'&&
  !!t.expected&&t.autoBlock&&t.scheduled&&t.required>=2;
// Preserve the original per-group pacing on every existing installation.
// A provider with spare capacity can explicitly opt into concurrent sampling.
export const simultaneous=t=>isWork(t)&&t.work.parallel===true;
export const canReview=t=>isWork(t)&&t.blocked&&t.incident?.phase==='waiting';
export const fresh=(last,now,t)=>last>0&&last<=now&&now-last<=windowFor(t);
export function workIssue(t,recovery=75) {
  if(t?.native!==true||t.agent!=='codex'||!t.expected)return '请选择已有精确参考型号的 Codex 模型。';
  if(!t.scheduled)return '请先开启定时检测。';
  if(!t.autoBlock||t.rule!=='expected'||t.required<2)
    return '请在禁用规则中选择预期型号、至少连续 2 轮，并开启自动禁用。';
  if(t.interval>360)return '工作保护要求检测间隔在 5 至 360 分钟之间。';
  if(t.limit<4)return '请将 24 小时轮次上限调到至少 4 轮。';
  if(!Number.isInteger(recovery)||recovery<70||recovery>100||recovery<=t.floor)
    return '恢复线须高于预警线，范围为 70% 到 100% 的整数。';
  return '';
}
export function workEvidence(t,r,base) {
  const valid=base.usable&&Number.isFinite(r.confidence)&&r.confidence>=0&&r.confidence<=1&&
    !!r.candidate&&r.scored===true&&!r.replay;
  const hit=valid&&base.hit&&r.status==='severe'&&r.candidate!==t.expected&&r.confidence>=minWinner(t)/100&&r.expectedProbability<=.05;
  const healthy=valid&&r.expectedRank===1&&r.status==='match'&&r.candidate===t.expected&&r.expectedProbability>=t.work.recovery/100;
  return {...base,work:true,warning:base.hit,hit,healthy,winner:minWinner(t),recovery:t.work.recovery};
}
export function incident(id,time,legacy=false,hours=2) {
  return {id,since:time,phase:legacy?'waiting':'stopping',legacy,expires:time+hours*60*minute,
    tickets:[],stopped:0,skipped:0,resumed:0,failed:false,rounds:0,healthy:0,lastHealthy:0};
}
export const busyAction=t=>['stopping','resuming'].includes(t.incident?.phase);
export function finishIncident(i,reason) {
  if(!i)return i;
  return {...i,phase:'finished',tickets:[],skipped:i.skipped+i.tickets.length,reason};
}
// The policy result, incident and hook list are committed together by the caller.
// No Thread side effects are performed by this reducer, including during replay.
export function advanceWork(t,result,now,ready,p) {
  const reviewing=canReview(t);
  const hit=!t.blocked&&ready&&p.hit;
  const repeats=hit&&t.suspect===result.candidate&&fresh(t.lastEvidence,now,t);
  const strikes=hit?(repeats?t.strikes+1:1):0;
  const auto=hit&&strikes>=t.required;
  let blockReason=t.blockReason,incidentState=t.incident;
  let nextAt=now+t.interval*minute,recovered=false;
  if(auto){
    blockReason='连续 '+strikes+' 轮强烈指向 '+result.candidate+'，已禁用此模型。';
    incidentState=incident(result.eventId,now,false,t.work.hours);
  }else if(reviewing){
    const prev=t.incident;
    const healthy=ready&&p.healthy?(fresh(prev.lastHealthy,now,t)?prev.healthy+1:1):0;
    recovered=healthy>=2;
    const rounds=prev.rounds+1;
    incidentState={...prev,healthy,rounds,lastHealthy:healthy?now:0};
    if(recovered){
      blockReason='';
      const valid=now>=prev.since&&now<prev.expires;
      incidentState=prev.tickets.length&&valid&&!prev.cancelled?
        {...incidentState,phase:'resuming'}:finishIncident(incidentState,valid?'recovered':'expired');
    }
  }else if(t.blocked)nextAt=0;
  return {...t,blocked:auto||t.blocked&&!recovered,blockedAt:auto?now:recovered?0:t.blockedAt,
    blockReason,incident:incidentState,nextAt,strikes,suspect:hit?result.candidate:'',lastEvidence:hit?now:0,
    latest:{...result,time:now,auto,recovered,policy:{...p,strikes,reviewing,healthyCount:reviewing?incidentState.healthy:0,unavailable:!ready}}};
}
// A local observation, warning, failure or recovery never brings the next paid probe forward.
export function nextTime(t) {
  return t.scheduled&&!busyAction(t)&&(!t.blocked||canReview(t))&&t.nextAt>0?t.nextAt:0;
}
export function incidentSummary(i,now,t) {
  if(!i)return null;
  const {phase,legacy,stopped,skipped,resumed,failed,reason,rounds,cancelled,expires}=i;
  return {phase,legacy,stopped,skipped,resumed,failed,reason,rounds,cancelled,expires,
    waiting:i.tickets.length,healthy:phase==='waiting'&&!fresh(i.lastHealthy,now,t)?0:i.healthy};
}
