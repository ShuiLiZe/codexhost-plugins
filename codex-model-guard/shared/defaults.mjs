import {check} from './providers.mjs';

// Defaults are a template. A task always owns its schedule, evidence and permissions.
export const initialDefaults=Object.freeze({
  revision:'initial',scheduled:false,interval:360,limit:6,timeout:120,
  rule:'expected',floor:75,threshold:95,required:1
});

export function integer(v,min,max,label){
  check(Number.isInteger(v)&&v>=min&&v<=max,label+'应为 '+min+' 至 '+max+' 的整数。');
  return v;
}
export function timing({interval,limit,timeout=120,scheduled}){
  check(typeof scheduled==='boolean','请选择是否开启定时检测。');
  return {scheduled,interval:integer(interval,5,10080,'间隔分钟数'),limit:integer(limit,1,96,'24 小时轮次上限'),
    timeout:integer(timeout,30,600,'单组超时秒数')};
}
export function criteria({rule='severe',floor=75,threshold,required}){
  check(['expected','top','severe'].includes(rule),'请选择可信度指标。');
  check(Number.isFinite(floor)&&floor>=.1&&floor<=100&&Math.round(floor*10)/10===floor,'可信度下限应在 0.1% 到 100% 之间，最多一位小数。');
  return {rule,floor,threshold:integer(threshold,90,100,'严重不符阈值'),required:integer(required,rule==='severe'?2:1,5,'连续轮次')};
}
export function template(p){
  check(p.rule!==undefined&&p.floor!==undefined&&p.timeout!==undefined,'请填写完整的任务默认设置。');
  return {...timing(p),...criteria(p)};
}
export const ruleFor=(d,expected)=>expected?d.rule:'top';
export const planText=d=>'每 '+d.interval+' 分钟 · 最多 '+d.limit+' 轮 / 24 小时';
export const ruleText=d=>(d.rule==='severe'?'严重不符 ≥ '+d.threshold+'%':
  (d.rule==='top'?'首位候选':'预期型号')+' < '+d.floor+'%')+' · '+(d.required>1?'连续 ':'')+d.required+' 轮';
