import {check,modelLabel} from '../shared/providers.mjs';
import {boundProvider} from './chat.mjs';

export const dshId='deepseek-harness';

// This is a projection for cached Host menus only. Routing reads the committed
// provider bindings, never settings supplied by a renderer.
export function pickerData({ctx,config,dsh,routes,providers,settings,write}) {
  const catalogs=new Map();
  function observe(id,models) {
    const rows=new Map();
    for(const {baseId,title,ref} of models) {
      if(!rows.has(baseId))rows.set(baseId,{id:baseId,label:title});
      const row=rows.get(baseId);
      if(title!==row.label)(row.labels??=[]).push(title);
      if(ref.id!==baseId)(row.ids??=[]).push(ref.id);
    }
    catalogs.set(id,rows);
  }
  function read(id) {
    if(id==='codex')return config.picker();
    if(id===dshId&&dsh.active())return dsh.picker();
    const route=routes.get(id);
    if(!route)return null;
    const p=boundProvider(route,providers());
    const known=[],allowed=[];
    for(const [i,key] of route.refs.entries()) {
      const source=p?.models.find(m=>m.id===route.models[i]);
      const row={id:key,label:source?modelLabel(source):key};
      known.push(row);
      if(source?.enabled)allowed.push(row);
    }
    return {known,allowed};
  }
  const entry=id=>settings().modelAccess?.find(e=>e.id===id);
  function current(id,models) {
    const selection=read(id);
    const gone=new Set([...(entry(id)?.removed??[]),...(selection?.known??[])].map(m=>m.id));
    for(const row of selection?.allowed??[])gone.delete(row.id);
    return models.filter(m=>!gone.has(m.baseId));
  }
  function count(id) {
    if(id==='codex')return read(id)?.allowed.length;
    if(id!==dshId||!dsh.active())return;
    const {allowed,known}=read(id);
    const ids=new Set(known.map(m=>m.id));
    const other=[...(catalogs.get(id)?.keys()??[])].filter(key=>!ids.has(key));
    return new Set([...other,...allowed.map(m=>m.id)]).size;
  }
  async function sync(confirmed,ids) {
    try {
      const before=await ctx.readSettings()||{};
      const values={...before};
      const entries=new Map((before.modelAccess??[]).map(e=>[e.id,e]));
      for(const id of new Set(ids)) {
        const prev=entries.get(id),selection=read(id);
        if(!prev&&!selection)continue;
        entries.delete(id);
        if(!selection&&id==='codex')continue;
        const catalog=catalogs.get(id),only=id==='codex';
        const model=({id,label})=>{
          const row=catalog?.get(id);
          if(!row)return {id,label};
          if(!label||label===row.label)return row;
          return {...row,labels:[...new Set([...(row.labels??[]),label])]};
        };
        const allowed=(selection?.allowed??[]).map(model);
        if(confirmed&&prev&&id===dshId&&!dsh.active()) {
          // Undoing DSH's first edit revives the native Web profile, possibly
          // alongside a pre-existing single relay.
          const native=(await dsh.get()).items.filter(m=>!m.provider&&m.applied);
          allowed.push(...native.map(model));
        }
        const history=[...(prev?.removed??[]),...(prev?.allowed??[]),...(selection?.known??[])];
        const removed=new Map(history.map(row=>[row.id,model(row)]));
        for(const row of allowed)removed.delete(row.id);
        const name=id==='codex'?'Codex':(await ctx.harnesses?.describe(id))?.name??prev?.name??id;
        entries.set(id,{id,name,only,allowed,removed:[...removed.values()]});
        // A reconfirmed model must be usable even if it was hidden in 0.0.4.
        if(confirmed&&values.modelVisibility) {
          const selected=new Set(allowed.map(row=>row.id));
          values.modelVisibility=values.modelVisibility.map(e=>e.id!==id?e:
            {...e,hidden:e.hidden.filter(m=>!only&&!selected.has(m.id))}).filter(e=>e.hidden.length);
        }
      }
      if(entries.size)values.modelAccess=[...entries.values()];
      else delete values.modelAccess;
      if(JSON.stringify(values)!==JSON.stringify(before))await write(values);
      return {ok:true};
    } catch {
      // The route transaction is already durable. Never retry it on a failed
      // UI notification. The Host can load the true catalog on restart.
      return {ok:true,menuWarning:'模型清单已写入，菜单未同步。请在任务结束后重载客户端。'};
    }
  }
  return {observe,current,count,publish:(...ids)=>sync(true,ids),refresh:(...ids)=>sync(false,ids),
    managed:()=>new Set([...routes.keys(),...(dsh.active()?[dshId]:[])]),
    checkLegacy(id){check(id!==dshId||!dsh.active(),'请在 DeepSeek Harness 的模型清单中管理中转。');}};
}
