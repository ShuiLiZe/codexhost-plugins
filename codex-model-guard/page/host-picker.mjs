import {el,input,select,field,note,icon} from './ui.mjs';

// Read only one model catalogue at a time. Never adopt the first row after
// filtering, a route change, or a late response from a previous Agent.
export function hostPicker({t,call,button,onPick}){
  const origin=t.agent||'codex';
  const agent=select('检测 Agent',[[origin,t.agentName||'Codex']],origin);
  const model=select('检测模型',[],'');
  const query=input('搜索检测模型','','搜索名称或完整 ID','search');
  const search=el('div','searchBar',icon('search'),query);
  const status=note(),identity=el('code','',t.model);
  const notice=note();
  const reload=button('刷新模型目录','refresh',()=>discover(true),'plain',true);
  const panel=el('div','targetPicker',el('div','line',el('h3','','检测目标'),reload),
    field('Agent',agent),search,field('检测模型',model),identity,status,notice);
  status.setAttribute('role','status');
  let serial=0,groupTicket=0,catalog,selected=null,originalLabel='';
  const target=()=>selected&&catalog?{agent:catalog.agent,agentName:catalog.agentName,binding:catalog.binding,
    provider:catalog.provider,model:selected.id,label:selected.label,reference:selected.reference,originalLabel}:null;
  function draw(){
    const terms=query.value.trim().toLowerCase().split(/\s+/);
    const rows=catalog?.models.filter(m=>terms.every(term=>[m.id,m.label,m.reference].join(' ').toLowerCase().includes(term)))??[];
    const id=selected?.id??'';
    const options=rows.map(m=>[m.id,m.label+(m.label!==m.id&&catalog.duplicates.has(m.label)?' · '+m.id:'')]);
    if(id&&!rows.some(m=>m.id===id))options.unshift([id,'当前选择 · '+selected.label]);
    if(!id)options.unshift(['',catalog?'请选择检测模型':'正在读取…']);
    model.replaceChildren(...select('检测模型',options,id).children);model.value=id;
    model.disabled=!catalog||t.blocked;
    identity.textContent=id||'原模型 · '+t.model;
    if(catalog)status.textContent=query.value?'找到 '+rows.length+' 个模型，选择后生效。':
      !selected?'请在此 Agent 下重新选择模型。':
      catalog.binding!==t.binding&&catalog.agent===origin?'原线路已变化，保存后将绑定当前线路。':catalog.models.length+' 个可选模型 · '+catalog.provider;
  }
  model.onchange=()=>{
    selected=catalog?.models.find(x=>x.id===model.value)??null;
    query.value='';draw();onPick(target());
  };
  query.oninput=draw;
  agent.onchange=()=>{if(agent.value)void load(agent.value);};
  function clear(){
    catalog=null;selected=null;query.value='';search.hidden=true;
    status.textContent='正在读取可用模型…';draw();onPick(null);
  }
  async function discover(refresh=false){
    const ticket=++groupTicket,requested=agent.value||origin;
    agent.disabled=true;notice.textContent='正在核对已启用的 Agent…';
    // The selected catalogue is independently checked for availability by
    // the backend. Other cold adapters must not block the current model.
    const local=load(requested);
    try{
      const groups=await call('agents',{refresh});
      if(ticket!==groupTicket||!panel.isConnected)return;
      const available=groups.items.some(x=>x.id===requested);
      const items=groups.items.map(x=>[x.id,x.name]);
      if(!available)items.unshift(['','请重新选择 Agent']);
      agent.replaceChildren(...select('检测 Agent',items,available?requested:'').children);
      agent.value=available?requested:'';agent.disabled=t.blocked||!groups.items.length;
      notice.textContent=t.blocked?'模型已禁用。请先恢复旧模型，再更换检测目标。':groups.warning||'';
      if(!available){
        ++serial;clear();model.replaceChildren();
        status.textContent='此 Agent 已停用或暂不可用。可选择其他已启用的 Agent。';
      }
    }catch(e){
      if(ticket===groupTicket)notice.textContent=e.message||'读取 Agent 列表失败，请刷新。';
    }
    await local;
  }
  async function load(requested){
    const ticket=++serial,keep=target();
    clear();
    try{
      const rows=await call('hostModels',{agent:requested});
      if(ticket!==serial||!panel.isConnected)return;
      if(rows.agent!==requested||!rows.models.length)throw new Error('没有可用模型，请刷新重试。');
      const seen=new Set(),duplicates=new Set();
      for(const m of rows.models){if(seen.has(m.label))duplicates.add(m.label);seen.add(m.label);}
      catalog={...rows,duplicates};
      const original=rows.agent===origin&&rows.models.find(m=>m.id===t.model);
      if(original)originalLabel=original.label.slice(0,60);
      const previous=keep?.agent===requested&&keep.binding===rows.binding?rows.models.find(m=>m.id===keep.model):null;
      selected=previous||original||null;
      search.hidden=t.blocked||rows.models.length<2;
      draw();onPick(target());
    }catch(e){
      if(ticket!==serial)return;
      status.textContent=e.message||'读取目录失败，请刷新。';
      model.replaceChildren();model.disabled=true;
    }
  }
  return {panel,init:()=>discover(),value(){
    const row=target();
    if(!row)throw new Error('请等待目录就绪并选择一个可用模型。');
    return row;
  }};
}
