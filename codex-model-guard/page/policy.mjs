import {workIssue,minWinner} from '../shared/work.mjs';
import {el,check,input,select,note,toggle,field,icon} from './ui.mjs';
import {isCodex,metrics,percentage,defaultRule,below} from '../shared/rules.mjs';
import {simulationPreview} from './insights.mjs';
import {validation} from '../shared/validation.mjs';
import {codexProtection} from './protection.mjs';

export function policyEditor({t,button,call,refresh,history=[],onChange,dedicated=false,enable=false}) {
  const codex=t&&isCodex(t),other=t?.native&&!codex;
  // Opening this editor never changes a legacy rule. A saved percentage is
  // opt-in. Keep the legacy choice in the ordinary task settings form.
  const migrating=dedicated&&!t?.rule&&!t?.autoBlock&&!!t?.expected;
  let metric=t&&!t.rule&&t.expected&&!migrating?'severe':defaultRule(t);
  const migration=note('当前任务沿用严重不符规则。下方可试算可信度下限，保存后才会切换。');
  const modes=el('div','switchRail policySwitch');
  modes.setAttribute('role','group');modes.setAttribute('aria-label','判定指标');
  for(const [mode,label] of [['expected','预期型号'],['top','首位候选'],['severe','严重不符']]){
    const b=button(label,null,()=>{metric=mode;sync();},'rail');
    b.dataset.mode=mode;modes.append(b);
  }
  const floor=input('可信度下限（%）',t?.floor??75,'','number');
  floor.inputMode='decimal';
  const slider=input('调整可信度下限','','','range');
  for(const f of [floor,slider]){f.min='0.1';f.max='100';f.step='0.1';}
  const threshold=input('严重阈值（%）',t?.threshold??95,'','number');
  threshold.min=90;threshold.max=100;
  const required=select('触发轮次',Array.from({length:5},(_,i)=>[String(i+1),i?'连续 '+(i+1)+' 轮':'1 轮，立即触发']),
    String(t?.required??1));
  const auto=check('触发时自动禁用',t?.autoBlock||enable);
  const hint=note(),example=note(),simulation=el('div','whatIf');
  const estimate=el('b','');
  const guide=el('details','override calibration',el('summary','','怎样选择下限？'),estimate,
    note('按 Dubias 公开留出样本的标签设定预期。'+validation.total+' 轮中有 '+validation.usable+' 轮通过质量检查，涉及 '+validation.models+
      ' 个型号。这里只统计单轮触发次数，无法推算你的线路误报率。'),
    note('下限越高越容易触发。建议先观察实际记录，担心误禁时改用连续 2 轮。'));
  const legacyBox=field('严重不符阈值（%）',threshold);
  const presets=el('div','presets');
  const readout=el('b','limitValue');
  const floorBox=el('div','floorControls',el('div','line',el('span','','低于此可信度触发'),readout),
    el('div','rangePair',slider,floor),presets);
  const summary=el('div','rulePreview'),cost=note(),protectionHint=note();
  const autoToggle=toggle('触发时自动禁用',auto,true);
  const missing=el('div','hookMissing',note('本任务没有精确参考。可在编辑任务中指定型号，或改看首位候选的分数。'),
    button('改用首位候选',null,()=>{metric='top';sync();},'plain'));
  const hook=codex?codexProtection({button,call,refresh,changed:sync,saveLabel:dedicated?'保存规则':'保存更改'}):null;
  let target='';
  function sync() {
    const ready=!hook||hook.ready();
    const legacy=metric==='severe';
    for(const b of modes.children)b.setAttribute('aria-pressed',String(b.dataset.mode===metric));
    migration.hidden=!migrating||legacy;
    legacyBox.hidden=!legacy;floorBox.hidden=legacy;
    required.options[0].disabled=legacy;
    if(legacy&&required.value==='1')required.value='2';
    const needsRef=metric!=='top'&&!target;
    missing.hidden=!needsRef||!!other;
    if(other||needsRef)auto.checked=false;
    auto.disabled=!!other||needsRef;
    hook?.update(auto.checked,!!t?.autoBlock&&auto.checked);
    const waiting=auto.checked&&!ready;
    const val=Number(floor.value);
    const validFloor=val>=.1&&val<=100&&Math.round(val*10)/10===val;
    const validThreshold=Number.isInteger(+threshold.value)&&+threshold.value>=90&&+threshold.value<=100;
    guide.hidden=legacy||!validFloor;
    if(!guide.hidden){
      const n=(validation[metric].findLast(([f])=>f<=Math.round(val*10))??[0,0])[1];
      estimate.textContent=metrics[metric]+'低于 '+val+'% 时，公开样本中有 '+n+' / '+validation.usable+' 轮会触发。';
    }
    if(validFloor)slider.value=String(val);
    readout.textContent=(validFloor?floor.value:'—')+'%';
    for(const b of presets.children)b.setAttribute('aria-pressed',String(val===Number(b.value)));
    hint.textContent=legacy?'旧规则要求首位为其他型号且达到严重阈值、预期不超过 5%，连续指向同系列候选才触发。可切到「预期型号」直接设置可信度下限。':
      metric==='expected'?'按预期型号的分数判断。比如预期 GPT-6.3，检测为 GPT-5.5，即使同系列也可能触发。':
      '只看排名第一的分数。即使第一名是其他型号，只要分数足够高也会放行。';
    const previous=t?.latest;
    const value=metric==='expected'?previous?.expectedProbability:previous?.confidence;
    const recent=previous?.scored&&!previous.replay&&target===t.expected&&Number.isFinite(value);
    const sample=recent?value:(metric==='expected'?0.393:0.602);
    example.hidden=legacy||needsRef;
    example.textContent=!validFloor?'请输入 0.1 到 100 之间的数值，最多一位小数。':(recent?'按上轮试算 · ':'示例 · ')+metrics[metric]+' '+percentage(sample)+
      (below(sample,val)?'，会触发。':'，不会触发。');
    const draft={...t,rule:metric,floor:val,expected:target,threshold:Number(threshold.value),
      required:Number(required.value),autoBlock:auto.checked};
    const issue=t?.work&&workIssue(draft,t.work.recovery);
    const protectedWork=!!t?.work&&!issue;
    protectionHint.hidden=!t?.work;
    protectionHint.textContent=issue?'此修改会关闭工作保护并取消待继续会话。'+issue:protectedWork?
      '工作保护已开启。低分先预警，连续指向同一其他型号且首位 ≥ '+minWinner(t)+'%、预期 ≤ 5% 才停止。更改规则会取消待继续会话。':'';
    if(issue)draft.work=null;
    if(protectedWork){
      example.textContent=example.textContent.replace('，会触发。','，达到预警线。');
      guide.hidden=true;
    }
    const preview=t&&history.length&&!needsRef&&(legacy?validThreshold:validFloor)?simulationPreview(draft,history):null;
    simulation.replaceChildren(...(preview?[preview]:[]));
    const one=auto.checked&&required.value==='1';
    cost.hidden=!auto.checked;
    cost.textContent=protectedWork?'完整采样沿用原计划，异常与恢复期间不加测。':one?'单轮决定可能误禁。有疑虑可改为连续 2 轮，禁用后需手动恢复。':
      '已开启定时的任务在触发后会提前复查，仍受 24 小时轮次上限约束。';
    onChange?.(draft);
    summary.replaceChildren(el('strong','',needsRef?'缺少精确参考型号':waiting?'等待防护授权':auto.checked?
      protectedWork?'连续 '+required.value+' 轮强错配后禁用并停止会话':required.value==='1'?'触发 1 轮就自动禁用':'连续触发 '+required.value+' 轮后禁用':'仅告警'),
      note(needsRef?'请指定参考型号，或选择「首位候选」后开启。':waiting?'完成上方接入与授权并保存后，才会开始自动禁用。':other?'此 Agent 暂无按模型拦截接口。':
        !auto.checked?'保留检测记录和告警，不会自动禁用模型。':
        codex?'拦截同一 Codex Home 内相同模型 ID 的新提交。临时会话和关闭钩子的客户端不受影响。':'仅拦截经本机防护通道发送的新请求。'));
  }
  for(const n of [50,70,75,90,95]) {
    const b=button(n+'%',null,()=>{floor.value=n;sync();},'preset');b.value=n;presets.append(b);
  }
  floor.oninput=sync;
  threshold.oninput=sync;
  slider.oninput=()=>{floor.value=slider.value;sync();};
  auto.onchange=()=>{sync();if(auto.checked&&hook&&!hook.ready())hook.open();};
  required.onchange=sync;

  function draft(){
    return {rule:metric,floor:Number(floor.value),threshold:Number(threshold.value),
      required:Number(required.value),autoBlock:auto.checked};
  }
  const panel=el('div','policy',el('div','line',el('h3','',icon('shield'),dedicated?' 触发条件':' 禁用规则'),other?null:autoToggle),
    missing,hook?.panel,migration,
    protectionHint,modes,hint,floorBox,legacyBox,example,field('触发轮次',required),simulation,guide,summary,cost,
    note('比较使用未舍入的数值。截断、无校准、失败、超时或取消不触发。'));
  return {panel,async init(){
    await hook?.init();
  },update(id) {
    target=id;sync();
  },draft,apply(d){
    metric=d.rule;floor.value=String(d.floor);threshold.value=String(d.threshold);required.value=String(d.required);
    if(d.autoBlock!==undefined)auto.checked=d.autoBlock;
    sync();
  },values(){
    if(auto.checked)hook?.requireReady();
    return draft();
  }};
}

export async function ruleDialog({t,state,button,call,popup,refresh,notify,enable=false}) {
  const same=state.tasks.filter(x=>x.id!==t.id&&!!x.native===!!t.native&&
    (x.agent||'codex')===(t.agent||'codex'));
  const summary=note(),list=el('div','scopeList'),explain=note();
  const scope=el('details','scope',el('summary','','同时应用到其他任务'),explain,list);
  const current=el('div','policyTarget',el('div','',el('b','',t.name),note(t.agentName||'其他接口',' · ',t.model)),
    el('span','badge',t.blocked?'已禁用':t.autoBlock?'已开自动禁用':'仅告警'));
  const checks=same.map(item=>{
    const pick=check('同时修改 '+item.name);
    const node=el('label','scopeChoice',pick,el('span','',el('b','',item.name),note(item.model)),
      el('small','',item.autoBlock?'自动禁用':'仅告警'));
    list.append(node);
    pick.onchange=updateSummary;
    return {item,pick,node};
  });
  const chosen=()=>[t,...checks.filter(x=>x.pick.checked).map(x=>x.item)];
  function updateSummary() {
    const n=chosen().length;
    summary.textContent=n>1?'将覆盖 '+n+' 个任务的禁用规则，保留各自的定时和额度。':'只更改当前任务。';
    summary.classList.toggle('low',n>1);
  }
  function updateScope(draft){
    const stateTag=current.querySelector('.badge');
    const pending=draft.autoBlock!==t.autoBlock;
    stateTag.textContent=t.blocked?'已禁用':pending?'待保存':t.autoBlock?'已开自动禁用':'仅告警';
    stateTag.classList.toggle('running',pending&&!t.blocked);
    const needsTarget=draft.rule!=='top';
    explain.textContent='仅显示同一 Agent 的任务。运行中、排队中'+(needsTarget?'或缺少精确参考':'')+'的任务不可选。';
    for(const {item,pick,node} of checks){
      pick.disabled=state.active?.id===item.id||!!state.batch?.ids?.includes(item.id)||needsTarget&&!item.expected;
      if(pick.disabled)pick.checked=false;
      node.classList.toggle('unavailable',pick.disabled);
    }
    updateSummary();
  }
  const editor=policyEditor({t,button,call,refresh,history:state.events,onChange:updateScope,dedicated:true,enable});
  editor.update(t.expected);
  const panel=el('div','form',current,editor.panel,same.length?scope:null,same.length?summary:null);
  popup('禁用规则',panel,'保存规则',async()=>{
    const values=editor.values();
    const tasks=chosen();
    if(values.rule!=='top'&&!t.expected)throw new Error('此任务没有精确参考，请使用首位候选，或在检测设置中指定参考型号。');
    async function save(){
      const {count}=await call('setPolicy',{...values,items:tasks.map(({id,revision})=>({id,revision})),confirmBatch:tasks.length>1});
      await refresh(t.id);
      notify(count?'已更新 '+count+' 个任务。规则从下一轮生效。':'配置没有变化。');
    }
    if(tasks.length===1)return save();
    const limit=values.rule==='severe'?'首位 ≥ '+values.threshold+'%':metrics[values.rule]+' < '+values.floor+'%';
    return {review:{title:'确认修改 '+tasks.length+' 个任务？',content:[
      el('h3','',limit+' · '+values.required+' 轮 · '+(values.autoBlock?'自动禁用':'仅告警')),
      note('自下一轮生效，修改规则将清零对应任务的连续计数。不会立即检测或追溯禁用。'),
      tasks.some(t=>t.work)?el('div','warning','规则变化会取消待继续会话。不兼容的规则会关闭工作保护。'):null,
      ...tasks.map(item=>el('div','scopeChoice',icon('shield'),el('span','',el('b','',item.name),note(item.model)),
        el('small','',item.autoBlock?'原为自动禁用':'原为仅告警')))
    ],label:'确认应用',save,style:values.autoBlock?'danger':'primary'}};
  },'primary',null,'shield');
  await editor.init();
}
