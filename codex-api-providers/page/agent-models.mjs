import {el,input,check,toggle,field,select,note,icon} from './ui.mjs';
import {protocols} from '../shared/providers.mjs';

const labelOf=m=>m.label||m.id;
const matches=(m,q)=>[m.label,m.id,m.upstream,m.source].join(' ').toLowerCase().includes(q);
const groupOf=m=>m.provider?'relay:'+m.provider:'native:'+m.source;

function info(m) {
  const label=labelOf(m),id=m.upstream??m.id;
  const detail=label.replace(/\s/g,'').includes(id.replace(/\s/g,''))?'':id;
  const text=el('span','model-info',el('strong','',label),detail?note(detail):null,
    m.reason?note(m.reason):null);
  text.title=m.id;
  return text;
}

// A search, a page change or an unexpanded source never changes the submitted set.
export function modelChecklist(parent,ui,{items,defaults=[],wires=[],source,mark,preview,
    requireModel=false,canDetach=false,sync=false,fixed=[],protectAll=false}) {
  const {btn,actions,line}=ui;
  const kept=new Set(items.filter(m=>m.applied).map(m=>m.id));
  const known=new Set(items.map(m=>m.id));
  const referenced=new Set(defaults.filter(id=>protectAll||known.has(id)));
  const groups=new Map(items.map(m=>[groupOf(m),m.source]));
  const choices=new Map(wires.map(w=>[w.provider,{...w,value:w.selected}]));
  const from=source&&items.find(m=>m.provider===source.id);
  const search=input('搜索模型','','搜索模型或 ID','search');
  const filter=select('模型来源',[['','全部来源'],...groups],from?groupOf(from):'');
  let expanded=!kept.size||!!from,page=0,results=[];
  const show=btn('添加模型','plus',()=>{
    expanded=!(expanded||search.value.trim()||filter.value);filter.value='';search.value='';refilter();
  });
  const selectAll=btn('全选结果',null,()=>setResults(true),'plain');
  const selectNone=btn('取消全选',null,()=>setResults(false),'plain');
  const count=el('strong','selected-count');
  count.setAttribute('aria-live','polite');
  const list=el('div','keep-list'),pager=el('div','pager');
  const status=el('span','selection-status'),replacement=el('div','replacement');
  const save=btn('应用更改','save',submit,'primary');
  const footer=el('div','keep-footer',replacement,line(status,save));
  const section=el('section','checklist',
    el('div','keep-filters',search,groups.size>1?filter:null,show),
    el('div','keep-tools',count,actions(selectAll,selectNone)),list,pager,footer);
  parent.append(section);
  const includes=m=>kept.has(m.id);
  const activeWire=w=>items.some(m=>m.provider===w.provider&&includes(m));
  const pick=select('替代模型',[],'');
  pick.onchange=summary;
  replacement.append(field('替代模型',pick),note('只替换引用了被删型号的默认值。'));
  function changes() {
    return {added:items.filter(m=>includes(m)&&!m.applied),removed:items.filter(m=>m.applied&&!includes(m))};
  }
  function summary() {
    const {added,removed}=changes();
    const protocolChange=[...choices.values()].some(w=>w.value!==w.selected&&activeWire(w));
    const changed=!!(added.length||removed.length||protocolChange);
    mark(changed);
    count.textContent='已选 '+kept.size+' 个';
    const detach=canDetach&&!kept.size;
    const replace=(changed||sync)&&!detach&&[...referenced].some(id=>!kept.has(id));
    replacement.hidden=!replace;
    if(replace) {
      const old=pick.value;
      const options=[...items.filter(includes),...fixed].map(m=>[m.id,labelOf(m)+' · '+m.source]);
      pick.replaceChildren(...select('替代模型',[['','请选择保留的型号'],...options],'').children);
      pick.value=options.some(([id])=>id===old)?old:'';
    }
    const needModel=(requireModel||replace)&&!kept.size&&!fixed.length;
    const delta=[added.length?'新增 '+added.length:'',removed.length?'删除 '+removed.length:'',
      protocolChange?'更换协议':''].filter(Boolean).join(' · ');
    status.textContent=needModel?'请至少保留一个模型':detach?'将解除这条中转':
      replace&&!pick.value?'请先选择替代模型':delta|| (sync?'待同步':'仅影响当前 Agent');
    save.disabled=needModel||(replace&&!pick.value)||(!changed&&!sync);
  }
  async function submit() {
    const wireApis=Object.fromEntries([...choices.values()].filter(activeWire).map(w=>[w.provider,w.value]));
    const params={keepIds:[...kept],wireApis,...(!replacement.hidden&&{replacement:pick.value})};
    section.inert=true;
    try {await preview(params,changes());} finally {section.inert=false;}
  }
  function setResults(checked) {
    for(const m of results)if(checked)kept.add(m.id);else kept.delete(m.id);
    render();
  }
  function row(m) {
    const checkbox=check('保留 '+m.id,includes(m));
    const badge=el('span','model-state');
    const action=btn('删除',null,()=>change(!includes(m)),'plain');
    const entry=el('div','keep-row',toggle(info(m),checkbox),badge,action);
    function update() {
      const checked=includes(m);
      const label=checked?'删除':m.applied?'撤销':'添加';
      action.replaceChildren(icon(checked?'trash':m.applied?'undo':'plus'),label);
      action.title=label;action.setAttribute('aria-label',label+' '+m.id);
      action.classList.toggle('danger',checked);
      badge.textContent=checked!==m.applied?(checked?'待添加':'待删除'):
        m.pending?'待重载':checked&&referenced.has(m.id)?'默认':'';
      entry.classList.toggle('removing',!checked&&m.applied);
    }
    function change(checked) {
      if(checked)kept.add(m.id);else kept.delete(m.id);
      checkbox.checked=checked;update();summary();
    }
    checkbox.onchange=()=>change(checkbox.checked);
    update();
    return entry;
  }
  function header(m) {
    const wire=choices.get(m.provider);
    const head=el('div','keep-source',el('span','',icon(m.provider?'network':'terminal'),m.source));
    if(wire?.options.length>1) {
      const picker=select('中转协议 '+m.source,wire.options.map(k=>[k,protocols[k]]),wire.value);
      picker.onchange=()=>{wire.value=picker.value;summary();};
      head.append(picker);
    } else if(wire?.value)head.append(note(protocols[wire.value]));
    return head;
  }
  function render() {
    const query=search.value.trim().toLowerCase();
    const all=expanded||!!query||!!filter.value;
    const label=all?'只看已选':'添加模型';
    show.replaceChildren(icon(all?'stack':'plus'),label);
    show.title=label;show.setAttribute('aria-label',label);
    show.hidden=!items.some(m=>!m.applied);
    results=items.filter(m=>(all||m.applied||includes(m))&&(!filter.value||groupOf(m)===filter.value)&&matches(m,query));
    const size=10,pages=Math.ceil(results.length/size);
    page=Math.min(page,Math.max(0,pages-1));
    list.replaceChildren();
    let last;
    for(const m of results.slice(page*size,(page+1)*size)) {
      if(last!==groupOf(m)){last=groupOf(m);list.append(header(m));}
      list.append(row(m));
    }
    if(!results.length)list.append(note('没有匹配的模型。'));
    selectAll.disabled=selectNone.disabled=!results.length;
    pager.replaceChildren();
    if(pages>1) {
      const move=step=>{page+=step;render();list.scrollIntoView({block:'start'});};
      const prev=btn('上一页','prev',()=>move(-1)),next=btn('下一页','next',()=>move(1));
      prev.disabled=!page;next.disabled=page===pages-1;
      pager.append(prev,note((page+1)+' / '+pages),next);
    }
    summary();
  }
  function refilter(){page=0;render();}
  search.oninput=refilter;filter.onchange=refilter;
  render();
}

export function nativeModels(parent,models,open) {
  if(!models.length)return;
  const list=el('div','native-models');
  const box=el('details','advanced native',el('summary','','原生模型 · '+models.length+' 个，只读'),
    note('这些型号由客户端管理，插件无法阻止调用。'));
  box.open=open;
  const search=input('搜索原生模型','','搜索原生模型或 ID','search');
  function render() {
    const query=search.value.trim().toLowerCase();
    const rows=models.filter(m=>matches(m,query));
    list.replaceChildren(...rows.map(info));
    if(!rows.length)list.append(note('没有匹配的模型。'));
  }
  if(models.length>8)box.append(search);
  box.append(list);parent.append(box);search.oninput=render;render();
}
