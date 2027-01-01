import {el,icon,input,note,field,select,check} from './ui.mjs';
import {percentage,labels,resultName} from '../shared/rules.mjs';
import {stamp,duration,swatch} from './insights.mjs';
import {archiveLabel,archiveSummary,archiveTitle,historyActions,archiveCache} from './archive.mjs';

const operation={created:'创建任务',edited:'修改设置',policy:'修改规则',paused:'暂停定时',resumed:'启用定时',blocked:'手动禁用',
  restored:'手动恢复',rotated:'轮换令牌',workSettings:'工作保护',workStopped:'会话中断核对',
  workResumed:'会话继续核对',workCancelled:'取消自动继续',recovered:'模型自动恢复'};
export const badge=value=>el('span','badge '+value,labels[value]||operation[value]||value);
export const recordTitle=e=>(e.archiveId?archiveLabel(e.archiveReason)+' · ':'')+(e.agentName?e.agentName+' · ':'')+e.name;
export const eventLabel=e=>e.type==='probe'?e.auto?'blocked':e.recovered?'recovered':resultName(e):e.type;
export const taskTitle=t=>(t.native?(t.agentName||'Codex')+' · ':'')+t.name;
const needsReview=e=>e.auto||['severe','mismatch','uncertain','related','error','replay','low'].includes(resultName(e));
const stat=(title,value)=>el('div','',note(title),el('strong','',value));
const displayTime=e=>stamp(e.time).split(' ').at(-1);
const cols=(...children)=>el('div','line',...children);

export function compare(rows,{popup,button,show,download}) {
  const batch=rows[0]?.batchId&&rows.every(e=>e.batchId===rows[0].batchId);
  const ordered=batch?[...rows].sort((a,b)=>a.batchIndex-b.batchIndex):[...rows].sort((a,b)=>a.time-b.time);
  const body=el('div','compareBody');
  const scored=ordered.filter(e=>e.scored);
  const low=ordered.filter(e=>e.policy?.hit);
  const delta=(key)=>{
    if(ordered.length!==2||!ordered.every(e=>e.scored&&Number.isFinite(e[key])))return null;
    const change=(ordered[1][key]-ordered[0][key])*100;
    return (change>0?'+':'')+change.toFixed(1)+' 个百分点';
  };
  const changes=ordered[0]?.expected&&ordered.every(e=>e.expected===ordered[0].expected)?delta('expectedProbability'):null;
  const render=()=>{
    body.replaceChildren(
      el('div','reportStats',stat('可判定',scored.length+' / '+ordered.length),stat('触发规则',String(low.length)),stat('已自动禁用',String(ordered.filter(e=>e.auto).length))),
      note(batch?'同一批次使用相同的三组挑战。各模型的预期型号和禁用配置可能不同。':
        '按时间从早到晚对比。不同轮次的随机挑战可能不同。'),
      changes?el('div','changeNote','预期型号 '+ordered[0].expected+' 的可信度变化 '+changes):null,
      ...ordered.map((e,i)=>{
        const metric=(name,value)=>{
          const bar=el('progress');bar.max=1;bar.value=value??0;bar.setAttribute('aria-label',name+' '+percentage(value));
          return el('div','compareBar',el('span','',name),bar,el('strong','',percentage(value)));
        };
        return el('section','compareEntry',cols(el('b','',(i+1)+' · '+recordTitle(e)),badge(eventLabel(e))),
          cols(el('div','',note(stamp(e.time)+' · '+duration(e.duration)),el('code','',e.model)),swatch(e.palette)),
          e.candidate?el('div','',note('首位 '+e.candidate),metric('首位候选',e.confidence),
            e.expected?metric('预期型号',e.expectedProbability):null):note(e.reason),
          e.policy?.unavailable?note('防护未就绪'):null,
          button('查看第 '+(i+1)+' 条详情','file',()=>show(e),'plain'));
      }),
      button('导出对比 JSON','download',()=>download('fingerprint-comparison-'+ordered[0].time+'.json',{sameBatch:!!batch,events:ordered})));
  };
  render();
  popup(batch?'同题对比 · '+ordered.length+' 个模型':'检测对比 · '+ordered.length+' 轮',body,null,null,'primary',null,'trend');
}

export function historyView(ctx) {
  const {button,show,download}=ctx;
  let scope='probes',query='',taskId='',agent='',outcome='',period='',page=0,selection=new Set(),comparing=false;
  const owner=e=>e.archiveId||e.id;
  const rid=e=>owner(e)+'-'+(e.eventId||e.time);
  const cache=archiveCache(ctx.call);
  let source='all';
  let prev;
  const modelLabel=t=>t.native?t.agentName||'Codex':'其他接口';
  const group=t=>t.native?t.agent||'codex':'@external';
  const size=10;
  function render(state){
    const archives=state.archives??[];
    if(!archives.length)source='all';
    let all=[],probes=[],loading=false;
    function merge(){
      all=[...state.events,...cache.collect(archives)].sort((a,b)=>b.time-a.time);
      probes=all.filter(e=>e.type==='probe');
      const available=new Set(probes.map(rid));
      selection=new Set([...selection].filter(k=>available.has(k)));
    }
    merge();
    const tasks=[...state.tasks,...archives].sort((a,b)=>ctx.order(group(a))-ctx.order(group(b)));
    const groups=new Map(tasks.map(t=>[group(t),modelLabel(t)]));
    if(!groups.has(agent))agent='';
    if(!tasks.some(t=>t.id===taskId))taskId='';
    const container=el('section','card historyView'),rows=el('div','reportList');
    const actions=historyActions(ctx,(id,tab)=>{
      source=id?'archive':'all';taskId=id;agent=query=period=outcome='';scope=tab;
      page=0;comparing=false;selection.clear();
    });
    const filters=el('div','reportFilters');
    const origin=el('div','switchRail archiveRail'),selectedArchive=el('div','archiveDetails');
    const readState=el('div','archiveRead');
    const within=t=>(source==='all'||(source==='archive')===!!t.archive)&&(!agent||group(t)===agent);
    for(const [id,title] of [['all','全部'],['live','当前任务'],['archive','已归档']]){
      const b=button(title,null,()=>{
        source=id;taskId=agent='';grouping.value='';resetTasks();resetPage();
      },'rail');
      if(id==='archive')b.append(el('span','navCount',String(archives.length)));
      b.dataset.source=id;origin.append(b);
    }
    origin.hidden=!archives.length;
    const count=note();
    const search=input('搜索检测历史',query,'搜索任务、型号、候选或错误','search');
    const tabs=el('div','switchRail');
    const tools=el('div','row historyTools'),summary=el('div','row');
    const pick=select('按任务筛选',[],taskId);
    const status=select('按状态筛选',[['','全部状态'],['attention','需要关注'],['match','符合预期'],['mismatch','型号不符'],['severe','严重不符'],
      ['identified','仅排名'],['hit','触发规则'],['blocked','自动禁用'],
      ['uncertain','证据不足'],['replay','疑似重放'],['error','请求失败'],['cancelled','已取消']],outcome);
    const grouping=select('历史 Agent',[['','全部 Agent'],...groups],agent);
    const day=select('时间范围',[['','全部时间'],['1','近 24 小时'],['7','近 7 天'],['30','近 30 天']],period);
    function resetTasks(){
      const choices=tasks.filter(within);
      if(!choices.some(x=>x.id===taskId))taskId='';
      pick.replaceChildren(...select('任务',[['','全部任务'],...choices.map(t=>[t.id,t.archive?archiveTitle(t):taskTitle(t)])],taskId).children);
      pick.value=taskId;
    }
    const resetPage=()=>{page=0;draw();};
    search.oninput=()=>{query=search.value;resetPage();};
    grouping.onchange=()=>{agent=grouping.value;resetTasks();resetPage();};
    pick.onchange=()=>{taskId=pick.value;resetPage();};
    status.onchange=()=>{outcome=status.value;resetPage();};
    day.onchange=()=>{period=day.value;resetPage();};
    resetTasks();
    filters.append(...(groups.size>1?[grouping]:[]),pick,status,day);
    const reset=button('清除筛选',null,()=>{
      source='all';query=taskId=agent=outcome=period='';search.value=grouping.value=status.value=day.value='';
      resetTasks();resetPage();
    },'plain');
    const compareSelected=button('查看对比','stack',()=>compare(probes.filter(e=>selection.has(rid(e))),ctx),'primary');
    const choose=button('选择对比','stack',()=>{comparing=!comparing;selection.clear();draw();});
    function drawSelection(){
      summary.replaceChildren();
      if(comparing){
        compareSelected.disabled=selection.size<2;
        summary.append(note('已选 '+selection.size+' / 12'),compareSelected,button('取消对比',null,()=>{comparing=false;selection.clear();draw();},'plain'));
      }
    }
    for(const [key,label] of [['probes','检测报告'],['actions','操作记录']]){
      const b=button(label,null,()=>{scope=key;comparing=false;selection.clear();resetPage();},'rail');
      b.dataset.scope=key;tabs.append(b);
    }
    function report(e){
      const probe=e.type==='probe',title=recordTitle(e);
      const id=rid(e);
      const tick=check('对比 '+title+' '+stamp(e.time),selection.has(id));
      const selectRecord=()=>{
        if(selection.has(id))selection.delete(id);
        else if(selection.size===12) {ctx.notify('每次最多对比 12 条记录。',true);tick.checked=false;return;}
        else selection.add(id);
        tick.checked=selection.has(id);line.classList.toggle('picked',tick.checked);drawSelection();
      };
      tick.onchange=selectRecord;
      const open=button((probe?'检测详情':'操作详情')+' '+title+' '+stamp(e.time),null,()=>comparing?selectRecord():show(e),'recordOpen');
      const times=probe?(e.trigger==='scheduled'?'定时':'手动')+' · '+duration(e.duration):operation[e.type];
      const detail=e.candidate?'首位 '+e.candidate+(Number.isFinite(e.confidence)?' · '+percentage(e.confidence):''):e.reason;
      const value=e.expected&&Number.isFinite(e.expectedProbability)?el('div','reportScore',note('预期可信度'),el('strong',e.policy?.hit?'low':'',percentage(e.expectedProbability))):null;
      open.replaceChildren(el('div','reportWhen',el('time','',displayTime(e)),note(times)),
        el('div','reportInfo',el('b','',title),note(detail)),value,badge(eventLabel(e)));
      const line=el('div','recordLine'+(tick.checked?' picked':''),
        comparing?tick:null,open);
      if(!comparing&&e.batchId){
        const peers=probes.filter(x=>x.batchId===e.batchId);
        if(peers.length>1)line.append(button('同批对比','stack',()=>compare(peers,ctx),'plain batchCompare'));
      }
      return line;
    }
    function draw(){
      status.hidden=scope!=='probes';
      for(const b of tabs.children)b.setAttribute('aria-pressed',String(scope===b.dataset.scope));
      const terms=query.trim().toLowerCase().split(/\s+/);
      for(const b of origin.children)b.setAttribute('aria-pressed',String(source===b.dataset.source));
      const choices=tasks.filter(within),ids=new Set(choices.map(t=>t.id));
      const archive=choices.find(t=>t.archive&&t.id===taskId)??(source==='archive'&&choices.length===1?choices[0]:null);
      selectedArchive.replaceChildren();
      if(archive){
        selectedArchive.append(cols(el('div','',el('b','',archiveTitle(archive)),note(archiveSummary(archive))),actions.purge(archive)));
      }else if(source==='archive'&&choices.length>1)selectedArchive.append(note('选择一份任务归档，可查看记录总数并单独清除。'));
      const events=all.filter(e=>{
        if((e.type==='probe')!==(scope==='probes')||!ids.has(owner(e))||taskId&&owner(e)!==taskId)return false;
        if(period&&e.time<state.serverTime-Number(period)*86400000)return false;
        if(scope==='probes'&&outcome){
          if(outcome==='attention'?!needsReview(e):outcome==='hit'?!e.policy?.hit:outcome==='blocked'?!e.auto:e.status!==outcome)return false;
        }
        const text=[e.name,e.agentName,e.expected,e.candidate,e.model,e.reason,labels[eventLabel(e)]].join(' ').toLowerCase();
        return terms.every(k=>text.includes(k));
      });
      count.textContent=events.length+' 条记录'+(loading?' · 正在读取归档':'');
      reset.hidden=!(source!=='all'||query||taskId||agent||scope==='probes'&&outcome||period);
      tools.replaceChildren(...(scope==='probes'&&!comparing&&probes.length>=2?[choose]:[]));
      if(events.length&&!loading)tools.append(button('导出摘要','download',()=>download('fingerprint-history.json',{built:state.built,events}),'plain'));
      const pages=Math.ceil(events.length/size);
      page=Math.max(0,Math.min(page,pages-1));
      rows.replaceChildren();drawSelection();
      let key='';
      for(const e of events.slice(page*size,(page+1)*size)){
        const date=new Date(e.time).toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});
        if(date!==key){rows.append(el('h3','dayHeader',date));key=date;}
        rows.append(report(e));
      }
      if(!events.length&&!loading)rows.append(el('div','empty',icon('back'),el('h3','',reset.hidden?'暂无记录':'没有符合条件的记录'),
        note(reset.hidden?'完成一轮检测后，可在这里回看结果。':'试试其他日期、型号或状态。')));
      if(pages>1){
        const go=i=>{page=i;draw();container.scrollIntoView({block:'start'});};
        const previous=button('上一页',null,()=>go(page-1)),next=button('下一页',null,()=>go(page+1));
        previous.disabled=page===0;next.disabled=page>=pages-1;
        rows.append(cols(previous,note('第 '+(page+1)+' / '+pages+' 页'),next));
      }
    }
    container.append(cols(tabs,tools),origin,el('div','historyQuery',el('div','searchBar',icon('search'),search),filters),
      readState,selectedArchive,cols(el('div','row',count,reset),summary),rows,
      el('div','line archiveFoot',note('当前任务共保留最近 200 条摘要，最近 50 条可看 7 天内的样本。删除任务或更换模型时，现有记录和可用样本会另存为归档，直至单独清除。'),actions.recover));
    const active=()=>prev===container&&container.isConnected;
    async function load(){
      loading=true;readState.replaceChildren();draw();
      const failed=await cache.load(archives,active);
      if(!active())return;
      loading=false;merge();
      if(failed.length)readState.append(el('div','warning','有 '+failed.length+' 份归档暂时无法读取，列表仅包含已加载的记录。',button('重试',null,load)));
      draw();
    }
    prev=container;loading=archives.some(a=>!cache.has(a.id));draw();
    if(loading)queueMicrotask(()=>{if(active())void load().catch(e=>ctx.notify(e.message,true));});
    return container;
  }
  return {render,open(id=''){source='all';taskId=id;scope='probes';query=agent=outcome=period='';page=0;selection.clear();comparing=false;},
    editing:()=>{
      const focused=prev?.getRootNode().activeElement;
      return !!focused&&prev.contains(focused)&&focused.matches('input,select');
    }};
}
