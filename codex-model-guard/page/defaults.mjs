import {el,input,select,check,field,toggle,note,icon} from './ui.mjs';
import {initialDefaults,template,planText,ruleText} from '../shared/defaults.mjs';

export function timingControls(initial){
  const minutes=input('间隔（分钟）',initial.interval,'','number');
  const limit=input('24 小时上限（轮）',initial.limit,'','number');
  const timeout=input('单组超时（秒）',initial.timeout??120,'','number');
  const timeoutBox=field('单组超时（秒）',timeout);
  for(const [n,min,max] of [[minutes,5,10080],[limit,1,96],[timeout,30,600]]){
    n.min=min;n.max=max;n.step='1';
  }
  const fields=el('div','grid timingGrid',field('间隔（分钟）',minutes),field('24 小时上限（轮）',limit),timeoutBox);
  const cost=note();cost.setAttribute('aria-live','polite');
  function values(){return {interval:Number(minutes.value),limit:Number(limit.value),timeout:Number(timeout.value)};}
  function draw(){
    const {interval,limit:cap}=values();
    const valid=Number.isInteger(interval)&&interval>=5&&interval<=10080&&Number.isInteger(cap)&&cap>=1&&cap<=96;
    const count=Math.ceil(1440/interval);
    cost.textContent=valid?'每轮 3 组挑战，手动和定时共用上限。每个模型每 24 小时最多 '+cap*3+' 组，可能计费。'+
      (count>cap?' 按此间隔最多可排 '+count+' 轮，达到 '+cap+' 轮上限后会等待额度恢复。':''):
      '间隔可设 5 至 10080 分钟，滚动 24 小时上限可设 1 至 96 轮。';
    cost.classList.toggle('low',valid&&count>cap);
  }
  function set(d){
    minutes.value=String(d.interval);limit.value=String(d.limit);timeout.value=String(d.timeout??120);draw();
  }
  minutes.oninput=limit.oninput=draw;draw();
  return {fields,timeoutBox,cost,set,values};
}

export function defaultsDialog({defaults,current,call,button,popup,refresh,notify}){
  const scheduled=check('新增任务时预选定时检测');
  const controls=timingControls(defaults);
  const rule=select('默认判定指标',[['expected','预期型号可信度'],['top','首位候选可信度'],['severe','严重不符']],defaults.rule);
  const floor=input('默认可信度下限（%）',defaults.floor,'','number');
  floor.min='0.1';floor.max='100';floor.step='0.1';floor.inputMode='decimal';
  const threshold=input('默认严重阈值（%）',defaults.threshold,'','number');
  threshold.min='90';threshold.max='100';
  const lower=field('可信度下限（%）',floor);
  const severe=field('首位至少达到（%）',threshold);
  const required=select('默认触发轮次',Array.from({length:5},(_,i)=>[String(i+1),i?'连续 '+(i+1)+' 轮':'1 轮']),String(defaults.required));
  const summary=el('div','rulePreview');summary.setAttribute('aria-live','polite');
  const helper=note();
  const data=()=>({...controls.values(),rule:rule.value,scheduled:scheduled.checked,required:Number(required.value),
    floor:Number(floor.value),threshold:Number(threshold.value)});
  function draw(){
    const legacy=rule.value==='severe';
    lower.hidden=legacy;severe.hidden=!legacy;
    required.options[0].disabled=legacy;
    if(legacy&&required.value==='1')required.value='2';
    if(legacy&&(!floor.validity.valid||!floor.value))floor.value=String(defaults.floor);
    if(!legacy&&(!threshold.validity.valid||!threshold.value))threshold.value=String(defaults.threshold);
    helper.textContent=legacy?'连续指向其他型号且预期分数 ≤ 5% 时告警。没有精确参考时使用首位可信度。':
      rule.value==='top'?'只看排名第一的分数。即使首位型号与预期不一致，分数够高也不会告警。':
      '预期型号低于下限时告警。没有精确参考的模型自动改看首位候选。';
    try {
      const d=template(data());
      summary.replaceChildren(el('strong','',ruleText(d)),note((d.scheduled?'预选定时':'默认手动')+' · '+planText(d)));
    }catch(e){summary.replaceChildren(note(e.message));}
  }
  function apply(d){
    const alert=panel.closest('dialog')?.querySelector('.alert');
    if(alert)alert.hidden=true;
    controls.set(d);scheduled.checked=!!d.scheduled;rule.value=d.rule??'severe';
    floor.value=d.floor??75;threshold.value=d.threshold??95;required.value=String(d.required);draw();
  }
  const shortcuts=el('div','row defaultShortcuts',
    current?button('填入当前任务参数','copy',()=>apply(current)):null,
    button('恢复初始值','back',()=>apply(initialDefaults),'plain'));
  const panel=el('div','form defaultsForm',
    el('div','summary',icon('settings'),el('div','',el('b','','只影响之后新建的任务'),
      note('已有任务保持原样。自动禁用和工作保护需逐条开启。'))),
    el('div','line',el('h3','section-title',icon('clock'),'定时与额度'),toggle('新增任务时预选定时检测',scheduled,true)),
    controls.fields,controls.cost,
    note('单组超时仅适用于 Codex。新增定时任务前会再确认，立即检测不会开启定时。'),
    el('div','separator'),el('h3','section-title',icon('shield'),'默认判定规则'),field('判定指标',rule),
    el('div','grid',lower,severe,field('触发轮次',required)),helper,summary,shortcuts);
  panel.addEventListener('input',draw);
  panel.addEventListener('change',draw);apply(defaults);
  popup('任务默认设置',panel,'保存默认设置',async()=>{
    await call('saveDefaults',{...template(data()),revision:defaults.revision});
    await refresh();notify('默认设置已保存。已有任务保持原样。');
  });
}
