// Validate just the isolated Codex approval written on the user's behalf by
// the native app server. Never authorize an arbitrary key supplied by a page.
import {isDeepStrictEqual} from 'node:util';
import {parseTOML,getStaticTOMLValue} from './vendor/toml.mjs';
import {Notice,check} from '../shared/providers.mjs';

const unsafe='原有钩子授权已变化。请在 Codex 的 /hooks 核对，未覆盖其他授权。';
const parse=text=>{
  try {
    const doc=parseTOML((text??'').replace(/^\uFEFF/,''),{tomlVersion:'1.0'});
    return {value:getStaticTOMLValue(doc),tables:doc.body[0].body.filter(n=>n.type==='TOMLTable')};
  } catch {throw new Notice('无法核对 config.toml，请在 Codex 的 /hooks 审核。');}
};
const keys=n=>n.key.keys.map(k=>k.name??k.value);
const isTable=(node,path)=>isDeepStrictEqual(keys(node),path);
export function approvalReceipt(before,hook) {
  const {value,tables}=parse(before);
  const key=hook.key, digest=hook.currentHash;
  check(typeof key==='string'&&/^sha256:[a-f0-9]{64}$/.test(digest),unsafe);
  check(!Object.hasOwn(value?.hooks?.state??{},key),'此位置已有授权配置，请先在 Codex 的 /hooks 中核对。');
  return {key,digest,hadState:tables.some(n=>isTable(n,['hooks','state'])),
    hadHooks:tables.some(n=>isTable(n,['hooks']))};
}
function exactEntry(value,r){
  const state=value?.hooks?.state;
  return !!state&&Object.hasOwn(state,r.key)&&isDeepStrictEqual(Object.entries(state[r.key]??{}),[['trusted_hash',r.digest]]);
}
// The Codex writer may normalize line endings. The only permitted semantic
// difference is the one consent the user just reviewed.
export function isOnlyApproval(before,after,r) {
  try {
    const {value}=parse(before), updated=parse(after).value;
    if(!exactEntry(updated,r)||Object.hasOwn(value?.hooks?.state??{},r.key))return false;
    delete updated.hooks.state[r.key];
    if(!value?.hooks?.state&&!Object.keys(updated.hooks.state).length)delete updated.hooks.state;
    if(!value?.hooks&&!Object.keys(updated.hooks).length)delete updated.hooks;
    return isDeepStrictEqual(updated,value);
  } catch {return false;}
}
// On disconnect preserve any later edits, including unrelated hook decisions.
// Refuse to remove an altered decision or a nonstandard inline table.
export function withdrawApproval(text,r) {
  const original=text;
  const {value,tables}=parse(text);
  if(!Object.hasOwn(value?.hooks?.state??{},r.key))return text;
  check(exactEntry(value,r),unsafe);
  const node=tables.find(n=>isTable(n,['hooks','state',r.key]));
  check(node&&node.body.length===1,unsafe);
  const remove=[node];
  if(!r.hadState&&Object.keys(value.hooks.state).length===1){
    const state=tables.find(n=>isTable(n,['hooks','state']));
    if(state&&!state.body.length)remove.push(state);
    if(!r.hadHooks&&Object.keys(value.hooks).length===1){
      const root=tables.find(n=>isTable(n,['hooks']));
      if(root&&!root.body.length)remove.push(root);
    }
  }
  const bom=text.startsWith('\uFEFF')?1:0;
  for(const table of remove.sort((a,b)=>b.range[0]-a.range[0])){
    const [a,b]=table.range.map(i=>i+bom);
    // Keep user comments intact when removing a declaration with annotations.
    const noteLines=text.slice(a,b).split(/\r?\n/).filter(line=>line.trimStart().startsWith('#'));
    const tail=text.slice(b);
    const nl=text.includes('\r\n')?'\r\n':'\n';
    text=text.slice(0,a)+(noteLines.length?noteLines.join(nl)+nl:'')+tail.replace(/^\r?\n/,'');
  }
  // A preexisting empty parent is allowed and must remain empty.
  check(isOnlyApproval(text,original,r),unsafe);
  return text;
}
