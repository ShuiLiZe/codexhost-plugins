import {el,icon,input,field,select,note,check,toggle} from './ui.mjs';
import {stamp} from './insights.mjs';
import {isWork,canReview,busyAction,minWinner,workIssue,resumeHours} from '../shared/work.mjs';

const line=(...items)=>el('div','line',...items);
const column=(value,label)=>el('div','workStat',el('b','',value),note(label));
const waitFor=t=>resumeHours.find(h=>h*60>2*t.interval+5)??24;
const compactSchedule=t=>t.interval+' 分钟 · '+t.limit+' 轮 / 24 小时';
export function workCard({t,ready,busy,button,popup,mutate,notify,configure,rules}) {
  const enabled=isWork(t),i=t.incident,checking=canReview(t),acting=busyAction(t);
  const reviewDefault=Math.min(100,Math.max(75,Math.floor(t.floor)+1));
  function settings(){
    const on=check('停止异常会话并自动继续',true);
    const recovery=input('恢复线（%）',t.work?.recovery??reviewDefault,'','number');
    recovery.min=70;recovery.max=100;recovery.step=1;
    const hours=select('自动继续有效期',resumeHours.map(h=>[String(h),h+' 小时']),String(t.work?.hours||waitFor(t)));
    for(const o of hours.options)o.disabled=Number(o.value)*60<=2*t.interval+5;
    const sampling=select('采样方式',[['serial','逐组采样（推荐）'],['parallel','三组并行']],t.work?.parallel?'parallel':'serial');
    const pacing=note();
    const sampler=el('div','form',field('采样方式',sampling),pacing);
    const preview=el('div','workGuide');
    const grid=el('div','grid',field('恢复线（%）',recovery),field('自动继续有效期',hours));
    const risk=el('div','warning');
    const refresh=()=>{
      grid.hidden=sampler.hidden=!on.checked;
      pacing.textContent=sampling.value==='parallel'?'同时发出 3 组请求，可能触发线路并发限制。任一组失败，本轮不判定。':
        '每次只请求一组，完成后再请求下一组。单组超时 '+(t.timeout??120)+' 秒，失败不自动补发。';
      const issue=on.checked?workIssue(t,Number(recovery.value)):'';
      const parts=on.checked?[
        ['1','预警','预期型号低于 '+t.floor+'% 会告警，按原计划复查。'],
        ['2','停止','连续 '+t.required+' 轮均指向同一个非预期型号，首位 ≥ '+minWinner(t)+'%、预期 ≤ 5% 才禁用并中断。'],
        ['3','继续','预期型号连续 2 轮排第一且达到 '+(recovery.value||'—')+'%，只在守卫中断的原会话提交一次继续指令。']
      ]:[];
      preview.hidden=!on.checked;
      preview.replaceChildren(...parts.map(([step,label,desc])=>el('div','workGuideRow',el('span','',step),el('div','',el('b','',label),note(desc)))));
      const warnings=[];
      if(issue)warnings.push(issue);
      if(!on.checked)warnings.push('关闭后保留自动禁用，恢复普通判定和复检间隔。已禁用的模型需手动恢复。');
      if(t.blocked&&on.checked)warnings.push(t.automated?'保留当前禁用，重新累计健康轮次，不追溯停止。':'手动禁用期间不会自动解禁。');
      if(i?.waiting)warnings.push('更改设置会取消本次 '+i.waiting+' 个待继续会话。');
      risk.hidden=!warnings.length;risk.textContent=warnings.join(' ');
    };
    on.onchange=sampling.onchange=recovery.oninput=refresh;refresh();
    popup('工作保护设置',el('div','form',
      el('div','policyTarget',el('div','',el('b','','Codex · '+t.model),note(compactSchedule(t)))),
      toggle('停止异常会话并自动继续',on,true),grid,sampler,preview,risk,
      note('每轮 3 组完整指纹可能计费，异常与恢复期间均不加测。持续错配约需 '+((t.required-1)*t.interval)+' 至 '+(t.required*t.interval)+' 分钟确认，另计采样耗时。'),
      note('只处理此 Host 上同 ID 的普通 Codex 会话。停止无法撤销已执行的操作。恢复会开始新一轮，先检查进程、文件和已有改动，可能消耗模型额度。'),
      note('群聊、相关联的等待任务、待审批、已被接手或超时的会话留给你检查。不会换模型或转交。')),
      '保存工作保护',async()=>{
        const issue=on.checked?workIssue(t,Number(recovery.value)):'';
        if(issue)throw new Error(issue);
        if(enabled===on.checked&&(!enabled||Number(hours.value)===t.work.hours&&Number(recovery.value)===t.work.recovery&&(sampling.value==='parallel')===!!t.work.parallel)){
          notify('工作保护设置没有变化。');return;
        }
        await mutate('setWork',t,{enabled:on.checked,recovery:Number(recovery.value),hours:Number(hours.value),parallel:sampling.value==='parallel',
          consent:true,reviewExisting:!!t.automated});
        notify(on.checked?'已开启工作保护，检测频率保持不变。':'已关闭工作保护。');
      },'primary',null,'shield');
  }
  function abandon(){
    popup('取消本次自动继续？',[el('code','',t.model),note('不再向等待中的会话发送继续指令。已经提交的指令不会撤回，模型仍会按原计划复查。')],
      '确认取消继续',()=>mutate('cancelContinue',t),'danger');
  }
  const missing=workIssue(t,reviewDefault);
  const adjust=button(enabled?'工作保护设置':'设置工作保护','settings',settings,'plain');
  let next=adjust;
  if(!enabled&&(missing||!ready)){
    next=!ready||t.scheduled&&(!t.autoBlock||t.rule!=='expected'||t.required<2)?
      button('设置禁用规则','shield',()=>rules(t,true),'plain'):
      button('设置定时检测','clock',()=>configure(t),'plain');
    if(!t.expected||t.floor>=100)next=button('修改检测设置','edit',()=>configure(t),'plain');
  }
  next.disabled=!!busy||acting;
  const card=el('section','workCard'+(enabled?' enabled':'')+(checking?' checking':''));
  card.setAttribute('aria-label','工作保护');
  const title=el('b','workTitle',icon('test'),'工作保护');
  if(!enabled){
    card.append(line(title,next),note(!ready?'接入并信任 Codex 防护后可使用。':missing||'可在连续强错配时停止同模型会话，恢复后在原会话继续。'));
    return card;
  }
  const notice=i?.failed?'宿主未确认操作结果，请人工检查。':i?.skipped?i.skipped+' 个会话未自动处理，请人工检查。':'';
  const status=acting?i.phase==='stopping'?'正在核对并中断':'正在提交继续指令':
    checking?'恢复验证 '+i.healthy+' / 2':t.blocked?'手动禁用':t.strikes?'异常确认 '+t.strikes+' / '+t.required:
    t.latest?.policy?.warning&&t.latest.policy.work?'低分预警':i?.phase==='finished'?'已恢复':'已开启';
  const count=t.activity?.unavailable?'—':t.activity?.count==null?'核对中':String(t.activity.count);
  const deadline=i?.waiting?' · 截止 '+stamp(i.expires):'';
  const hint=checking?i.cancelled?'本次自动继续已取消，仍将复查模型。':i.legacy?'原禁用仅作恢复检测，不追溯中断。':
    '预期型号连续两轮排第一且 ≥ '+t.work.recovery+'% 后恢复'+deadline+'。':
    t.blocked?'请手动恢复。':t.activity?.unavailable?'暂时无法核对本机会话，检测计划保持不变。':
    '本机核对不消耗模型额度。预期型号连续两轮排第一且 ≥ '+t.work.recovery+'% 可恢复。';
  card.append(line(el('div','row',title,el('span','workBadge',status)),adjust),
    el('div','workStats',checking||acting?column(String(i.stopped),'已中断'):column(count,'同模型运行中'),
      checking||acting?column(String(i.waiting),'待继续'):column(i?.phase==='finished'?String(i.resumed):String(t.required),i?.phase==='finished'?'上次已继续':'停止所需轮次'),
      column(t.interval+' 分钟',t.work?.parallel?'三组并行':'逐组采样')),
    note(hint));
  if(notice)card.append(el('div','warning',notice));
  if(i&&!i.cancelled&&(i.waiting||acting))card.append(line(note('只回到原会话，不换模型。'),button('取消自动继续','stop',abandon)));
  if(t.dueAt)card.append(line(note(t.resume?'额度用尽，最早 '+stamp(t.dueAt):'下轮 '+stamp(t.dueAt)),note('剩余 '+t.remaining+' / '+t.limit+' 轮')));
  return card;
}
