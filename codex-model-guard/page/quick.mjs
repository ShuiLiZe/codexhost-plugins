import {planText,ruleText} from '../shared/defaults.mjs';
import {el,icon,note,input,check,field,select,toggle} from './ui.mjs';
import {labels,percentage,taskState,needsReview} from '../shared/rules.mjs';
import {fingerprint,stamp} from './insights.mjs';
import {modelMark} from './results.mjs';
import {findItem} from './picker.mjs';

const routeName=m=>{
  const [a,b]=m.label.split(/\s+[·|｜]\s+/);
  if(a&&b)return a;
  if(m.id.includes('/'))return m.id.split('/')[0];
  return '默认线路';
};
const key=(a,id)=>JSON.stringify([a,id]);
const pageSize=6;
export function quickPanel({button,call,openTasks,other,notify,current,popup,demo,editDefaults}) {
  const panel=el('section','quickLayout');
  let rows=[],binding='',query='',loading=false,saving=false,agent='codex',name='Codex',groups=[],route='',index=0;
  const chosen=new Map();
  const search=input('搜索当前 Agent 的模型','','搜索名称或模型 ID','search');
  const list=el('div','modelList'),filters=el('div','groupFilters'),pager=el('div','line pager');
  const sub=note('正在读取已启用的 Agent…'),warning=note();
  sub.setAttribute('role','status');
  const total=el('strong','chosenCount');
  const cost=note();
  const reload=button('重新读取模型','refresh',()=>load(true),'plain',true);
  const agentSearch=button('查找 Agent','search',()=>findItem({label:'查找 Agent',button,popup,current:agent,
    items:groups.map(g=>({id:g.id,title:g.name,extra:g.id+' · '+current().tasks.filter(t=>t.native&&(t.agent||'codex')===g.id).length+' 个任务'})),
    select:id=>{if(id!==agent){agent=id;return load(false);}}
  }),'plain',true);
  const clear=button('清空选择',null,()=>{chosen.clear();draw();},'plain');
  const all=button('全选本页','tick',()=>{
    const page=visibleRows().slice(index*pageSize,(index+1)*pageSize);
    if(page.every(m=>chosen.has(key(agent,m.id))))page.forEach(m=>chosen.delete(key(agent,m.id)));
    else for(const m of page){
      const id=key(agent,m.id);
      if(chosen.has(id))continue;
      if(chosen.size>=12){notify('本批已选满 12 个模型。');break;}
      chosen.set(id,{agent,name,model:m.id,label:m.label,binding});
    }
    draw();
  },'plain');
  const schedule=check('新增时开启定时');
  const option=toggle('新增时开启定时',schedule,true);
  const plan=note();
  let defaultsRevision;
  schedule.onchange=controls;
  const prefs=el('div','line quickPrefs',button('任务默认设置','settings',()=>editDefaults(),'plain'),plan);
  const add=button('仅添加任务','plus',()=>submit(false));
  const run=button('开始检测','play',()=>submit(true),'primary');
  const help=el('div','quickHint'),summary=el('div','selectedModels');
  const sizeLabel=note(),related=el('div','recentTask'),emptyQueue=el('div','emptyQueue',fingerprint('idlePrint'),
    el('h3','','选择要检测的模型'),note('沿用已登录的 Agent。每个模型收到相同的三组数字挑战，结果在本机比对。'),
    button('体验样本','spark',demo,'plain'),note('离线演示，不消耗额度'));
  const instructions=el('div','quickControls',el('div','line',total,clear),cost,option,el('div','row',add,run));
  const queue=el('aside','quickSide',el('div','card quickQueue',emptyQueue,summary,instructions),related,
    el('div','card externalBox',button('其他接口与已关联供应商','network',other,'plain'),note('支持 Responses 与 Chat Completions')));
  panel.append(el('div','card quick',
    el('div','line',el('div','',el('h2','','选择 Agent 和模型'),sub),el('div','lookupActions',agentSearch,reload)),warning,prefs,filters,
    el('div','searchBar',icon('search'),search),el('div','line modelActions',sizeLabel,all),
    help,list,pager,note('未收录的型号仅显示排名。切换 Agent 和线路会保留已选模型。')),queue);
  search.oninput=()=>{query=search.value.toLowerCase().trim();index=0;draw();};
  const visibleRows=()=>rows.filter(m=>(!route||routeName(m)===route)&&(m.id+' '+m.label+' '+m.reference).toLowerCase().includes(query));
  function controls(){
    const n=chosen.size;
    total.textContent='已选 '+n+' / 12';
    cost.textContent=n?'共 '+n*3+' 组挑战，可能计费。':'可跨 Agent 勾选，每批最多 12 个。';
    clear.disabled=loading||saving||!n;
    clear.hidden=!n;
    queue.classList.toggle('hasSelection',!!n);
    emptyQueue.hidden=!!n;
    reload.disabled=loading||saving;
    agentSearch.disabled=loading||saving||!groups.length;agentSearch.hidden=groups.length<2;
    add.disabled=loading||saving||!n;
    run.disabled=add.disabled||!!current()?.active;
    search.disabled=loading||saving||!rows.length;
    summary.replaceChildren();
    const visible=visibleRows(),page=visible.slice(index*pageSize,(index+1)*pageSize);
    sizeLabel.textContent=loading?'正在获取目录…':visible.length+' 个模型 · '+visible.filter(m=>m.reference).length+' 个自动匹配';
    all.disabled=loading||saving||!page.length;
    all.classList.toggle('picked',!!page.length&&page.every(m=>chosen.has(key(agent,m.id))));
    const label=all.classList.contains('picked')?'取消本页':'全选本页';
    all.setAttribute('aria-label',label);all.title=label;all.replaceChildren(icon('tick'),label);
    for(const [id,item] of chosen){
      const x=button('移除 '+item.name+' · '+item.label,null,()=>{chosen.delete(id);draw();},'chip');
      x.replaceChildren(el('span','',el('b','',item.label),note(item.name)),icon('close'));x.disabled=loading||saving;
      summary.append(x);
    }
    const state=current(),tasks=state?.tasks??[];
    const d=state.defaults;
    if(defaultsRevision!==d.revision||!n){
      defaultsRevision=d.revision;schedule.checked=d.scheduled;
    }
    const existing=entry=>tasks.find(t=>t.native&&(t.agent||'codex')===entry.agent&&t.binding===entry.binding&&t.model===entry.model);
    const fresh=[...chosen.values()].filter(entry=>!existing(entry)).length;
    option.hidden=!fresh;schedule.disabled=saving||loading;
    const timed=fresh>0&&schedule.checked;
    const addTitle=timed?'添加定时任务':n&&!fresh?'查看已有任务':'仅添加任务';
    add.title=addTitle;add.setAttribute('aria-label',addTitle);add.replaceChildren(icon(timed?'clock':'plus'),addTitle);
    plan.textContent=(d.scheduled?'预选定时':'默认手动')+' · '+d.interval+' 分钟 · '+ruleText(d);
    if(timed)cost.textContent=fresh+' 个新任务 · 间隔 '+d.interval+' 分钟。开始检测只运行一轮。';
    const focus=tasks.find(t=>state.active?.id===t.id)??tasks.find(t=>t.blocked)??tasks.find(needsReview)??tasks[0];
    related.replaceChildren();
    if(focus){
      const live=focus.id===state.active?.id;
      const open=button('查看监测任务',null,()=>openTasks({id:focus.id}),'recentOpen');
      open.replaceChildren(el('div','',note(live?'正在检测':focus.blocked||needsReview(focus)?'需要关注':'监测任务'),
        el('b','',focus.name),note(live?'已完成 '+state.active.done+' / 3 组':labels[taskState(focus)]+(focus.dueAt?' · 下次 '+stamp(focus.dueAt):''))),icon('chevron'));
      related.append(open);
    }
    for(const s of filters.querySelectorAll('select'))s.disabled=loading||saving;
  }
  function draw(){
    controls();
    if(loading)return;
    list.replaceChildren();pager.replaceChildren();
    const visible=visibleRows();
    if(!visible.length&&rows.length)list.append(note('没有找到匹配的模型。'));
    const pages=Math.ceil(visible.length/pageSize);
    index=Math.max(0,Math.min(index,pages-1));
    if(pages>1) {
      const jump=i=>{index=i;draw();list.scrollTop=0;search.scrollIntoView({block:'start'});};
      const prev=button('上一页','prev',()=>jump(index-1)),next=button('下一页','next',()=>jump(index+1));
      prev.disabled=!index||saving;next.disabled=index===pages-1||saving;
      pager.append(prev,note((index+1)+' / '+pages+' 页'),next);
    }
    for(const m of visible.slice(index*pageSize,(index+1)*pageSize)){
      const id=key(agent,m.id);
      const tick=check('选择 '+m.label,chosen.has(id));tick.disabled=saving;
      const task=current()?.tasks.find(t=>t.native&&t.binding===binding&&t.model===m.id);
      const ref=task?task.expected:m.reference;
      const last=task?.latest;
      const row=el('label','modelChoice'+(tick.checked?' picked':''),tick,
        el('div','choiceTitle',el('div','row',ref?modelMark(ref):null,el('b','',m.label),m.default?el('small','defaultModel','默认'):null,
          task?el('small',task.blocked?'low':'defaultModel',task.blocked?'已禁用':task.scheduled?'定时中':'已添加'):null),el('code','',m.id)),
        el('div','choiceInfo',el('span','',ref?(task&&!task.autoReference?'指定 · ':'自动 · ')+ref:'自动识别 · 仅排名'),
          last?note(labels[taskState(task)],last.candidate?' · '+last.candidate+' '+percentage(last.confidence):''):null));
      tick.onchange=()=>{
        if(tick.checked&&chosen.size>=12){tick.checked=false;notify('每批最多选择 12 个模型。',true);return;}
        if(tick.checked)chosen.set(id,{agent,name,model:m.id,label:m.label,binding});else chosen.delete(id);
        row.classList.toggle('picked',tick.checked);controls();
      };
      list.append(row);
    }
  }
  function makeFilters(){
    filters.hidden=!groups.length;
    if(!groups.length){filters.replaceChildren();return;}
    const options=groups.map(g=>[g.id,g.name]);
    if(!agent)options.unshift(['','请选择可用 Agent']);
    const group=select('选择 Agent',options,agent);
    if(!agent)group.options[0].disabled=true;
    group.onchange=()=>{agent=group.value;load(false);};
    filters.replaceChildren(field('Agent',group));
    const routes=new Map();
    for(const m of rows){const r=routeName(m);routes.set(r,(routes.get(r)??0)+1);}
    if(routes.size>1) {
      const byRoute=select('选择线路',[['','全部线路（'+rows.length+'）'],...[...routes].map(([k,n])=>[k,k+'（'+n+'）'])],route);
      byRoute.onchange=()=>{route=byRoute.value;index=0;draw();};
      filters.append(field('线路',byRoute));
    }
  }
  async function load(refresh){
    if(loading||saving)return;
    loading=true;index=0;route='';binding='';query='';search.value='';rows=[];help.replaceChildren();list.replaceChildren();pager.replaceChildren();
    const reloadGroups=refresh!==false||!groups.length;
    if(reloadGroups){
      sub.textContent='正在读取已启用的 Agent…';
      warning.textContent='';groups=[];makeFilters();
    }
    controls();
    try {
      if(reloadGroups){
        const data=await call('agents',{refresh:refresh===true});
        groups=data.items;
        warning.textContent=data.warning;
        const available=new Set(groups.map(g=>g.id));
        const before=chosen.size;
        for(const [id,item] of chosen)if(!available.has(item.agent))chosen.delete(id);
        if(before!==chosen.size)notify('已移除不可用 Agent 的待检选项，已保存任务不变。');
        if(!groups.length){
          agent='';name='';
          sub.textContent='暂无可用 Agent';
          help.append(note('请先在 CodexHost 中启用并登录至少一个有可选模型的 Agent。'),button('重新读取','refresh',()=>load(true)));
          return;
        }
        if(!available.has(agent))agent=groups[0].id;
      }
      name=groups.find(g=>g.id===agent)?.name||agent;
      makeFilters();controls();
      sub.textContent='正在读取 '+name+' 的模型…';
      const data=await call('hostModels',{agent});
      if(!data.models?.length)throw new Error('该 Agent 尚无可用模型，请检查安装与登录状态。');
      binding=data.binding;rows=data.models;
      for(const [id,item] of chosen)if(item.agent===agent&&(item.binding!==binding||!rows.some(m=>m.id===item.model)))chosen.delete(id);
      sub.textContent=groups.length+' 个可用 Agent · 当前 '+rows.length+' 个模型';
      if(agent!=='codex')help.append(note('此 Agent 每轮会建立 3 个可见会话，使用宿主当前账号与权限。'));
    } catch(e) {
      rows=[];binding='';
      if(!groups.length)chosen.clear();
      else {
        groups=groups.filter(g=>g.id!==agent);
        for(const [id,item] of chosen)if(item.agent===agent)chosen.delete(id);
      }
      sub.textContent=(name||'Agent 列表')+' 暂不可用';agent='';
      help.append(el('div','warning',e.message||'请检查本机 CLI。'),button('重新读取','refresh',()=>load(true)));
    } finally {loading=false;makeFilters();draw();}
  }
  async function submit(runNow){
    if(!chosen.size||saving)return;
    const items=[...chosen.values()].map(({agent,model,binding})=>({agent,model,binding,
      revision:current()?.tasks.find(t=>t.native&&(t.agent||'codex')===agent&&t.binding===binding&&t.model===model)?.revision??null}));
    const newItems=items.filter(x=>!x.revision);
    const scheduled=!runNow&&newItems.length>0&&schedule.checked;
    const d=current().defaults;
    const others=items.filter(x=>x.agent!=='codex');
    async function start(){
      saving=true;draw();
      try {
        const result=await call('quick',{items,run:runNow,scheduled,confirmSchedule:scheduled,
          defaultsRevision:d.revision,consent:(runNow||scheduled)&&others.length>0});
        chosen.clear();await openTasks(scheduled?{...result,id:result.ids[items.indexOf(newItems[0])]}:result);
        notify(runNow?'检测已开始，关闭页面后会继续。':scheduled?'已新增 '+result.added+' 个定时任务。':result.added?'已添加 '+result.added+' 个监测任务。':'已定位到现有任务。');
      } finally {saving=false;draw();}
    }
    if(scheduled){
      const visible=newItems.filter(x=>x.agent!=='codex').length;
      popup('确认新增定时任务？',[
        el('h3','',newItems.length+' 个新任务 · '+ruleText(d)),
        note('每个任务'+planText(d)+'。从下一个间隔开始检测，仅告警。没有精确参考时按首位可信度判断。'),
        note('每轮 3 组挑战，这些任务合计上限为 '+d.limit*newItems.length*3+' 组 / 24 小时，可能计费。'),
        visible?el('div','warning',visible+' 个非 Codex 模型将使用对应 Agent 的账号和权限。每个模型每轮新建 3 个独立会话，并保留在宿主历史中。'):null,
        newItems.length!==items.length?note('其余 '+(items.length-newItems.length)+' 个已有任务不会被修改。'):null,
        ...newItems.map(x=>el('code','',chosen.get(key(x.agent,x.model)).name+' · '+x.model))
      ],'确认添加定时任务',start,'primary',null,'clock');
      return;
    }
    const policyCount=items.filter(item=>current()?.tasks.some(t=>t.binding===item.binding&&t.model===item.model&&t.autoBlock)).length;
    if(runNow&&(others.length||items.length>1||policyCount)) {
      popup('使用选定的 Agent 检测？',[
        note('本批共 '+items.length+' 个模型，发送 '+items.length*3+' 组数字挑战，可能产生费用。'),
        others.length?note('非 Codex Agent 将新建 '+others.length*3+' 个独立会话，沿用当前账号与权限，保留在宿主历史中。'):null,
        policyCount?el('div','warning',policyCount+' 个任务开启了自动禁用，本次检测会计入判定。启用工作保护时也可能中断或继续原会话。'):null,
        ...[...chosen.values()].map(m=>el('code','',m.name+' · '+m.model))
      ],others.length?'确认创建并检测':'确认检测',start,'primary',null,'test');
    } else await start();
  }
  async function groupsOnly(ready) {
    try {
      const data=await call('agents');
      if(!loading&&!groups.length){groups=data.items;ready();}
    } catch {}
  }
  return {panel,load,draw,groupsOnly,loaded:()=>loading||!!binding,order:id=>{const i=groups.findIndex(g=>g.id===id);return i<0?groups.length:i;}};
}
