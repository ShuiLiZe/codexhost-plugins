import {el,check,input,field,toggle,select,note} from './ui.mjs';
import {modelId,modelLabel,model as validateModel} from '../shared/providers.mjs';

const status=(label,on)=>el('span','state'+(on?' on':''),label);
const includes=(s,q)=>s.toLowerCase().includes(q);

// Selection is separate from availability. A search never toggles, removes or
// selects a model by itself. Bulk actions work on the current filter only.
function modelList(box,ui,{items,filters,match,draw,bulk,summary}) {
  const {btn,line,actions}=ui;
  const search=input('搜索模型','','搜索 ID 或显示名','search');
  const filter=select('按模型状态筛选',filters,'all');
  const count=el('span','count'),bar=el('div','batch'),rows=el('div','model-list'),pager=el('div','pager');
  const selected=new Set();
  let page=0;
  const size=8;
  function render() {
    const query=search.value.toLowerCase().trim(),source=items();
    const list=source.filter(m=>match(m,query,filter.value));
    const pages=Math.ceil(list.length/size);
    page=Math.min(page,Math.max(0,pages-1));
    const ids=new Set(list.map(m=>m.id));
    for(const id of selected)if(!ids.has(id))selected.delete(id);
    count.textContent=summary(source,list);
    const batch=()=>{
      const chosen=list.filter(m=>selected.has(m.id));
      const selectAll=check('选择全部筛选结果',!!chosen.length&&chosen.length===list.length);
      selectAll.indeterminate=chosen.length>0&&chosen.length<list.length;
      selectAll.disabled=!list.length;
      selectAll.onchange=()=>{
        selected.clear();
        if(selectAll.checked)for(const m of list)selected.add(m.id);
        render();
      };
      bar.replaceChildren(toggle('全选结果 ('+list.length+')',selectAll),
        chosen.length?actions(...bulk(chosen,()=>{selected.clear();render();})):note('勾选后可批量操作'));
    };
    batch();
    rows.replaceChildren();
    for(const m of list.slice(size*page,size*(page+1))) {
      const pick=check('选择 '+m.id,selected.has(m.id));
      pick.onchange=()=>{if(pick.checked)selected.add(m.id);else selected.delete(m.id);batch();};
      const {title,detail,badge,buttons}=draw(m,render);
      const info=el('div','model-info',el('strong','',title),detail);
      rows.append(el('div','model-entry',el('label','model-choice',pick,info),badge,actions(...buttons)));
    }
    if(!list.length)rows.append(el('div','no-models',source.length?'没有匹配的模型。':'暂无模型。可手动添加，或从接口拉取。'));
    pager.replaceChildren();
    if(pages>1) {
      const prev=btn('上一页','prev',()=>{page--;render();}),next=btn('下一页','next',()=>{page++;render();});
      prev.disabled=!page;next.disabled=page+1>=pages;
      pager.append(prev,note((page+1)+' / '+pages),next);
    }
  }
  const refilter=()=>{page=0;selected.clear();render();};
  filter.onchange=refilter;search.oninput=refilter;
  box.oninput=e=>e.stopPropagation();
  box.replaceChildren(el('div','filter-bar',search,filter,count),bar,rows,pager);
  render();
  return {render,find(id){filter.value='all';search.value=id;refilter();},
    reveal(index){filter.value='all';search.value='';selected.clear();page=Math.floor(index/size);render();}};
}
function removeConfirm(ui,rows,text,run) {
  ui.modal('删除 '+rows.length+' 个模型？',[
    note(text),el('div','listed',...rows.map(m=>el('code','',m.id)))],'确认删除',run,true,'trash');
}
const modelBtn=(ui,label,m,run,danger=false)=>{
  const symbol=({编辑:'edit',删除:'trash',启用:'power',停用:'power'})[label];
  const button=ui.btn(label,symbol,run,danger?'danger plain':'plain');
  button.setAttribute('aria-label',label+' '+m.id);
  return button;
};
export function providerModels(box,p,ui,change,affected) {
  const {btn,modal}=ui;
  const removed=new Map();
  const undo=btn('撤销删除','back',()=>recover([...removed.values()],true));
  undo.hidden=true;
  function recover(rows,unsaved=false) {
    const scope=unsaved?'仅列出当前表单中尚未保存的删除。':
      '仅能找回供应商库最近一次保存时从此线路删除的模型。再次写入任一供应商后，旧备份会被替换。';
    const existing=new Set(p.models.map(m=>m.id));
    const options=rows.filter(m=>!existing.has(m.id)).map(m=>{
      const node=check('恢复 '+m.id);
      const details=[m.id,'排序 '+m.sort,m.contextWindow?m.contextWindow.toLocaleString()+' tokens':''].filter(Boolean);
      return {m,node,row:toggle(el('span','model-info',el('strong','',modelLabel(m)),note(details.join(' · '))),node)};
    });
    if(!options.length)return ui.say('没有可恢复的模型。'+scope);
    modal(unsaved?'撤销删除':'恢复模型',[note(scope),note('所选模型将以停用状态加入表单。需要使用时请手动启用，再保存供应商。'),
      el('div','discovery',...options.map(o=>o.row))],'恢复所选',()=>{
      const chosen=options.filter(o=>o.node.checked).map(o=>o.m);
      if(!chosen.length)throw new Error('请勾选要恢复的模型。');
      if(p.models.length+chosen.length>1000)throw new Error('每家供应商最多 1000 个模型，请减少勾选数量。');
      const start=p.models.length;
      for(const m of chosen) {
        p.models.push({...m,enabled:false});
        removed.delete(m.id);
      }
      undo.hidden=!removed.size;
      change();list.reveal(start);
    },false,'back');
  }
  const toggleRows=(rows,enabled,render)=>{
    const clearing=!enabled&&rows.some(m=>m.id===p.defaultModel);
    for(const row of rows)row.enabled=enabled;
    change(clearing);render();
  };
  function remove(rows,render) {
    const affectedAgents=affected(rows);
    const message='保存供应商后从该线路删除。保存前可撤销删除。'+(affectedAgents?'已接入的 '+affectedAgents+' 将无法调用这些模型。':'');
    removeConfirm(ui,rows,message,()=>{
      const ids=new Set(rows.map(m=>m.id));
      for(const m of rows)removed.set(m.id,m);
      undo.hidden=false;
      p.models=p.models.filter(m=>!ids.has(m.id));
      change(ids.has(p.defaultModel));render();
    });
  }
  function prefix(rows,render) {
    if(!rows.length)throw new Error('请先选择要修改的模型。');
    const value=input('显示名前缀',rows[0].prefix,'例如 诺亚 · ');
    value.maxLength=52;
    modal('设置 '+rows.length+' 个模型的前缀',[field('显示名前缀',value),note('保留末尾空格，留空清除。不改变请求 ID。')],'应用前缀',()=>{
      for(const m of rows)m.prefix=value.value;
      change();render();
    });
  }
  function edit(m) {
    const id=input('模型 ID',m?.id??'','例如 gpt-5.5');
    id.maxLength=180;id.readOnly=!!m;
    const display=input('显示名',m?.displayName??'','默认使用模型 ID');
    const prefix=input('前缀',m?.prefix??'','可选');
    const size=input('上下文窗口',m?.contextWindow??'','128000','number');size.min='1';
    const sort=input('排序',m?.sort??p.models.length+1,'','number');sort.min='0';
    const enabled=check('启用模型',m?.enabled??true);
    modal(m?'编辑模型':'手动添加模型',[field('模型 ID',id),el('div','grid',field('前缀',prefix),field('显示名',display),
      field('上下文窗口',size),field('排序',sort)),toggle('启用模型',enabled,true)],m?'完成编辑':'添加',()=>{
      const key=modelId(id.value);
      if(!m&&p.models.some(row=>row.id===key))throw new Error('此模型已在供应商列表中。');
      const next=validateModel({id:key,prefix:prefix.value,displayName:display.value,
        contextWindow:size.value?Number(size.value):null,sort:Number(sort.value||0),enabled:enabled.checked});
      if(m)Object.assign(m,next);
      else {
        p.models.push(next);
        removed.delete(key);undo.hidden=!removed.size;
      }
      if(!m&&!p.defaultModel&&next.enabled)p.defaultModel=key;
      change(!next.enabled&&key===p.defaultModel);
      if(!m&&p.models.length>8)list.find(key);else list.render();
    },false,m?'edit':'cube');
  }
  const list=modelList(box,ui,{
    filters:[['all','全部状态'],['on','已启用'],['off','已停用']],
    items:()=>p.models,
    summary:source=>source.filter(m=>m.enabled).length+' / '+source.length+' 启用',
    match:(m,q,s)=>includes(m.id+' '+modelLabel(m),q)&&(s==='all'||m.enabled===(s==='on')),
    draw(m,render) {
      const label=modelLabel(m);
      const parts=[label===m.id?'':m.id,m.contextWindow?m.contextWindow.toLocaleString()+' tokens':'','排序 '+m.sort].filter(Boolean);
      return {title:label,detail:note(parts.join(' · ')),badge:status(m.id===p.defaultModel?'默认':m.enabled?'已启用':'已停用',m.enabled),
        buttons:[modelBtn(ui,'编辑',m,()=>edit(m)),modelBtn(ui,m.enabled?'停用':'启用',m,()=>toggleRows([m],!m.enabled,render)),
          modelBtn(ui,'删除',m,()=>remove([m],render),true)]};
    },
    bulk(rows,render) {
      return [btn('批量启用',null,()=>toggleRows(rows,true,render),'plain'),btn('批量停用',null,()=>toggleRows(rows,false,render),'plain'),
        btn('批量前缀',null,()=>prefix(rows,render),'plain'),btn('批量删除',null,()=>remove(rows,render),'danger plain')];
    }
  });
  return {...list,add:()=>edit(),undo,recover};
}

export function catalogModels(box,items,ui,changed) {
  const overrides=new Map();
  const rule=m=>overrides.has(m.id)?overrides.get(m.id):m.action;
  const state=m=>rule(m)==='remove'?'removed':rule(m)==='hide'||(!rule(m)&&m.hidden)?'off':'on';
  const set=(rows,action,render)=>{
    const apply=()=>{
      for(const m of rows) {
        const next=action==='enable'?(m.hidden?'show':''):action==='hide'&&m.hidden?'':action;
        if(m.action===next)overrides.delete(m.id);else overrides.set(m.id,next);
      }
      changed(overrides.size);render();
    };
    if(action==='remove')removeConfirm(ui,rows,'写入后从 Codex 目录移除。源缓存保留，后续同步不会自动加回。可在「已删除」中恢复。',apply);
    else apply();
  };
  modelList(box,ui,{
    filters:[['all','全部状态'],['on','已启用'],['off','已停用'],['removed','已删除'],['changed','待写入']],
    items:()=>items,summary:rows=>rows.filter(m=>state(m)==='on').length+' / '+rows.length+' 启用',
    match:(m,q,s)=>includes(m.id+' '+m.label+' '+m.source,q)&&(s==='all'||s===state(m)||s==='changed'&&overrides.has(m.id)),
    draw(m,render) {
      const value=state(m);
      const buttons=[];
      if(!m.orphan&&value!=='removed'){
        buttons.push(modelBtn(ui,value==='on'?'停用':'启用',m,()=>set([m],value==='on'?'hide':'enable',render)),
          modelBtn(ui,'删除',m,()=>set([m],'remove',render),true));
      }
      if(overrides.has(m.id))buttons.unshift(modelBtn(ui,'撤销',m,()=>{overrides.delete(m.id);changed(overrides.size);render();}));
      else if(m.action&&(value==='removed'||m.orphan))buttons.push(modelBtn(ui,'恢复',m,()=>set([m],'',render)));
      const detail=[m.label===m.id?'':m.id,m.source,overrides.has(m.id)?'待写入':''].filter(Boolean);
      return {title:m.label,detail:note(detail.join(' · ')),badge:status(({on:'已启用',off:'已停用',removed:'已删除'})[value],value==='on'),buttons};
    },
    bulk(rows,render) {
      const valid=rows.filter(m=>!m.orphan&&state(m)!=='removed');
      const restore=rows.filter(m=>rule(m));
      return [...(valid.length?[ui.btn('批量启用',null,()=>set(valid,'enable',render),'plain'),
        ui.btn('批量停用',null,()=>set(valid,'hide',render),'plain'),ui.btn('批量删除',null,()=>set(valid,'remove',render),'danger plain')]:[]),
        restore.length?ui.btn('恢复原设置',null,()=>set(restore,'',render),'plain'):null];
    }
  });
  return ()=>[...overrides.entries()].map(([id,action])=>({id,action:action||'restore'}));
}
