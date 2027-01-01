import {el,note,icon,select,field} from './ui.mjs';
import {stamp} from './insights.mjs';

export const archiveLabel=reason=>reason==='switched'?'已换模型':reason==='legacy'?'旧版已删除':'已删除';
export const archiveSummary=a=>a.probes+' 条检测报告 · '+(a.count-a.probes)+' 条操作 · '+a.details+' 份样本';
export const archiveTitle=a=>archiveLabel(a.reason)+' · '+stamp(a.time)+' · '+a.name;

export function historyActions(ctx,selectArchive){
  const {button,call,notify,popup,refresh}=ctx;
  async function recover(){
    const {items}=await call('legacyPreview');
    if(!items.length){
      popup('找回旧版历史',[
        note('未找到可找回的记录。旧版备份会轮换，已经找回或明确清除的归档不会重复出现。'),
        note('新版删除任务或更换模型时，会直接把现有记录保存在「已归档」。')
      ]);
      return;
    }
    const picker=select('旧版已删除的任务',items.map(x=>[x.key,archiveTitle(x)]),items[0].key);
    const info=el('div','rulePreview');
    const current=()=>items.find(x=>x.key===picker.value);
    picker.onchange=()=>{
      const a=current();
      info.replaceChildren(el('b','',a.agentName||'其他接口',' · ',a.model),note(archiveSummary(a)));
    };
    picker.onchange();
    popup('找回旧版历史',[
      field('选择已删除的任务',picker),info,
      note('仅找回本机备份中可校验的报告、样本和操作记录。不会还原任务、密钥、定时计划或禁用状态。')
    ],'找回到归档',async()=>{
      const entry=current();
      const {id}=await call('restoreArchive',{key:entry.key,confirm:true});
      selectArchive(id,entry.probes?'probes':'actions');await refresh();
      notify('已找回 '+entry.count+' 条记录。没有重新创建任务。');
    });
  }
  function remove(a){
    popup('清除这份归档？',[
      el('h3','',archiveTitle(a)),el('code','',a.model),
      el('div','warning',icon('trash'),archiveSummary(a)),
      note('将清除这份归档的全部记录，包括筛选范围以外的记录。页面无法撤销，请先导出需要的报告。'),
      note('其他归档和当前任务保持原样。本机事务备份会随写入轮换。')
    ],'确认清除归档',async()=>{
      await call('purgeArchive',{id:a.id,revision:a.revision,confirm:true});
      selectArchive('','probes');await refresh();notify('已清除所选归档。');
    },'danger');
  }
  return {recover:button('找回旧版历史','back',recover,'plain'),purge:a=>button('清除这份归档','trash',()=>remove(a),'plain')};
}

// Immutable snapshots need only one download while this page is mounted.
// Keep the event's original task ID for exports. Filter by archive ID instead.
export function archiveCache(call){
  const cache=new Map(),pending=new Map();
  function collect(items){
    const ids=new Set(items.map(a=>a.id));
    for(const id of cache.keys())if(!ids.has(id))cache.delete(id);
    return items.flatMap(a=>cache.get(a.id)??[]);
  }
  async function fetchOne(a){
    const rows=[];
    let offset=0;
    do{
      const page=await call('archiveEvents',{id:a.id,offset});
      rows.push(...page.events.map(e=>({...e,archiveReason:a.reason,archivedAt:a.time})));
      offset=page.next;
    }while(offset!==null);
    cache.set(a.id,rows);
  }
  async function load(items,active){
    const failed=[];
    for(const a of items){
      if(!active())break;
      if(cache.has(a.id))continue;
      if(!pending.has(a.id))pending.set(a.id,fetchOne(a).finally(()=>pending.delete(a.id)));
      try{await pending.get(a.id);}catch{failed.push(a.name);}
    }
    return failed;
  }
  return {collect,load,has:id=>cache.has(id)};
}
