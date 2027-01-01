import {JsonText,RelayError,maxBody} from './relay-body.mjs';

export const isText=value=>typeof value==='string'||value instanceof JsonText;

// A Chat message can consist of many Responses text parts. Join the escaped
// interiors, preserving quotes, backslashes and multi-byte UTF-8 verbatim.
const newline=Buffer.from('\\n');
export function joinText(items) {
  if(!items.every(isText))throw new RelayError(400);
  if(items.length===1)return items[0];
  const parts=[];
  for(const item of items) {
    if(parts.length)parts.push(newline);
    parts.push(item instanceof JsonText?item.bytes:Buffer.from(JSON.stringify(item).slice(1,-1)));
  }
  return new JsonText(Buffer.concat(parts));
}

// Encode a plain JSON tree without ever building a multi-MiB UTF-16 string.
// Large strings stay as views of the input, so repeated SSE events share them.
export function encoded(value) {
  const parts=[];
  let pending='';
  function flush(){
    if(pending)parts.push(Buffer.from(pending));
    pending='';
  }
  function write(v) {
    if(pending.length>16384)flush();
    if(v instanceof JsonText) {
      pending+='"';flush();parts.push(v.bytes);pending+='"';
    } else if(Array.isArray(v)) {
      pending+='[';
      for(let i=0;i<v.length;i++){
        if(i)pending+=',';
        write(v[i]??null);
      }
      pending+=']';
    } else if(v!==null&&typeof v==='object') {
      pending+='{';
      let first=true;
      for(const k of Object.keys(v)) {
        if(v[k]===undefined)continue;
        if(!first)pending+=',';
        first=false;
        pending+=JSON.stringify(k)+':';
        write(v[k]);
      }
      pending+='}';
    } else pending+=JSON.stringify(v);
  }
  write(value);flush();
  return parts;
}

export function chatBody(value) {
  const parts=encoded(value);
  const length=parts.reduce((n,part)=>n+part.length,0);
  if(length>maxBody)throw new RelayError(413);
  return Buffer.concat(parts,length);
}

// A non-string function result becomes a JSON string inside the next request.
// Compact JSON contains no literal control bytes, only " and \ need escaping.
export function toolResult(value) {
  if(isText(value)||value===undefined)return value;
  const raw=chatBody(value);
  let size=raw.length;
  for(const b of raw)if(b===34||b===92)size++;
  if(size>maxBody)throw new RelayError(413);
  const escaped=Buffer.allocUnsafe(size);
  let i=0;
  for(const b of raw) {
    if(b===34||b===92)escaped[i++]=92;
    escaped[i++]=b;
  }
  return new JsonText(escaped);
}
