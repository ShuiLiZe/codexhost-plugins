import {isWork,workEvidence,advanceWork,nextTime,fresh,minWinner} from './work.mjs';
// "related" is retained only for reports produced through 0.0.2.
export const labels={idle:'待检测',identified:'仅排名',match:'符合预期',related:'同系列差异（旧版）',uncertain:'证据不足',
  mismatch:'型号不符',severe:'严重不符',low:'低于阈值',replay:'疑似重放',error:'请求失败',cancelled:'已取消',blocked:'已禁用',running:'检测中'};
export const metrics={expected:'预期型号',top:'首位候选',severe:'严重不符'};
export const isCodex=t=>t.native&&(!t.agent||t.agent==='codex');
const valid=n=>Number.isFinite(n)&&n>=0&&n<=1;
export const day=86400000;
export const percentage=n=>!Number.isFinite(n)?'—':n>=.9995?'>99.9%':n<.0005?'<0.1%':(n*100).toFixed(1)+'%';
export const resultName=r=>['severe','mismatch'].includes(r?.status)?r.status:
  (r?.policy?.hit||r?.policy?.warning)&&r.policy.rule!=='severe'?'low':r?.status||'idle';
export const taskState=t=>t.blocked?'blocked':resultName(t.latest);
export const needsReview=t=>!t.blocked&&['severe','mismatch','uncertain','related','error','replay','low'].includes(taskState(t));
export const defaultRule=t=>t?.rule??(t?.autoBlock?'severe':t&&!t.expected?'top':'expected');
export const ruleDescription=t=>isWork(t)?'预警 < '+t.floor+'% · 其他型号 ≥ '+minWinner(t)+'% 且预期 ≤ 5%':t.rule&&t.rule!=='severe'?metrics[t.rule]+' < '+t.floor+'%':
  t.expected?'严重不符 · 首位 ≥ '+t.threshold+'%':'仅排名';
export function evidenceValue(r,rule){
  return rule==='expected'?r.expectedProbability:r.confidence;
}
export const below=(n,pct)=>valid(n)&&n<Math.round(pct*10)/1000;

// Confidence is closed-set. A missing or weak sample cannot trigger enforcement.
export function judge(analysis,expected,threshold,samples) {
  const rows=analysis.results||[];
  const top=rows[0];
  const target=expected&&rows.find(x=>x.model===expected.id);
  const quality=samples.length===3 && samples.every(s=>s.count>=s.wanted*.9 && s.count<=s.wanted*1.1 && !s.truncated);
  const scored=analysis.decision==='scored' && analysis.used_outputs===3 && analysis.sequence?.model_like===true &&
    analysis.probability_status==='reference_calibrated' && valid(analysis.probability) &&
    typeof top?.model==='string' && !!top.model && quality && !analysis.replay;
  const confidence=analysis.probability;
  let status='uncertain',reason='有效数字不足、输出截断或序列缺少可比较的模型特征。';
  if(analysis.replay) {
    status='replay';
    reason=analysis.replay.exact?'数列与另一组回复或公开参考样本重复，仅显示排名，不计入禁用。':
      '发现高度相似的数列。保留参考概率，本轮不计入禁用。';
  } else if(samples.some(s=>s.truncated))reason='回复被截断，本轮不计入禁用。请检查上游输出长度。';
  else if(!quality)reason='部分样本数字数量超出请求数的 90% 至 110%，本轮不计入禁用。';
  else if(analysis.sequence?.model_like===false)reason='回复的数列特征与参考库差异较大，无法可靠评分。';
  else if (scored) {
    if (confidence<.70) reason='首位候选低于 70%，无法可靠判型。仍可按有效的可信度阈值告警。';
    else if (!expected) {status='identified';reason='未指定精确参考型号，仅展示候选排名，不判断是否相符。';}
    else if (top.model===expected.id) {status='match';reason='排名第一的候选与预期参考模型一致。';}
    else {
      // Compare exact reference IDs. Family is used only to corroborate repeated discrepancies.
      const validTarget=Number.isFinite(target?.probability)&&target.probability>=0&&target.probability<=1;
      const severe=confidence>=threshold/100&&validTarget&&target.probability<=.05;
      status=severe?'severe':'mismatch';
      const comparison='预期 '+expected.id+'，首位候选为 '+top.model+'。';
      reason=comparison+(severe?'首位概率达到 '+threshold+'% 的阈值，预期型号概率不超过 5%。':
        !validTarget?'缺少预期型号的有效概率，仅提示差异。':
        confidence<threshold/100?'首位概率低于 '+threshold+'% 的严重不符阈值。':'预期型号概率仍高于 5%。');
    }
  }
  return {status,reason,scored,confidence:confidence??null,expectedProbability:target?.probability??null,
    expectedRank:target?rows.indexOf(target)+1:null,candidate:top?.model||'',family:top?.family||'',
    top:rows.slice(0,8).map(x=>({id:x.model,family:x.family_name,probability:x.probability})),samples};
}
// A low probability can be actionable even if we cannot name the winning model.
export function evaluate(task,result) {
  const rule=task.rule??'severe',legacy=rule==='severe';
  const value=evidenceValue(result,rule);
  const limit=legacy?task.threshold:task.floor;
  const usable=!result.replay&&(legacy?['match','mismatch','severe'].includes(result.status)&&!!task.expected:
    result.scored===true&&valid(value)&&!['error','cancelled','replay'].includes(result.status)&&(rule==='top'||!!task.expected));
  const hit=usable&&(legacy?result.status==='severe':below(value,limit));
  const base={rule,limit,value:valid(value)?value:null,usable,hit,required:task.required,enabled:task.autoBlock};
  return isWork(task)?workEvidence(task,result,base):base;
}
// Replay only observations, oldest first. No side effects and no synthetic
// "recovery" after a hypothetical block. Never synthesize samples.
export function simulate(task,events) {
  const rows=events.filter(e=>e.type==='probe'&&e.id===task.id&&e.model===task.model&&
    (task.rule==='top'||e.expected===task.expected)&&e.time>=(task.targetSince??0)).reverse();
  let streak=0,last=0,family='',usable=0,hits=0,first=null;
  const rounds=rows.map(e=>{
    let sample=e;
    if(task.rule==='severe'&&e.scored&&e.candidate!==task.expected&&valid(e.expectedProbability)) {
      const severe=e.confidence>=task.threshold/100&&e.expectedProbability<=.05;
      sample={...e,status:severe?'severe':e.confidence>=.70?'mismatch':'uncertain'};
    }
    const p=evaluate(task,sample);
    if(p.usable)usable++;
    if(p.hit){
      hits++;
      const matches=isWork(task)?fresh(last,e.time,task)&&e.candidate===family:
        e.time-last<=Math.max(2*day,task.interval*120000)&&(task.rule!=='severe'||e.family===family);
      streak=matches?streak+1:1;
      if(streak>=task.required&&!first)first=e;
    } else streak=0;
    last=e.time;family=isWork(task)?e.candidate:e.family;
    return {...p,time:e.time,eventId:e.eventId,streak};
  });
  return {rounds,usable,hits,first};
}
export function advance(task,result,now,hookReady=false) {
  const policy=evaluate(task,result);
  if(isWork(task))return advanceWork(task,result,now,hookReady,policy);
  const {rule,hit}=policy;
  const suspect=rule==='severe'?result.family:rule;
  const repeats=hit && task.suspect===suspect && task.lastEvidence &&
    now-task.lastEvidence<=Math.max(2*day,task.interval*120000);
  const eligible=task.autoBlock&&(!task.native||isCodex(task)&&hookReady);
  const strikes=hit&&(!task.autoBlock||eligible)?(repeats?task.strikes+1:1):0;
  const auto=eligible && hit && strikes>=task.required && !task.blocked;
  const blocked=task.blocked||auto;
  const recheck=eligible && hit && !blocked && strikes<task.required;
  const cause=rule==='severe'?'严重不符':metrics[rule]+'可信度低于 '+policy.limit+'%';
  return {...task,blocked,blockedAt:auto?now:task.blockedAt,blockReason:auto?
    (strikes>1?'连续 '+strikes+' 轮':'本轮')+cause+'，已加入禁用名单。':task.blockReason,
    strikes,suspect:hit?suspect:'',lastEvidence:hit?now:0,
    nextAt:task.scheduled&&!blocked?now+(recheck?Math.min(5,task.interval):task.interval)*60000:0,
    latest:{...result,time:now,auto,policy:{...policy,strikes,unavailable:!!task.autoBlock&&!eligible}}};
}
export function quota(task,now) {
  const recent=task.attempts.filter(t=>t>now-day);
  const available=task.limit-recent.length;
  const resume=available>0?0:recent[recent.length-task.limit]+day;
  return {remaining:Math.max(0,available),resume,recent};
}
export function due(task,now) {
  const at=nextTime(task);
  return at>0&&at<=now&&quota(task,now).remaining>0;
}
