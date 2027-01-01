import {mkdir, open, readFile, lstat, rename, unlink, readdir, rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {check,Notice} from '../shared/providers.mjs';

export const hash = value => value == null ? null : createHash('sha256').update(value).digest('hex');
export const json = v => JSON.stringify(v,null,2) + '\n';
export const parse = (text, label) => {
  try { return JSON.parse(text.replace(/^\uFEFF/,'')); }
  catch { throw new Notice(label + ' 格式损坏，已停止写入。'); }
};

export async function read(file,maxBytes=32*1024*1024) {
  try {
    const info = await lstat(file);
    check(info.isFile() && !info.isSymbolicLink(), '拒绝操作链接或非常规文件。');
    check(info.size <= maxBytes, '目标文件超过 '+(maxBytes/1024/1024)+' MiB，请先检查。');
    const buf = await readFile(file);
    const text = buf.toString('utf8');
    check(Buffer.from(text).equals(buf), '目标文件不是有效的 UTF-8 文本。');
    return text;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
export async function atomic(file, text) {
  if (text == null) { await unlink(file).catch(e=>{if(e.code!=='ENOENT') throw e;}); return; }
  await mkdir(path.dirname(file),{recursive:true,mode:0o700});
  const temp = file + '.' + randomUUID() + '.tmp';
  const fd = await open(temp,'wx',0o600);
  try {
    try { await fd.writeFile(text); await fd.sync(); } finally { await fd.close(); }
    await rename(temp,file);
  } finally { await unlink(temp).catch(()=>{}); }
}

const stale = '文件在预览后发生变化，请刷新后重新预览。';
async function rollback(folder, items) {
  let failed = false;
  for (const [index,item] of [...items.entries()].reverse()) {
    try {
      const now = hash(await read(item.file));
      if (now === item.before) continue;
      check(now === item.after, stale);
      const backup = item.before === null ? null : await read(path.join(folder,index+'.bak'));
      check(hash(backup) === item.before, '备份校验失败。');
      await atomic(item.file, backup);
    } catch { failed = true; }
  }
  check(!failed, '回滚未完成，文件可能被其他程序修改。请保护 dataDir/history 内的备份并人工核对。');
}
export async function transactions(dataDir) {
  const base = path.join(dataDir,'history');
  await mkdir(base,{recursive:true,mode:0o700});
  const list = [];
  for (const dir of await readdir(base,{withFileTypes:true})) {
    if (!dir.isDirectory() || !/^\d+-[a-f0-9-]+$/.test(dir.name)) continue;
    const folder = path.join(base,dir.name);
    const raw = await read(path.join(folder,'record.json'));
    if (!raw) continue;
    const record = parse(raw,'备份记录');
    if (await read(path.join(folder,'committed'))) list.push({...record,folder});
    else if (!(await read(path.join(folder,'cancelled')))) {
      await rollback(folder,record.items);
      await atomic(path.join(folder,'cancelled'),'1');
    }
  }
  list.sort((a,b)=>b.time-a.time);
  const last = scope => list.find(r=>r.scope===scope);
  async function commit(scope, changes, guards = []) {
    const edits = changes.filter(c=>c.before!==c.after);
    if (!edits.length) return false;
    const time = Math.max(Date.now(), (list[0]?.time??0)+1);
    const folder = path.join(base,time+'-'+randomUUID());
    const items = edits.map(c=>({file:c.file,before:hash(c.before),after:hash(c.after)}));
    const meta = {time,scope,items};
    await mkdir(folder,{mode:0o700});
    for (const [i,c] of edits.entries()) {
      check(c.after === null || Buffer.byteLength(c.after)<=32*1024*1024, '写入文件过大。');
      if (c.before !== null) await atomic(path.join(folder,i+'.bak'),c.before);
    }
    for (const c of [...changes,...guards]) check(await read(c.file) === c.before, stale);
    await atomic(path.join(folder,'record.json'),json(meta));
    try {
      for (const c of edits) {
        check(await read(c.file) === c.before, stale);
        await atomic(c.file,c.after);
      }
      await atomic(path.join(folder,'committed'),'1');
    } catch (e) {
      await rollback(folder,items);
      await atomic(path.join(folder,'cancelled'),'1');
      throw e;
    }
    list.unshift({...meta,folder});
    const keep = scope === 'providers' ? 1 : 8;
    for (const old of list.filter(x=>x.scope===scope).slice(keep)) {
      await rm(old.folder,{force:true,recursive:true}).catch(()=>{});
      list.splice(list.indexOf(old),1);
    }
    return true;
  }
  async function restoreEdits(scope,time,transform=edit=>edit.after) {
    const old = last(scope);
    check(old && old.time === time, '备份已更改或不存在，请刷新后重试。');
    const edits = [];
    for (const [i,item] of old.items.entries()) {
      const before = await read(item.file);
      check(hash(before) === item.after, '写入后文件已被外部修改，已阻止覆盖。请人工核对备份。');
      const after = item.before === null ? null : await read(path.join(old.folder,i+'.bak'));
      check(hash(after) === item.before, '备份校验失败。');
      edits.push({file:item.file,before,after:transform({file:item.file,before,after})});
    }
    return edits;
  }
  async function restore(scope,time,transform) {
    return commit(scope,await restoreEdits(scope,time,transform));
  }
  return {last,commit,restore,restoreEdits};
}
