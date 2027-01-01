import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {parseDocument,isMap,isSeq,parseTree,getNodeValue,modify,applyEdits} from './vendor/formats.mjs';
import {parseTOML} from './vendor/toml.mjs';
import {read,hash} from './files.mjs';
import {check,record,Notice} from '../shared/providers.mjs';

const conflict='Agent 的受管配置有外部改动，已停止写入。请核对原文件。';
const occupied='同名 Agent 配置已存在，请先核对原有中转，避免覆盖。';
const invalid='Agent 配置格式不受支持，未写入。请先在原客户端核对文件。';
const eol=text=>text.includes('\r\n')?'\r\n':'\n';
const digest=value=>hash(JSON.stringify(value));
const get=(value,keys)=>keys.reduce((obj,key)=>obj!=null&&Object.hasOwn(obj,key)?obj[key]:undefined,value);
function jsonDoc(text) {
  let raw=text;
  function parse() {
    const errors=[];
    const root=parseTree(raw,errors,{allowTrailingComma:true});
    check(root?.type==='object'&&!errors.length,invalid);
    function unique(node) {
      if(node.type==='object') {
        const keys=node.children.map(child=>child.children[0].value);
        check(new Set(keys).size===keys.length,invalid);
      }
      node.children?.forEach(unique);
    }
    unique(root);
    // jsonc-parser returns null-prototype objects. Normalize nested rows too
    // so appending to an existing native model list survives the read-back.
    return structuredClone(getNodeValue(root));
  }
  let value=parse();
  return {
    get value(){return value;},
    set(keys,data,group) {
      const current=group&&get(value,keys);
      const edit=(target,row)=>{
        const formattingOptions={tabSize:2,insertSpaces:true,eol:eol(text)};
        raw=applyEdits(raw,modify(raw,target,row,{formattingOptions}));
      };
      // Keep comments on existing rows when editing an annotated provider list.
      if(current&&/(?:^|[\s,\[{}])\/[*/]/m.test(raw)) {
        for(let i=current.length-1;i>=0;i--)
          if(current[i]?.[group.key]===group.id)edit([...keys,i],undefined);
        for(const row of data.slice(current.length))edit([...keys,-1],row);
      } else edit(keys,data);
      value=parse();
    },
    text:()=>raw
  };
}
function yamlDoc(text) {
  const doc=parseDocument(text);
  check(!doc.errors.length&&!doc.warnings.length && (doc.contents==null||isMap(doc.contents)),invalid);
  if(doc.contents==null)doc.contents=doc.createNode({});
  // Refuse aliases and merge keys rather than flatten an inherited provider.
  const value=doc.toJS({maxAliasCount:0});
  check(!Object.hasOwn(value,'<<')&&!Object.hasOwn(value.providers??{},'<<')&&!Object.hasOwn(value.custom_provider??{},'<<'),invalid);
  return {
    get value(){return doc.toJS({maxAliasCount:0});},
    set(keys,data){if(data===undefined)doc.deleteIn(keys);else doc.setIn(keys,data);},
    text:()=>doc.toString({lineWidth:0}).replace(/\n/g,eol(text))
  };
}

// Keep the old values of the small number of fields we take over, never an
// unredacted preview. Unrelated edits outside those fields can survive detach.
export async function structuredFile(file,previous,build,{yaml,initial={},strictJson,nullableLists}={}) {
  const before=await read(file),bom=before?.startsWith('\uFEFF')?'\uFEFF':'';
  if(strictJson&&before!==null) {
    try {JSON.parse(before);}
    catch {throw new Notice('Copilot 供应商文件需要严格 JSON，请检查语法并移除注释、尾逗号。原文件未更改。');}
  }
  const make=yaml?yamlDoc:jsonDoc;
  try {
    const doc=make(before?.slice(bom.length).trim()?before.slice(bom.length):JSON.stringify(initial)+'\n');
    const expected=structuredClone(doc.value);
    const set=(keys,data,group)=>{
      let obj=expected;
      for(const key of keys.slice(0,-1)) {
        if(!Object.hasOwn(obj,key))obj[key]={};
        obj=record(obj[key]);
      }
      if(data===undefined)delete obj[keys.at(-1)];
      else obj[keys.at(-1)]=data;
      doc.set(keys,data,group);
    };
    if(previous) {
      for(const {keys,written,original,group} of [...previous.fields].reverse()) {
        const current=get(doc.value,keys);
        if(group) {
          check(Array.isArray(current)&&digest(current.filter(row=>row?.[group.key]===group.id))===written,conflict);
          const others=current.filter(row=>row?.[group.key]!==group.id);
          if(!others.length&&original===null)set(keys,null);
          else set(keys,others,group);
        } else {
          check(digest(current)===written,conflict);
          set(keys,original);
        }
      }
      for(const keys of previous.created) {
        const obj=get(doc.value,keys);
        if(obj && !Object.keys(obj).length)set(keys,undefined);
      }
    }
    const state={fields:[],created:[],newFile:previous?.newFile??before===null};
    function rememberParents(keys) {
      for(let i=1;i<keys.length;i++) {
        const prefix=keys.slice(0,i);
        if(get(doc.value,prefix)===undefined)state.created.unshift(prefix);
      }
    }
    function put(keys,value,replace=false) {
      const original=get(doc.value,keys);
      check(replace || original===undefined,occupied);
      if(isDeepStrictEqual(original,value))return;
      rememberParents(keys);
      state.fields.push({keys,written:digest(value),...(original===undefined?{}:{original})});
      set(keys,value);
    }
    // Copilot and ZCode mix different providers in the same list. Only own
    // rows for this ID, keeping unrelated credentials out of the route file.
    function append(keys,key,id,rows) {
      const current=get(doc.value,keys);
      check(current===undefined||Array.isArray(current)||(nullableLists&&current===null),invalid);
      check(!current?.some(row=>row?.[key]===id),occupied);
      if(current===undefined) {
        rememberParents(keys);
        state.created.unshift(keys);
      }
      const group={key,id};
      if(rows.length)state.fields.push({keys,group,written:digest(rows),...(current===null?{original:null}:{})});
      if(rows.length||current===undefined)set(keys,[...(current??[]),...rows],group);
    }
    if(build)build(doc.value,put,append);
    let after=bom+doc.text();
    check(isDeepStrictEqual(structuredClone(make(after.slice(bom.length)).value),expected),invalid);
    if(!build && state.newFile && isDeepStrictEqual(expected,initial))after=null;
    return {edit:{file,before,after},state};
  } catch(e) {if(e instanceof Notice)throw e;throw new Notice(path.basename(file)+' '+invalid);}
}

// A DSH Web overlay and native TOML tables are additive. Locate just this
// block on subsequent edits. Never evaluate DSH tags or rewrite the rest.
export async function additiveFile(file,previous,body,kind) {
  const before=await read(file),base=before??'',nl=eol(base);
  const start='# BEGIN codex-api-providers',end='# END codex-api-providers';
  const bom=base.startsWith('\uFEFF')?'\uFEFF':'';
  let raw=base.slice(bom.length);
  if(previous) {
    const i=raw.indexOf(start),j=raw.indexOf(end,i+start.length);
    check(i>=0&&j>i&&hash(raw.slice(i,j+end.length))===previous.written,conflict);
    const suffix=raw.slice(j+end.length).replace(/^\r?\n/,'');
    const prefix=raw.slice(0,i);
    raw=(previous.separator&&!suffix?prefix.replace(/\r?\n$/,''):prefix)+(previous.empty||'')+suffix;
  }
  check(!raw.includes(start)&&!raw.includes(end),occupied);
  let empty='';
  if(kind==='dsh'&&body) {
    const doc=parseDocument(raw);
    check(!doc.errors.length && (!doc.contents||isSeq(doc.contents)),invalid);
    if(doc.contents?.flow) {
      check(!doc.contents.items.length,'DeepSeek 的配置为行内列表，无法安全追加，请改用普通列表。');
      empty=raw;raw='';
    }
    check(!/^\s*\.\.\.\s*$/m.test(raw),'DeepSeek 配置含文档结束标记，请先核对。');
  }
  const separator=!!raw&&!raw.endsWith('\n');
  const block=start+nl+(body??'').replace(/\n/g,nl)+nl+end;
  let after=bom+raw+(body?(separator?nl:'')+block+nl:'');
  if(kind==='dsh') {
    const doc=parseDocument(after);
    check(!doc.errors.length&&(!doc.contents||isSeq(doc.contents)),invalid);
    if(body)check(isSeq(doc.contents?.items.at(-1)?.get?.('insert',true)),invalid);
  }
  if(kind==='toml') {
    try { parseTOML(after.slice(bom.length),{tomlVersion:'1.0'}); }
    catch { throw new Notice('Agent 配置有语法错误或同名模型，已取消写入。'); }
  }
  const newFile=previous?.newFile??before===null;
  if(!body&&newFile&&!after)after=null;
  return {edit:{file,before,after},state:{newFile,separator,empty,written:hash(block)}};
}
