import {check} from '../shared/providers.mjs';
import {hash} from './files.mjs';

function rules(settings) {
  const list=settings.modelVisibility??[];
  check(Array.isArray(list),'模型显示设置格式无效。');
  return list;
}

export function hiddenIds(settings,id) {
  const saved=rules(settings).find(rule=>rule.id===id);
  return new Set(saved?.hidden.map(m=>m.id));
}

export function checkVisible(settings,id,ids) {
  const hidden=hiddenIds(settings,id);
  check(ids.every(key=>!hidden.has(key)),'该模型已隐藏。请在「模型显示」中恢复，或选择其他默认模型。');
}

// Only the native picker labels enter shared settings. Never accept labels or
// Agent names supplied by the page, and keep credentials outside this document.
export function modelVisibility(item,settings,name) {
  const {id}=item;
  const entries=rules(settings);
  const previous=entries.find(rule=>rule.id===id)?.hidden??[];
  const hidden=new Set(previous.map(m=>m.id));
  const groups=new Map(),owners=new Map();
  for(const {baseId,title,ref} of item.models) {
    if(!groups.has(baseId))groups.set(baseId,{id:baseId,label:title,labels:new Set()});
    const group=groups.get(baseId);
    if(!ref.serviceTier&&ref.id===baseId)group.label=title;
    if(ref.id!==baseId)(group.ids??=[]).push(ref.id);
    group.labels.add(title);
    if(!owners.has(title))owners.set(title,new Set());
    owners.get(title).add(baseId);
  }
  const missing=previous.filter(m=>!groups.has(m.id));
  const models=[...groups.values()].map(({id,label,labels,ids})=>{
    const row={id,label,hidden:hidden.has(id),ambiguous:[...labels].some(title=>owners.get(title).size>1)};
    // Some older catalogs give fast mode its own opaque identifier.
    const aliases=ids?.filter(key=>!groups.has(key));
    if(aliases?.length)row.ids=aliases;
    return row;
  });
  const revision=hash(JSON.stringify([id,name,previous,item.models.map(m=>[m.baseId,m.key,m.title])]));
  const view={revision,models,unavailableCount:missing.length,ambiguousName:!name};

  function update({hiddenIds,visibilityRevision}) {
    check(visibilityRevision===revision,'模型目录或显示设置已更新，请刷新 Agent 后重试。');
    check(Array.isArray(hiddenIds),'请选择要隐藏的模型。');
    const chosen=new Set(hiddenIds);
    check(chosen.size===hiddenIds.length&&hiddenIds.every(key=>groups.has(key)),'模型重复或已不在当前目录，请刷新 Agent。');
    check(!chosen.size||chosen.size<groups.size,'请至少保留一个显示的模型。');
    const modelVisibility=entries.filter(rule=>rule.id!==id);
    if(chosen.size) {
      // A shared label is safe only if every model with that label is hidden.
      const visibleTitles=new Set(),hidden=[];
      for(const group of groups.values())if(!chosen.has(group.id)) {
        for(const title of group.labels)visibleTitles.add(title);
      }
      for(const row of models)if(chosen.has(row.id)) {
        const label=visibleTitles.has(row.label)?null:row.label;
        const labels=[...groups.get(row.id).labels].filter(title=>title!==label&&!visibleTitles.has(title));
        hidden.push({id:row.id,label,...(labels.length&&{labels}),...(row.ids&&{ids:row.ids})});
      }
      // Missing IDs may return later. Their old labels could now belong to
      // other models, so never match those stale names in the Web picker.
      for(const m of missing)hidden.push({id:m.id,label:null});
      modelVisibility.push({id,name,hidden});
    }
    const values={...settings,modelVisibility};
    check(Buffer.byteLength(JSON.stringify({settingsRevision:Number.MAX_SAFE_INTEGER,values}))<=1024*1024,
      '模型显示设置过大，请减少隐藏的模型数量。');
    return values;
  }
  return {hidden,view,update};
}
