import {check,providerId,validate} from '../shared/providers.mjs';
import {hash,parse} from './files.mjs';

function snapshot(text,id) {
  const rows=parse(text,'供应商数据')?.providers;
  check(Array.isArray(rows)&&rows.length<=100,'供应商数据无效。');
  const matches=rows.filter(p=>p?.id===id);
  check(matches.length<=1,'供应商 ID 重复。');
  if(!matches.length)return null;
  const [raw]=matches;
  const p=validate(raw);
  // 0.0.1 databases have no instance. Match the upgrade in backend/index.mjs.
  const instance=raw.instance??hash(JSON.stringify([p.id,p.baseUrl,p.wireApi]));
  check(typeof instance==='string'&&instance.length>0,'供应商实例无效。');
  const secrets=rows.flatMap(row=>[row?.apiKey,row?.bridgeToken]).filter(s=>typeof s==='string'&&s);
  return {baseUrl:p.baseUrl,wireApi:p.wireApi,instance,models:p.models,secrets};
}

export async function listRemovedModels(tx,dbPath,{id,revision}) {
  providerId(id);
  const last=tx.last('providers');
  if(!last)return {models:[]};
  check(last.items?.length===1&&last.items[0]?.file===dbPath,'供应商备份记录无效。');
  const [{before,after}]=await tx.restoreEdits('providers',last.time);
  check(before!==null&&hash(before)===revision,'供应商已更新，请刷新后重试。');
  if(after===null)return {models:[]};
  const current=snapshot(before,id),prior=snapshot(after,id);
  if(!current||!prior||current.baseUrl!==prior.baseUrl||current.wireApi!==prior.wireApi||
    current.instance!==prior.instance)return {models:[]};

  const existing=new Set(current.models.map(m=>m.id));
  const secrets=new Set([...prior.secrets,...current.secrets]);
  const models=[];
  for(const {id,displayName,prefix,sort,contextWindow} of prior.models) {
    if(existing.has(id))continue;
    for(const secret of secrets) {
      check(![id,displayName,prefix].some(s=>s.includes(secret)),'模型信息包含凭据，无法恢复。');
    }
    models.push({id,displayName,prefix,sort,contextWindow,enabled:false});
  }
  return {models};
}
