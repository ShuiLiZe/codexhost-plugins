import path from 'node:path';
import {check} from '../shared/providers.mjs';
import {read,hash,parse} from './files.mjs';

// The live scheduler never reads historical samples, votes or task settings
// from archives. Only public labels and event rows belong in an archive.
const compact=({detail,...fields})=>({...fields,hasDetail:!!detail});
const validId=id=>typeof id==='string'&&/^[a-f0-9]{16}$/.test(id);
const gone='归档已变化，请刷新历史记录。';
const meta=(task,events,reason,time)=>({
  name:task.name,model:task.model,native:!!task.native,agent:task.native?task.agent||'codex':'',
  agentName:task.native?task.agentName||'Codex':'',archive:true,reason,time,
  count:events.length,probes:events.filter(e=>e.type==='probe').length,details:events.filter(e=>e.detail).length
});

export function historyStore(dir,tx,uid){
  const filename=id=>{
    check(typeof id==='string'&&/^arc-[a-f0-9]{16}$/.test(id),gone);
    return path.join(dir,id+'.json');
  };
  function archive(db,task,events,reason,time){
    if(!events.length)return {next:db,files:[]};
    check(events.length<=200&&events.every(e=>e.id===task.id),'历史归属异常，已取消更改。');
    const id='arc-'+uid(),after=JSON.stringify({version:1,events})+'\n';
    const info={...meta(task,events,reason,time),id,revision:hash(after)};
    return {next:{...db,archives:[info,...db.archives]},files:[{file:filename(id),before:null,after}],id};
  }
  async function open(db,id){
    const info=db.archives.find(x=>x.id===id);
    check(info,gone);
    const file=filename(id),before=await read(file);
    check(before!==null&&hash(before)===info.revision,'归档校验失败，请检查本机备份。');
    const {version,events}=parse(before,'历史归档');
    check(version===1&&Array.isArray(events)&&events.length===info.count,gone);
    return {info,file,before,events};
  }
  async function rows(db,{id,offset=0}){
    const {events}=await open(db,id);
    check(Number.isInteger(offset)&&offset>=0&&offset<events.length,'历史页码无效。');
    // Keep phone RPCs small. A single report is fetched only on demand.
    const page=events.slice(offset,offset+40).map(e=>({...compact(e),archiveId:id}));
    return {events:page,next:offset+page.length<events.length?offset+page.length:null};
  }
  async function detail(db,{archiveId,eventId}){
    const {events}=await open(db,archiveId);
    const item=events.find(e=>e.eventId&&e.eventId===eventId);
    check(item,gone);
    return {...item,archiveId};
  }
  async function purge(db,{id,revision,confirm}){
    const {info,file,before}=await open(db,id);
    check(info.revision===revision&&confirm===true,'请确认要清除的归档及记录数。');
    return {next:{...db,archives:db.archives.filter(x=>x.id!==id)},files:[{file,before,after:null}]};
  }
  async function legacy(db,raw,restore){
    const items=[],seen=new Set([...db.tasks.map(t=>t.id),...db.recoveredIds]);
    let newer=db;
    for await(const snap of tx.previousGuard(raw)){
      const old=parse(snap.before,'旧版备份');
      if(old.version!==1||!Array.isArray(old.tasks)||!Array.isArray(old.events))break;
      // Require the actual legacy deletion transition, not a missing task
      // inferred from an arbitrary old snapshot. Never revive cleared archives.
      if(snap.scope==='guard'&&old.historyVersion===undefined&&newer.historyVersion===undefined){
        for(const task of old.tasks){
          if(!validId(task.id)||seen.has(task.id)||newer.tasks.some(t=>t.id===task.id)||
              newer.events.some(e=>e.id===task.id)||old.tasks.length!==newer.tasks.length+1)continue;
          const events=old.events.filter(e=>e.id===task.id);
          if(!events.length||events.length>200)continue;
          seen.add(task.id);
          const key=hash(snap.proof+'-'+task.id);
          if(restore?.key===key){
            check(restore.confirm===true,'请确认仅找回旧版历史。');
            const next={...db,recoveredIds:[...db.recoveredIds,task.id]};
            return archive(next,task,events,'legacy',snap.time);
          }
          items.push({...meta(task,events,'legacy',snap.time),key});
        }
      }
      newer=old;
    }
    check(!restore,'备份已轮换或记录已经找回，请重新检查。');
    return {items};
  }
  return {archive,rows,detail,purge,legacy};
}
