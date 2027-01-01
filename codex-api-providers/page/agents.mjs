import {el,input,field,select,note,icon,avatar} from './ui.mjs';
import {protocols,providerProtocols,modelLabel,inCodex} from '../shared/providers.mjs';
import {modelChecklist,nativeModels} from './agent-models.mjs';

const labels={ready:'已就绪',notInstalled:'未安装',unavailable:'待配置',error:'读取失败',unknown:'待核对',inactive:'已停用'};
const bound={active:'已写入',invalid:'线路已失效',offline:'本机端口不可用',outdated:'部分模型已停用'};
const state=(text,ok)=>el('span','state'+(ok?' on':''),text);
const compatible=(item,p)=>providerProtocols(p).filter(id=>item.protocols.includes(id));
const supports=(item,p)=>item.id==='codex'?inCodex(p):
  p.enabled&&!p.requiresOpenaiAuth&&compatible(item,p).length>0;
const bindable=i=>i.status==='unavailable'||i.status==='ready'&&(i.selectable||(i.count??i.models.length)===0);
export async function agentsPage({body,ui,call,providers,bindings,revision,agentId,visible,selectId,mark,go,create,reload,message,source}) {
  const {head,btn,actions,line,task,modal,discard}=ui;
  async function read(method,params) {
    let readToken;
    do {
      const result=await call(method,readToken?{...params,readToken}:params);
      if(!visible())return;
      if(!result.readToken)return result;
      readToken=result.readToken;
    }while(visible());
  }
  body.replaceChildren(el('section','panel loading',icon('refresh'),note('正在读取本机 Agent 和可选模型…')));
  const result=await read('listAgents',{refresh:false});
  if(!result||!visible())return;
  const {warning}=result;
  if(!result.items.length) {
    body.replaceChildren(el('section','panel empty',icon('network'),el('h2','','未找到可用的 Agent'),
      note(warning||'请检查 CodexHost 中的安装、登录和启用状态。'),btn('重新读取','refresh',reload)));
    return;
  }
  const routes=new Map(bindings.filter(b=>b.provider===source?.id).map(b=>[b.agent,b]));
  const enabledModels=new Set(source?.models.filter(m=>m.enabled).map(m=>m.id));
  const linked=i=>!!source&&(i.binding?.provider===source.id||routes.has(i.id));
  function routeState(i) {
    if(i.binding?.provider===source.id)return i.binding.state;
    const route=routes.get(i.id);
    if(!source.enabled||!providerProtocols(source).includes(route.wireApi))return 'invalid';
    return route.models.every(id=>enabledModels.has(id))?'active':'outdated';
  }
  const items=source?result.items.filter(i=>supports(i,source)||linked(i)):result.items;
  const available=i=>supports(i,source)&&enabledModels.size&&(i.id==='codex'||i.id==='deepseek-harness'||bindable(i));
  const primary=items.filter(i=>source?available(i)||linked(i):i.status==='ready'||i.binding);
  const other=items.filter(i=>!primary.includes(i));
  let current=(source?primary:items).find(i=>i.id===agentId)??primary[0]??items[0];
  const sourcePanel=el('section','agent-source');
  if(source) {
    const enabled=enabledModels.size>0;
    const help=!source.enabled?'供应商已停用，请先启用并保存。':!enabled?'请先为此供应商添加或启用模型并保存。':
      !items.length?'本机暂无支持此线路的 Agent。请核对接口协议、登录选项和 Agent 安装情况。':
      !items.some(available)?'暂时无法接入。请检查下方 Agent 的安装和登录状态。':
      '同一中转可用于多个 Agent。逐个选择并预览，确认后才会写入。';
    sourcePanel.append(head(source.name+' · '+providerProtocols(source).map(id=>protocols[id]).join(' / '),help,
      actions(btn('返回供应商','back',()=>discard(()=>go('providers'))),btn('全部 Agent',null,()=>discard(()=>go('agents'))))));
    if(!items.length||(!source.enabled||!enabled)&&!items.some(linked)) {
      body.replaceChildren(sourcePanel);
      if(warning)body.prepend(el('div','warning',warning));
      return;
    }
  }
  const panel=el('section','panel agent-panel');
  const list=el('div','agent-list'),side=el('aside','side agent-side',list);
  const routeLabel=b=>b.verified?'目录已确认':bound[b.state];
  function sourceLabel(i) {
    if(linked(i)) {
      const state=routeState(i);
      return state==='active'?'已接入':bound[state];
    }
    if(!available(i))return i.status==='ready'?'暂不可接入':labels[i.status];
    if(i.id==='codex'||i.id==='deepseek-harness')return '可配置';
    if(i.binding)return '可切换';
    return i.status==='unavailable'?'可登记':'可接入';
  }
  const agentLabel=i=>i.name+' · '+(source?sourceLabel(i):i.binding?routeLabel(i.binding):labels[i.status]);
  const picker=select('切换 Agent',[...primary,...other].map(i=>[i.id,agentLabel(i)]),current.id);
  const readyCount=el('span','count');
  picker.onchange=()=>{
    const target=items.find(i=>i.id===picker.value);
    picker.value=current.id;
    if(target&&current!==target)task(()=>discard(()=>switchTo(target)));
  };
  const search=input('查找 Agent','','查找 Agent','search');
  const more=el('details','agent-more');more.open=other.includes(current);
  function sidebar(){
    const query=search.value.toLowerCase().trim();
    const matches=i=>(i.id+' '+i.name).toLowerCase().includes(query);
    const card=item=>{
      const b=btn(item.name,null,()=>item===current?undefined:discard(()=>switchTo(item)),'provider agent-card');
      b.setAttribute('aria-pressed',String(item.id===current.id));
      const ready=item.status==='ready';
      const details=item.binding?routeLabel(item.binding):!ready?labels[item.status]:
        item.selectable?item.count+' 个模型':item.count?'固定模型':'暂无模型';
      b.replaceChildren(avatar(item.id,true),el('b','',item.name),
        el('div','meta',state(details,item.binding?item.binding.state==='active':ready),
          el('span','',source?sourceLabel(item):item.relay?'支持中转':'原生目录')));
      return b;
    };
    const active=primary.filter(matches),others=other.filter(matches);
    list.replaceChildren(...active.map(card));
    if(!active.length&&!others.length)list.append(note('没有匹配的 Agent。'));
    more.replaceChildren(el('summary','','其他 Agent ('+others.length+')'),el('div','agent-list',...others.map(card)));
    more.hidden=!others.length;
    if(query&&others.length)more.open=true;
    picker.value=current.id;
    picker.selectedOptions[0].textContent=agentLabel(current);
    readyCount.textContent=source?items.filter(i=>linked(i)&&routeState(i)==='active').length+' 个已接入':
      items.filter(i=>i.status==='ready').length+' 个就绪';
  }
  search.oninput=sidebar;
  side.replaceChildren(line(el('h3','',source?'兼容 Agent':'本机 Agent'),readyCount),search,list,more);
  const success=message?el('div','success',icon('save'),message):null;
  body.replaceChildren(el('div','layout',el('div','provider-switch',field('切换 Agent',picker)),side,panel));
  if(success)body.prepend(success);
  if(source)body.prepend(sourcePanel);
  if(warning)body.prepend(el('div','warning',warning));
  let generation=0;
  async function switchTo(entry,refresh=false) {
    const request=++generation;
    const active=()=>visible()&&request===generation;
    if(current!==entry||refresh)success?.remove();
    current=entry;
    selectId(entry.id);mark(false);
    sidebar();
    panel.replaceChildren(el('div','loading',icon('refresh'),note('正在核对 '+entry.name+'…')));
    try {
      const item=await read('getAgent',{id:entry.id,refresh});
      if(!active())return;
      let config,view;
      if(item.id==='codex') {
        config=await read('getConfig',{});
        if(!active())return;
        const {active:enabled,available}=config.multi;
        view=await read('getCatalog',enabled||available?{multi:true}:{});
      } else if(item.id==='deepseek-harness')view=await read('getDshModels',{});
      if(!active())return;
      const applied=view&&(view.strict||item.id==='deepseek-harness')?
        view.items.filter(m=>m.applied&&!m.orphan).length:undefined;
      Object.assign(entry,{status:item.status,selectable:item.selectable,binding:item.binding,
        count:item.managedCount??applied??item.visibility.models.filter(m=>!m.hidden).length});
      sidebar();
      draw(item,config,view);
    } catch(e) {
      if(!active())return;
      panel.replaceChildren(head(entry.name,e.message,actions(
        entry.id==='codex'?btn('配置 Codex 中转','settings',()=>go('config',true)):null,
        btn('刷新 Agent','refresh',()=>switchTo(entry,true)))));
    }
  }
  function draw(item,config,view) {
    const {binding,id}=item;
    const codex=id==='codex',dsh=id==='deepseek-harness';
    const native=item.visibility.models;
    const listed=new Set(native.flatMap(m=>[m.id,...(m.ids??[])]));
    const names=new Map(providers.map(p=>[p.id,p.name]));
    const refresh=()=>discard(()=>switchTo(current,true));
    const manage=()=>discard(()=>go('config',true));
    const banner=line(el('div','heading',avatar(item.id,true),el('h2','',item.name),state(labels[item.status],item.status==='ready')),
      actions(item.protocols.length||codex?btn('添加中转','plus',()=>discard(create)):null,
        btn('刷新 Agent','refresh',refresh,'plain',true)));
    panel.replaceChildren(banner);
    const controls=actions();
    controls.classList.add('agent-controls');
    if(codex)controls.append(btn('配置 Codex 中转','settings',manage,'plain'));
    const previous=codex?config.backup?.time:dsh?view.backup:item.backup;
    if(previous) {
      const restore=()=>modal('恢复 '+item.name+' 上一版？',[
        note('恢复 '+new Date(previous).toLocaleString()+' 备份的配置。未提交的选择会丢失，供应商库保持不变。')],
        '恢复上一版',async()=>{
          const method=codex?'restoreBackup':dsh?'restoreDshModels':'restoreAgent';
          const result=await call(method,codex||dsh?{time:previous}:{time:previous,id});
          await reload('已恢复 '+item.name+' 上一版配置。'+(result.menuWarning??''));
        },true,'back');
      controls.append(btn('恢复上一版','back',restore,'plain'));
    }
    async function clearLegacy() {
      await read('saveModelVisibility',{id,visibilityRevision:item.visibility.revision,hiddenIds:[]});
      await reload('已清除 '+item.name+' 旧版菜单筛选。');
    }
    if(native.some(m=>m.hidden)||item.visibility.unavailableCount&&!(codex&&view.strict))panel.append(line(
      note('旧版筛选仍在影响菜单。清除后按现有模型清单显示。'),btn('清除旧筛选','back',()=>discard(clearLegacy))));
    function readonly(rows,open) {
      nativeModels(panel,rows,open);
    }
    async function review(params,delta,extra='') {
      const get=codex?'getConfigPreview':dsh?'previewDshModels':'getAgentPreview';
      const apply=codex?'applyConfig':dsh?'applyDshModels':'applyAgent';
      const plan=await read(get,params);
      if(!plan)return;
      const files=codex?[plan.config,plan.catalog,plan.hostFile].filter(Boolean):plan.files;
      const diff=codex?[plan.diff,plan.modelsDiff].filter(Boolean).join('\n').split('\n'):plan.diff;
      const refs=[],details=[];
      for(const row of diff) {
        const line=row.replace(/^~ /,'');
        if(/^(?:DSH (?:默认模型|辅助任务)|Codex 默认模型|(?:Host (?:· )?)?(?:新会话|委派)) .* → /.test(line))
          refs.push(line);
        else details.push(row);
      }
      if(codex&&params.replacement&&diff.some(line=>line.startsWith('+ model = ')))
        refs.push('Codex 默认模型  '+config.model+' → '+params.replacement);
      const describe=m=>m.label.startsWith(m.source+' / ')?m.label:m.source+' · '+m.label;
      const lines=[
        ...delta.added.map(m=>el('div','added','+ 添加 '+describe(m))),
        ...delta.removed.map(m=>el('div','removed','− 删除 '+describe(m)))
      ];
      const ok=modal('确认 '+(dsh?'DSH':item.name)+' 的模型更改',[
        note('写入前自动备份。删除只影响当前 Agent，供应商中的原模型保留。'),
        delta.removed.length&&!dsh?note('受管线路会立即拒绝已删除型号的新请求。请先完成正在使用它的任务。'):null,
        extra?el('div','warning',extra):null,
        lines.length?el('div','selection-changes',lines):null,
        refs.length?el('div','selection-changes',...refs.map(s=>el('div','',s))):
          params.replacement?note('替代模型 · '+params.replacement):null,
        ...plan.warnings.map(w=>el('div','warning',w)),
        el('details','advanced',el('summary','','查看配置差异'),
          el('div','file-list',...files.map(f=>el('code','filename',f))),
          el('pre','diff',details.filter(Boolean).join('\n')||'没有其他配置变化。'))],
        plan.changed?'确认应用':'没有可写入的变化',async()=>{
          const result=await read(apply,{token:plan.token});
          if(result)await reload('已更新 '+item.name+' 的模型。'+(result.menuWarning??'请等任务结束后重载，再刷新 Agent。'));
        },false,'branch');
      ok.disabled=!plan.changed;
      ok.closest('dialog').classList.add('config-preview');
    }
    function checkList(container,rows,options) {
      const pending=rows.filter(m=>m.pending).length;
      if(pending)container.append(note(pending+' 个已配置的型号待重载。请在任务结束后重启 CodexHost，再刷新 Agent。'));
      modelChecklist(container,ui,{items:rows,source:message?undefined:source,mark,...options});
    }
    if(codex||dsh) {
      const multi=codex&&(config.multi.active||config.multi.available);
      if(codex&&!view.strict) {
        panel.append(el('div','warning',view.modeHint||'当前为直连线路，无法限制模型调用。请先在 Codex 配置接入可管理的中转。'));
        readonly(native,true);
      } else {
        const known=new Set([...view.items.map(m=>m.id),...(view.literalAutoIds??[])]);
        const locked=view.items.filter(m=>m.locked);
        const rows=view.items.filter(m=>!m.locked&&!m.orphan).map(m=>({
          ...m,source:names.get(m.provider)??m.source,pending:m.applied&&!listed.has(m.id)
        }));
        if(dsh) {
          panel.append(note('适用于 CodexHost 中的 DSH。独立版 DSH 桌面应用使用自己的配置。'));
          for(const warning of view.warnings)panel.append(el('div','warning',warning));
        } else if(multi&&!config.multi.active) {
          panel.append(note('首次应用会启用多中转，官方模型仍走原网关。'));
        } else if(config.multi.dirty)panel.append(note('中转有变动。核对要保留的型号后应用更改。'));
        if(codex&&multi&&source?.requiresOpenaiAuth)panel.append(el('div','warning',
          '此供应商需要 OpenAI 登录，无法加入多中转。可在「配置 Codex 中转」中选择单一默认线路。'));
        const defaults=dsh?view.defaults:[config.model,...Object.values(config.defaults??{})].filter(Boolean).map(key=>{
          const model=key.split('\x1f')[0];
          return known.has(model)?model:model.replace(/^auto\//,'');
        });
        if(rows.length)checkList(panel,rows,{
          defaults,wires:view.protocols,requireModel:codex,protectAll:codex,fixed:locked.filter(m=>m.applied),
          sync:codex?config.multi.dirty||defaults.some(id=>!rows.some(m=>m.id===id&&m.applied))||
            multi&&!config.multi.active&&rows.some(m=>m.provider&&m.applied):
            rows.some(m=>m.applied&&m.provider&&m.reason),
          preview:({keepIds,wireApis,replacement},delta)=>review(codex?
            {revision,target:'keep',syncHost:false,...(multi&&{multi:true}),catalogRevision:view.revision,keepIds,...(replacement&&{replacement})}:
            {revision:view.revision,keepIds:[...keepIds,...locked.filter(m=>m.applied).map(m=>m.id)],wireApis,...(replacement&&{replacement})},delta)
        });
        else panel.append(note('暂无可管理的型号。请添加兼容的中转，并启用所需模型。'));
        readonly([...locked,...(dsh?native.filter(m=>!known.has(m.id)):[])],!rows.length);
      }
    } else {
      const relay=el('div','relay-models');
      panel.append(relay);
      const eligible=bindable(item)?(source?[source]:providers).filter(p=>supports(item,p)&&p.models.some(m=>m.enabled)):[];
      const prior=names.get(binding?.provider)??binding?.provider;
      const plan=(params,delta,extra)=>review({id,revision,preferenceRevision:item.preferenceRevision,...params},delta,extra);
      const detach=()=>plan({mode:'detach'},{added:[],removed:binding.models.map(label=>({source:prior,label}))},'将解除当前中转。');
      if(binding) {
        controls.append(btn('解除接入','back',()=>discard(detach),'danger plain'));
        panel.append(note('当前中转 · '+prior+' · '+routeLabel(binding)));
      }
      if(eligible.length) {
        const provider=select('中转供应商',eligible.map(p=>[p.id,p.name]),eligible.find(p=>p.id===binding?.provider)?.id??eligible[0].id);
        function choose(p) {
          mark(false);provider.value=p.id;
          relay.replaceChildren(field('中转供应商',provider));
          const same=binding?.provider===p.id;
          const ids=compatible(item,p);
          const selected=same&&ids.includes(binding.wireApi)?binding.wireApi:ids[0];
          const rows=p.models.filter(m=>m.enabled).sort((a,b)=>a.sort-b.sort).map(m=>{
            const index=same?binding.models.indexOf(m.id):-1;
            return {id:m.id,source:p.name,provider:p.id,label:modelLabel(m),applied:index>=0,
              pending:index>=0&&!listed.has(binding.refs[index])};
          });
          if(binding&&!same)relay.append(note('应用后将替换当前中转「'+prior+'」。'));
          if(same)for(const old of binding.models)if(!rows.some(m=>m.id===old))
            rows.push({id:old,source:p.name,provider:p.id,label:old,applied:true,reason:'已停用或移除，请删除。'});
          checkList(relay,rows,{
            defaults:same?[binding.model]:[],wires:[{provider:p.id,options:ids,selected}],
            canDetach:same,requireModel:!same,sync:same&&binding.state!=='active',
            preview:({keepIds,wireApis,replacement},delta)=>{
              if(!keepIds.length)return detach();
              const old=same?binding.model:p.defaultModel;
              const model=replacement||(keepIds.includes(old)?old:keepIds[0]);
              return plan({mode:'bind',provider:p.id,model,models:keepIds,wireApi:wireApis[p.id],use:'catalog'},delta,
                binding&&!same?'将替换当前中转「'+prior+'」。':'');
            }
          });
          provider.onchange=()=>{
            const next=eligible.find(m=>m.id===provider.value);
            provider.value=p.id;task(()=>discard(()=>choose(next)));
          };
        }
        choose(eligible.find(p=>p.id===provider.value));
      } else if(item.protocols.length)relay.append(note(bindable(item)?
        '暂无兼容中转。请添加中转或启用供应商的可用模型。':'此 Agent 当前不可接入中转，请核对安装与登录状态。'));
      else relay.append(note('此 Agent 未提供可配置的中转接口。'));
      readonly(native.filter(m=>!binding?.refs.includes(m.id)),!eligible.length||!binding);
    }
    if(controls.childElementCount)panel.append(controls);
  }
  await switchTo(current);
}
