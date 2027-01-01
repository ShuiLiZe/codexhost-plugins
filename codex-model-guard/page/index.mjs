import {workCard} from './work.mjs';
import {busyAction,isWork,canReview} from '../shared/work.mjs';
import {el,icon,input,field,note,select,tabs,present,feedback,productMark} from './ui.mjs';
import {editor} from './form.mjs';
import {defaultsDialog} from './defaults.mjs';
import {planText,ruleText} from '../shared/defaults.mjs';
import {ruleDialog} from './policy.mjs';
import {quickPanel} from './quick.mjs';
import {findItem} from './picker.mjs';
import {ranking} from './results.mjs';
import {demoPanel,offlinePanel} from './lab.mjs';
import {historyView,compare,badge,taskTitle as title,recordTitle,eventLabel} from './reports.mjs';
import {trend,progressSection,timerUpdate,duration,stamp as date} from './insights.mjs';
import {labels,isCodex,taskState as stateName,needsReview,ruleDescription} from '../shared/rules.mjs';

const line=(...parts)=>el('div','line',...parts);
const row=(...parts)=>el('div','row',...parts);
const heading=(text,level=3)=>el('h'+level,'',text);
const usesThread=t=>t.native&&t.agent&&t.agent!=='codex';
const code=text=>el('code','',text);

export async function mount(root,api) {
  const shell=el('main','mg');
  const top=el('header','header'), nav=el('nav','nav'),body=el('div','workspace'),foot=el('footer','');
  const toast=el('div','toast');toast.hidden=true;toast.setAttribute('role','status');
  shell.append(top,nav,body,foot,toast);root.replaceChildren(shell);
  let state,models=[],activeId='',tab='quick',timer,dialog,toastTimer,closed=false,sequence=0,blob,filter='all';
  let offline,quick,taskGroup='',reading=0,deferred=false;
  const pending=new WeakSet();
  const cleanup=()=>{
    if(closed)return;closed=true;
    clearTimeout(timer);clearTimeout(toastTimer);
    if(blob)URL.revokeObjectURL(blob);
    dialog?.close();shell.remove();api.signal?.removeEventListener('abort',cleanup);
  };
  api.signal?.addEventListener('abort',cleanup,{once:true});
  const call=async(method,params={})=>{
    const request=JSON.parse(JSON.stringify(params));
    for(let i=0;i<12;i++){
      const result=await api.backend.invoke(method,request);
      if(closed)throw new Error('页面已关闭。');
      if((method!=='agents'&&method!=='hostModels')||!result?.readToken)return result;
      request.readToken=result.readToken;
    }
    throw new Error('读取目录用时过长，请稍后刷新。');
  };
  const notify=(message,bad=false)=>{
    if(closed)return;
    const out=bad&&dialog?.open?dialog.querySelector('.alert'):toast;
    feedback(out,message,bad);
    if(out===toast){clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true;},5000);}
  };
  async function execute(fn,node) {
    if(node){
      if(node.disabled||pending.has(node))return;
      pending.add(node);node.setAttribute('aria-busy','true');
    }
    try {await fn();}
    catch(e){notify(e?.message||'操作失败，请重试。',true);}
    finally{if(node){pending.delete(node);node.removeAttribute('aria-busy');}}
  }
  function button(text,symbol,fn,cls='',mini=false) {
    const b=el('button',cls+(mini?' mini':''),symbol?icon(symbol):null,mini?null:text);
    b.type='button';b.title=text;b.setAttribute('aria-label',text);
    b.onclick=()=>execute(fn,b);
    return b;
  }
  function popup(title,content,label,fn,style='primary',report,symbol=style==='danger'?'warning':label?'settings':'file') {
    const d=el('dialog','popup sheet');dialog?.close();dialog=d;
    const close=()=>{if(d.open)d.close();};
    const head=heading(title,2),mark=el('span','sheet-icon');
    const alert=el('div','alert feedback');alert.hidden=true;alert.setAttribute('role','alert');
    const setTitle=(name,key,caution)=>{
      d.setAttribute('aria-label',name);
      d.classList.toggle('caution',caution);
      mark.replaceChildren(icon(key));
      head.textContent=name;
    };
    const saving=()=>!!d.querySelector('.sheet-actions .submit[aria-busy]');
    const dismiss=()=>{if(!saving())close();};
    d.addEventListener('cancel',e=>{if(saving())e.preventDefault();});
    // A validation message describes the draft that produced it.
    d.addEventListener('input',()=>{alert.hidden=true;});
    d.addEventListener('change',()=>{alert.hidden=true;});
    const next=label?button(label,style==='danger'?symbol:'save',async()=>{
      alert.hidden=true;
      const result=await fn();
      if(!result?.review){close();return;}
      // Keep unsaved controls alive so Back, Escape and a failed save can
      // return to the exact same draft without re-entering a key.
      const r=result.review,body=d.querySelector('.dialogBody'),footer=d.lastElementChild;
      const scroll=body.scrollTop;
      setTitle(r.title,r.style==='danger'?'warning':'transfer',r.style==='danger');
      body.hidden=footer.hidden=true;
      const details=el('div','dialogBody sheet-body review',r.content);
      const back=()=>{
        alert.hidden=true;details.remove();actions.remove();d.oncancel=null;
        setTitle(title,symbol,style==='danger');body.hidden=footer.hidden=false;
        body.scrollTop=scroll;next.focus({preventScroll:true});
      };
      const cancel=button('返回编辑','prev',back);
      const accept=button(r.label,'save',async()=>{
        alert.hidden=true;cancel.disabled=true;
        try{await r.save();close();}finally{cancel.disabled=false;}
      },'submit '+(r.style||'primary'));
      const actions=el('div','row sheet-actions',cancel,accept);
      d.oncancel=e=>{e.preventDefault();if(!cancel.disabled&&!saving())back();};
      alert.before(details);d.append(actions);cancel.focus({preventScroll:true});
    },'submit '+style):null;
    setTitle(title,symbol,style==='danger');
    const cancel=button(label?'取消':'完成',label?null:'save',dismiss,label?'':'primary');
    if(style==='danger')cancel.autofocus=true;
    const body=el('div','dialogBody sheet-body',content);
    const actions=report?
        row(button('导出 JSON','download',()=>download('fingerprint-'+report.time+'.json',{built:report.built||state.built,event:report})),
          button('返回列表','prev',dismiss,'primary')):row(cancel,next);
    actions.classList.add('sheet-actions');
    d.append(el('div','line sheet-head',mark,head,button('关闭','close',dismiss,'plain',true)),body,alert,actions);
    present(shell,d,()=>{if(dialog===d)dialog=null;});
  }
  function download(name,value) {
    if(blob)URL.revokeObjectURL(blob);
    blob=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json;charset=utf-8'}));
    const a=el('a');a.href=blob;a.download=name;a.hidden=true;shell.append(a);a.click();a.remove();
  }
  const args=t=>({id:t.id,revision:t.revision});
  const mutate=async(method,t,params={})=>{
    await call(method,{...args(t),...params});await synced();
    if(method==='run'||method==='cancel'){clearTimeout(timer);timer=setTimeout(poll,700);}
  };
  function configure(t) {return editor({t,models,call,button,popup,refresh:synced,notify,defaults:state.defaults});}
  function editDefaults(current){return defaultsDialog({defaults:state.defaults,current,call,button,popup,refresh:synced,notify});}
  function rules(t,enable=false){return ruleDialog({t,state,call,button,popup,refresh:synced,notify,enable});}
  function run(t) {
    popup(t.blocked?'复查已禁用的模型':'运行一次指纹检测',[
      heading(title(t)),code(t.model),note('将发送 3 组数字挑战，可能计费。剩余 '+t.remaining+' 轮 / 滚动 24 小时。'),
      usesThread(t)?note('将在宿主内创建 3 个独立会话，沿用 Agent 账号和权限，会话保留在历史中。'):null,
      note(canReview(t)?'手动复查计入恢复轮次。符合条件后可自动解禁，待继续会话将开始新一轮。':
        t.blocked?'复查不会自动恢复通道。':isWork(t)?'手动检测计入工作保护。连续强错配会禁用模型并停止受影响的会话。':t.autoBlock?'手动检测同样计入连续异常。':'本任务仅告警，不会自动禁用。')],
      usesThread(t)?'确认创建并检测':'开始检测',()=>mutate('run',t,{consent:true}),'primary',null,'test');
  }
  function protect(t) {
    const rotate=button('轮换本机令牌','refresh',()=>popup('轮换本机令牌？',note('之前导出的配置将立即失效，需重新导出并导入。'),'轮换',()=>mutate('rotate',t),'danger'));
    popup('接入防护通道',[
      note('本机入口仅允许 '+t.model+'，只拦截经过该入口的新请求。原始直连和正在进行的请求不受影响。'),
      code(t.route||'端口不可用'),heading('与「Codex 第三方 API 供应商」配合'),
      el('ol','',el('li','','下载本地通道 JSON。文件含独立的本机访问令牌，不含上游 API Key。请妥善保管。'),
        el('li','','在供应商插件中导入文件。重复导入时，确认 ID 后选择覆盖。'),
        el('li','','在「Codex 配置」选择“指纹防护 · '+t.name+'”，预览并写入，再重启 CodexHost。')),
      note('请保留已关联的原始供应商，防护通道仍需要它的密钥。停用本插件会让防护地址暂时不可用。'),rotate],
      '下载防护配置',async()=>download('guard-'+t.id+'.json',await call('profile',{...args(t),consent:true})));
  }
  function block(t) {
    popup(t.blocked?'恢复此模型？':'禁用此模型？',[
      heading(t.name),code(t.model),note(canReview(t)?'手动解禁会取消本次自动继续，请自行检查原会话。':t.blocked?'从名单移除，连续异常次数归零。请先确认检测结果与实际服务情况。':
        t.native?'在同一 Codex Home 下拦截该完整模型 ID 的新用户提交，所有同 ID 线路均受影响。不会结束已运行的请求。':
        '本机防护通道将立即拒绝新推理请求，定时检测暂停。原始直连不受影响，可随时手动复查并恢复。')],
      t.blocked?'确认恢复':'确认禁用',()=>mutate('block',t,{blocked:!t.blocked}),t.blocked?'primary':'danger');
  }
  function remove(t) {
    const count=state.events.filter(e=>e.id===t.id).length;
    popup('删除任务？',[heading(t.name),code(t.model),
      el('div','summary',icon('history'),note('保留 '+count+' 条现有记录和可用样本。可从「历史 → 已归档」查看或单独清除。')),
      note(t.native?'停止该任务的定时检测，移除它的禁用规则并取消待继续会话。':'移除本机访问令牌，已导出的防护地址会失效。原始供应商保持不变。')],
      '删除任务',async()=>{await mutate('remove',t);notify(count?'任务已删除。历史已单独归档。':'任务已删除。');},'danger',null,'trash');
  }
  async function detach() {
    const p=await call('hookPreview');
    if(!p.installed)return refresh();
    popup('解除 Codex 防护？',[note('只移除守卫自己的钩子、脚本、名单与在本页面创建的授权，保留其他配置。'),code(p.file),code(p.command)],
      '确认解除',async()=>{await call('hookApply',{install:false,digest:p.digest,consent:true});await synced();},'danger');
  }
  function demo(){return demoPanel({button,popup,call});}
  const reportContext={button,popup,call,refresh:synced,show:showRecord,download,notify,order:id=>quick.order(id)};
  const reports=historyView(reportContext);
  function toHistory(t){reports.open(t.id);tab='history';render();goTop();}
  function goTop(){
    shell.scrollTop=0;
    top.scrollIntoView({block:'nearest'});
  }
  function timeoutDialog(t){
    const seconds=input('单组超时（秒）',t.timeout??120,'','number');
    seconds.min='30';seconds.max='600';
    const presets=[120,180,300,600].map(n=>button(n+' 秒',null,()=>{seconds.value=String(n);}));
    popup('调整采样超时',[heading(t.name),field('每组等待时间 · 30 至 600 秒',seconds),row(...presets),
      note('超时不会触发禁用。保存后从下一轮生效，不会立即请求或重置定时计划。')],
    '保存超时',async()=>{await mutate('setTimeout',t,{timeout:Number(seconds.value)});notify('单组超时已更新。');});
  }
  function errorBox(r,t) {
    const timed=r.timeout||r.status==='error'&&/超时|超过 .* 秒/.test(r.reason);
    const step=r.stage==='parallel'?'并行采样':r.stage==='sampling'?'第 '+(r.done+1)+' 组':r.stage==='preparing'?'连接模型':r.stage==='scoring'?'本地评分':'';
    const subtitle=timed?'等待回复超时':r.status==='cancelled'?'检测已取消':r.status==='replay'?'回复重复':labels[r.status]||'本轮没有排名';
    const text=r.done!=null?'已完成 '+r.done+' / 3 组 · ':'';
    const canAdjust=t&&isCodex(t)&&timed;
    return el('div','failure',el('div','failureIcon',icon(timed?'clock':'test')),el('div','',
      heading((step?step+' · ':'')+subtitle),note(r.reason),
      note(text+duration(r.duration)+' · 本轮未计入禁用'),
      r.tokens?note('已报告 '+r.tokens.toLocaleString()+' tokens'):null),
      canAdjust?button('调整超时','clock',()=>timeoutDialog(t)):null);
  }
  async function showRecord(e) {
    const report=e.hasDetail?await call('historyDetail',{eventId:e.eventId,archiveId:e.archiveId}):e;
    const probe=e.type==='probe';
    const run=probe?(e.trigger==='manual'?'手动':'定时')+'检测 · '+duration(e.duration)+
      (e.tokens?' · '+e.tokens.toLocaleString()+' tokens':''):'';
    popup(probe?'检测详情':'操作详情',[
      line(heading(recordTitle(e)),badge(eventLabel(e))),
      el('div','reportMeta',code(e.model),note(date(e.time)+(run?' · '+run:''))),
      !probe?note(e.reason):e.top?.length?ranking(report,{expected:e.expected,samples:true,button}):errorBox(report),
      probe&&e.top?.length?note(e.reason):null,
      probe&&e.top?.length?note('置信度为当前参考库内的相对概率，无法证明真实型号。'+(e.detectorVersion?' · Dubias '+e.detectorVersion:'')):null
    ],null,null,'primary',probe?report:null);
  }
  function detail(t) {
    const live=state.active?.id===t.id,queued=state.batch?.ids.includes(t.id);
    const status=live?'running':stateName(t),r=t.latest;
    const runBtn=live?button('停止检测','stop',()=>mutate('cancel',t)):
      button(t.blocked?'手动复查':'立即检测','play',()=>run(t),'primary');
    runBtn.disabled=!live&&(!!state.active||!t.remaining||busyAction(t));
    const chart=trend(t,state.events,button,showRecord);
    const cfg=button('编辑任务','edit',()=>configure(t),'plain',true);
    const del=button('删除任务','trash',()=>remove(t),'plain',true);
    const disable=button(t.blocked?'恢复模型':'手动禁用',t.blocked?'back':'lock',()=>block(t),t.blocked?'primary':'plain');
    const toggle=button(t.scheduled?'暂停定时':'开启定时','clock',()=>t.scheduled?isWork(t)?
      popup('暂停定时和工作保护？',note('暂停后会关闭工作保护并取消待继续会话，已禁用模型仍保留在名单中。重新开启定时后，可再次设置工作保护。'),
        '确认暂停',()=>mutate('schedule',t,{scheduled:false}),'danger'):mutate('schedule',t,{scheduled:false}):
      popup('开启定时检测？',[note('每 '+t.interval+' 分钟检测一次，每轮 3 组挑战，可能计费。滚动 24 小时内最多 '+t.limit+' 轮。'),
        usesThread(t)?note('每轮会使用 Agent 的账号和权限自动创建 3 个独立会话，并保留在宿主历史中。'):null],
      '开启定时',()=>mutate('schedule',t,{scheduled:true,consent:true})),'plain');
    const settings=button('禁用规则','settings',()=>rules(t));
    const inspect=button('编辑任务与模型','edit',()=>configure(t),'plain');
    const event=r?.eventId&&state.events.find(e=>e.eventId===r.eventId);
    const peers=event?.batchId?state.events.filter(e=>e.batchId===event.batchId):[];
    const displayRule=canReview(t)?'已拦截新提交，按原计划复查':ruleDescription(t);
    const ready=!t.native||isCodex(t)&&state.hook?.ready;
    const setup=button(t.autoBlock?'检查防护':'开启自动禁用','shield',()=>rules(t,true),'plain startGuard');
    for(const b of [cfg,del,disable,toggle,settings,inspect,setup])b.disabled=!!(live||queued||busyAction(t));
    return el('section','card detail',
      line(el('div','',row(heading(t.name,2),badge(status)),el('p','endpoint',t.native?'CodexHost · '+(t.agentName||'Codex')+(usesThread(t)?'':' · '+t.provider):
        (t.wireApi==='chat'?'Chat Completions':'Responses')+' · '+t.baseUrl)),row(cfg,del)),
      el('div','ident',el('div','',note('请求模型'),code(t.model)),icon('arrow'),el('div','',note(t.autoReference?'自动匹配':'指定参考'),code(t.expected||'仅排名')),runBtn),
      el('div','guardBar',line(el('div','guardIntro',el('b','shieldNote',icon('shield'),t.autoBlock?ready?'自动禁用':'防护未就绪':'仅告警'),
        note(displayRule+(t.autoBlock&&!t.blocked?' · '+t.strikes+' / '+t.required+' 轮':''))),settings),
        isCodex(t)&&(!ready||!t.autoBlock)?el('div','line setupLink',note(ready?'防护已就绪，尚未开启此规则。':
          state.hook?.installed?'已接入，需核对命令授权。':'防护尚未接入，手机上也能开启。'),setup):null),
      t.blocked?el('div','warning',icon('lock'),t.blockReason):null,
      isCodex(t)?workCard({t,ready,busy:live||queued,button,popup,mutate,notify,configure,rules}):null,
      isCodex(t)&&(t.autoBlock||t.blocked)&&!ready?el('div','warning','Codex 防护未就绪，无法拦截。'+(state.hook?.reason||'')):null,
      !live&&r?line(heading('上次检测'),note(date(r.time))):null,
      live?progressSection(state.active):r&&!r.top?.length?errorBox(r,t):ranking(r,{expected:t.expected,button,restored:r?.auto&&!t.blocked,
        load:event?.hasDetail?()=>call('historyDetail',{eventId:r.eventId}):null}),
      !live&&r?.top?.length?line(note(r.reason),event?button('样本详情','file',()=>showRecord(event),'plain'):null):null,
      !live&&chart?chart:null,
      !live&&r?el('div','row taskReportActions',button('查看历史','history',()=>toHistory(t),'plain'),
        peers.length>1?button('同批对比','stack',()=>compare(peers,reportContext),'plain'):null):null,
      el('div','rules',
        el('div','',note('定时检测'),el('b','',t.scheduled?'每 '+t.interval+' 分钟':'已暂停'),note(canReview(t)?'按原计划复查':t.blocked?'禁用期间暂停':t.dueAt?'下次 '+date(t.dueAt):'仅手动运行')),
        el('div','',note('最近检测'),el('b','',r?labels[r.status]:'尚未检测'),note(date(r?.time))),
        el('div','',note('24 小时剩余'),el('b','',t.remaining+' / '+t.limit+' 轮'),note(t.resume?'恢复 '+date(t.resume):'每轮 3 组挑战'))),
      line(row(toggle,ready||t.blocked?disable:null),t.native?inspect:button('接入防护通道','shield',()=>protect(t))),
      note(usesThread(t)?'此 Agent 沿用宿主登录，仅支持告警。':t.native?ready?isWork(t)?'守卫只停止确认异常时仍在运行的同模型会话。钩子会拦截禁用型号的新提交。':'Codex 钩子已就绪。仅拦截相同模型 ID 的新提交。':'接入并信任 Codex 防护后，守卫才可以拦截新的模型请求。':'仅防护通道可拦截新请求。原始地址仍可直连。'));
  }
  function dashboard() {
    const group=t=>t.native?t.agent||'codex':'@external';
    const grouped=[...state.tasks].sort((a,b)=>quick.order(group(a))-quick.order(group(b)));
    const groups=new Map(grouped.map(t=>[group(t),t.native?t.agentName||'Codex':'其他接口']));
    if(!groups.has(taskGroup))taskGroup='';
    const tasks=grouped.filter(t=>!taskGroup||group(t)===taskGroup);
    const chooseGroup=select('按 Agent 筛选',[['','全部 Agent'],...groups],taskGroup);
    chooseGroup.onchange=()=>{taskGroup=chooseGroup.value;filter='all';render();};
    const lookup=button('查找任务','search',()=>findItem({label:'查找任务',button,popup,current:activeId,
      items:grouped.map(t=>({id:t.id,title:t.name,group:groups.get(group(t)),keywords:[t.agentName,t.expected,t.provider].join(' '),
        extra:t.model+' · '+labels[stateName(t)]})),
      select:id=>{activeId=id;taskGroup='';filter='all';render();goTop();}
    }));
    const groupFilter=groups.size>1||grouped.length>5?el('div','taskFilter',groups.size>1?chooseGroup:null,lookup):null;
    const metrics=[['全部任务',tasks.length,'all'],['定时运行',tasks.filter(t=>t.scheduled&&(!t.blocked||canReview(t))).length,'scheduled'],
      ['需要关注',tasks.filter(needsReview).length,'alerts'],
      ['已禁用',tasks.filter(t=>t.blocked).length,'blocked']];
    const tiles=el('div','metrics',metrics.map(([label,value,key])=>{
      const b=button(label,null,()=>{filter=key;render();},'tile '+(key===filter?'chosen':''));
      b.setAttribute('aria-pressed',String(key===filter));
      b.dataset.metric=key;
      b.replaceChildren(el('span','',icon({all:'grid',scheduled:'clock',alerts:'warning',blocked:'lock'}[key]),label),el('strong','',String(value)));return b;
    }));
    const visible=tasks.filter(t=>filter==='all'||(filter==='scheduled'&&t.scheduled&&(!t.blocked||canReview(t)))||(filter==='alerts'&&needsReview(t))||(filter==='blocked'&&t.blocked));
    const current=visible.find(t=>t.id===activeId)??visible[0];
    const defaults=el('div','line taskPrefs',
      el('div','',el('b','','新任务默认值'),note((state.defaults.scheduled?'预选定时':'默认手动')+' · '+planText(state.defaults)+' · '+ruleText(state.defaults))),
      button('任务默认设置','settings',()=>editDefaults(current)));
    if(!current)return el('div','',defaults,groupFilter,tiles,el('section','card empty',icon('print'),heading(tasks.length?'此筛选下暂无任务':'从一个模型开始',2),
      note(tasks.length?'切回全部任务，查看其余检测结果。':'选择 CodexHost 模型即可检测，也可以只添加定时任务。'),
      tasks.length?button('全部任务','back',()=>{filter='all';render();}):button('选择模型','plus',()=>{tab='quick';render();if(!quick.loaded())return quick.load();},'primary')));
    activeId=current.id;
    const side=el('aside','tasks',...visible.flatMap((t,i)=>{
      const item=button(title(t),null,()=>{activeId=t.id;render();},'task'+(t===current?' chosen':''));
      item.setAttribute('aria-pressed',String(t===current));
      item.replaceChildren(line(el('b','',title(t)),badge(state.active?.id===t.id?'running':stateName(t))),
        code(t.model),line(note(canReview(t)?'恢复复查':t.scheduled&&!t.blocked?'每 '+t.interval+' 分钟':'手动'),note(t.latest?date(t.latest.time):'暂无记录')));
      const first=!i||group(visible[i-1])!==group(t);
      return first&&groups.size>1&&!taskGroup?[el('div','taskGroup',el('small','',groups.get(group(t)))),item]:[item];
    }));
    const picker=select('切换检测任务',visible.map(t=>[t.id,title(t)+' · '+labels[state.active?.id===t.id?'running':stateName(t)]]),current.id);
    picker.onchange=()=>{activeId=picker.value;render();};
    const switcher=el('div','task-switch',field('切换检测任务（'+visible.length+'）',picker));
    const batch=state.batch,live=state.active;
    const info=batch?.total>1&&live?el('div','summary batch',icon('test'),el('div','',heading('正在检测 '+(batch.total-batch.ids.length)+' / '+batch.total),
      note(title(state.tasks.find(x=>x.id===live.id))+' · 已完成 '+live.done+' / 3 组挑战')),
      button('查看',null,()=>{taskGroup='';filter='all';activeId=live.id;render();},'plain'),
      button('全部停止','stop',()=>mutate('cancel',live,{all:true}))):null;
    return el('div','',info,defaults,groupFilter,tiles,el('div','layout',switcher,side,detail(current)));
  }
  function render() {
    const listTop=body.querySelector('.tasks')?.scrollTop??0;
    if(!top.childElementCount)top.append(row(productMark(),el('div','',heading('模型指纹守卫',1),
      note('Dubias · '+models.length+' 个参考型号 · 本机评分'))),
      row(button('体验演示','spark',demo,'demoLink'),button('刷新','refresh',async()=>{
        await refresh();if(tab==='quick')await quick.load(true);
      },'plain',true)));
    nav.setAttribute('aria-label','指纹守卫页面');
    tabs(nav,[['quick','快速检测','test'],['guard','监测任务','shield'],['history','历史','history'],['manual','离线','file']].map(([k,title,symbol])=>{
      const b=button(title,symbol,async()=>{
        if(k==='manual'&&!offline)offline=await offlinePanel({models,button,call,popup,notify});
        if(k==='history'&&tab!=='history')reports.open();
        tab=k;
        if(tab==='quick'&&!quick.loaded())void execute(()=>quick.load());
        render();goTop();
      },'tab');
      if(k==='guard'&&state.tasks.length)b.append(el('span','navCount',String(state.tasks.length)));
      b.setAttribute('aria-pressed',String(tab===k));return b;
    }));
    if(tab==='quick')quick.draw();
    body.replaceChildren(...(state.problem?[el('div','warning',state.problem)]:[]),
      tab==='quick'?quick.panel:tab==='guard'?dashboard():tab==='history'?reports.render(state):offline);
    const list=body.querySelector('.tasks');
    if(list){
      list.scrollTop=listTop;
      const selected=list.querySelector('.chosen');
      if(selected&&list.clientHeight){
        const b=selected.getBoundingClientRect(),a=list.getBoundingClientRect();
        if(b.top<a.top||b.bottom>a.bottom)list.scrollTop+=b.top-a.top-6;
      }
    }
    timerUpdate(shell,state.serverTime||Date.now());
    foot.replaceChildren(icon('shield'),note('分数反映参考库内相对概率，不能证明模型身份。在线检测可能计费。参考库 '+state.built.slice(0,10)+'。'));
    if(state.hook?.installed&&!state.tasks.some(isCodex))foot.append(button('解除 Codex 防护',null,detach));
  }
  // A committed action must never look like a rejected one if its following
  // read fails. In particular, do not leave a paid-probe confirmation open.
  async function synced(id){
    if(id){activeId=id;taskGroup='';filter='all';tab='guard';}
    try {await refresh(id);}
    catch {
      if(closed)return;
      deferred=true;
      if(state)render();
      planPoll(900);
      const warn=el('div','warning','操作已提交，状态暂时无法刷新。请勿重复提交，正在重试。');
      warn.setAttribute('role','status');body.prepend(warn);
    }
  }
  async function refresh(id,incremental=false) {
    if(incremental&&reading)return;
    const seq=++sequence;
    let next;
    reading++;
    try{next=await call('status',incremental&&state?.cursor&&!deferred?{since:state.cursor}:{});}
    finally{reading--;}
    if(seq!==sequence||closed)return;
    if(next.unchanged){
      if(state)state.serverTime=next.serverTime;
      timerUpdate(shell,next.serverTime);
      return;
    }
    if(id){activeId=id;taskGroup='';filter='all';tab='guard';}
    if(state?.tasks.some(t=>!t.blocked&&next.tasks.find(x=>x.id===t.id)?.blocked&&next.tasks.find(x=>x.id===t.id)?.latest?.auto))
      notify('触发禁用规则，模型已加入禁用名单。',true);
    if(!state||next.cursor!==state.cursor||id||!incremental||deferred){
      const old=state;
      state=next;
      if(!old){
        const focus=next.tasks.find(t=>t.id===next.active?.id)??next.tasks.find(t=>t.blocked)??next.tasks.find(needsReview)??next.tasks.find(isWork);
        if(focus){activeId=focus.id;tab='guard';}
      }
      const idleReading=incremental&&old&&tab==='history'&&reports.editing();
      const sameJobs=incremental&&old&&old.tasks.map(t=>[t.id,t.revision,t.remaining]).join()===next.tasks.map(t=>[t.id,t.revision,t.remaining]).join();
      if(idleReading){deferred=true;return;}
      const changedPrefs=old?.defaults?.revision!==next.defaults?.revision;
      const changedArchives=old?.archives?.map(a=>a.id).join()!==next.archives?.map(a=>a.id).join();
      if(deferred||!sameJobs||changedPrefs||changedArchives||tab==='guard'||old?.problem!==next.problem)render();
      deferred=false;
    }
  }
  function planPoll(ms){clearTimeout(timer);if(!closed)timer=setTimeout(poll,ms);}
  async function poll() {
    if(closed)return;
    await execute(()=>refresh(null,true));
    planPoll(state?.active||state?.tasks.some(busyAction)?950:7500);
  }
  async function init(){
    const library=await call('library');
    models=library.models;
    quick=quickPanel({button,call,popup,editDefaults,current:()=>state,other:()=>configure(),notify,demo,openTasks:async result=>{
      await synced(result.id);goTop();planPoll(650);
    }});
    await poll();
    if(state&&tab==='quick')void execute(()=>quick.load());
    else if(state&&new Set(state.tasks.filter(t=>t.native).map(t=>t.agent||'codex')).size>1)void quick.groupsOnly(()=>{if(!closed&&tab==='guard')render();});
  }
  body.append(note('正在加载本机参考库…'),button('重新加载','refresh',init));
  await execute(init);
  return cleanup;
}
