import {isUtf8} from 'node:buffer';

export const maxBody=12*1024*1024;
export const maxInFlight=4*maxBody;

export class RelayError extends Error {
  constructor(status) {
    super(status===413?'Relay payload too large':status===429?'Relay busy':'Invalid relay request');
    this.status=status;
  }
}

// Account for a request before allocating its buffer. Keep the reservation
// until the upstream response ends, including SSE, errors and cancellation.
export function requestBudget(limit=maxInFlight) {
  let active=0,bytes=0,peakBytes=0,peakActive=0,rejected=0,total=0;
  return {
    stats:()=>({active,bytes,peakActive,peakBytes,rejected,limit,total}),
    enter() {
      let held=0;
      total++;
      peakActive=Math.max(peakActive,++active);
      return {
        reserve(size) {
          if(size>maxBody)throw new RelayError(413);
          if(bytes-held+size>limit){rejected++;throw new RelayError(429);}
          bytes+=size-held;held=size;
          peakBytes=Math.max(peakBytes,bytes);
        },
        release(){bytes-=held;held=0;active--;}
      };
    }
  };
}

export async function readRequest(req,slot) {
  const declared=req.headers['content-length'];
  const size=declared===undefined?0:Number(declared);
  if(!Number.isSafeInteger(size)||size<0)throw new RelayError(400);
  slot.reserve(size);
  let raw=Buffer.allocUnsafe(size),used=0;
  // Do not destroy the socket on an early limit error. The caller sends
  // the HTTP error with Connection: close and discards the remaining bytes.
  for await(const chunk of req.iterator({destroyOnReturn:false})) {
    const next=used+chunk.length;
    if(next>maxBody)throw new RelayError(413);
    if(next>raw.length) {
      if(declared!==undefined)throw new RelayError(400);
      const capacity=Math.min(maxBody,Math.max(65536,raw.length*2,next));
      slot.reserve(capacity);
      const grown=Buffer.allocUnsafe(capacity);
      raw.copy(grown,0,0,used);raw=grown;
    }
    chunk.copy(raw,used);used=next;
  }
  if(declared!==undefined&&used!==size)throw new RelayError(400);
  return inspectBody(raw.subarray(0,used));
}

// Validate JSON directly in the UTF-8 buffer. Only decode short root keys
// and the selected model. An input/tool string can be many MiB and contain
// JSON-looking fragments. Neither those nor nested fields control routing.
export const inspectBody=raw=>scan(raw);

// Only the Chat adapter needs a tree. Keep long, already validated JSON
// strings as byte slices (without the quotes), also for multiline SSE output.
export class JsonText {
  constructor(bytes){this.bytes=bytes;}
}
export const chatObject=raw=>scan(raw,true);

function scan(raw,decode=false) {
  let i=0,model=null,start=-1,end=-1,stream=false,seenStream=false,values=0;
  let keyBytes=0;
  const invalid=()=>{throw new RelayError(400);};
  const digit=c=>c>=48&&c<=57;
  function space() {
    while(raw[i]===32||raw[i]===10||raw[i]===13||raw[i]===9)i++;
  }
  function string() {
    if(raw[i++]!==34)invalid();
    while(i<raw.length) {
      const c=raw[i++];
      if(c===34)return;
      if(c<32)invalid();
      if(c!==92)continue;
      const escape=raw[i++];
      if(escape===117) {
        for(let n=0;n<4;n++) {
          const h=raw[i++];
          if(!digit(h)&&!(h>=65&&h<=70)&&!(h>=97&&h<=102))invalid();
        }
      } else if(escape!==34&&escape!==92&&escape!==47&&escape!==98&&escape!==102&&
        escape!==110&&escape!==114&&escape!==116)invalid();
    }
    invalid();
  }
  function digits() {
    if(!digit(raw[i]))invalid();
    do{i++;}while(digit(raw[i]));
  }
  function number() {
    if(raw[i]===45)i++;
    if(raw[i]===48)i++;else digits();
    if(raw[i]===46){i++;digits();}
    if(raw[i]===69||raw[i]===101) {
      i++;if(raw[i]===43||raw[i]===45)i++;
      digits();
    }
  }
  function literal(word) {
    for(let n=0;n<word.length;n++)if(raw[i++]!==word.charCodeAt(n))invalid();
  }
  function value(depth) {
    if(depth>256)invalid();
    if(decode&&++values>100000)throw new RelayError(413);
    const at=i;
    switch(raw[i]) {
      case 34:
        string();
        if(!decode)return;
        return i-at>512?new JsonText(raw.subarray(at+1,i-1)):JSON.parse(raw.toString('utf8',at,i));
      case 116:literal('true');return true;
      case 102:literal('false');return false;
      case 110:literal('null');return null;
      case 123:return object(depth);
      case 91:{
        const items=decode?[]:null;
        i++;space();
        if(raw[i]!==93) {
          for(;;) {
            const item=value(depth+1);
            if(decode)items.push(item);
            space();
            if(raw[i]!==44)break;
            i++;space();
          }
        }
        if(raw[i++]!==93)invalid();
        return items;
      }
      default:
        number();
        if(!decode)return;
        if(i-at>4096)throw new RelayError(413);
        return Number(raw.toString('ascii',at,i));
    }
  }
  function object(depth) {
    const record=decode?Object.create(null):null;
    i++;space();
    if(raw[i]===125){i++;return record;}
    for(;;) {
      const keyAt=i;
      string();
      // Six UTF-16 code units, each possibly written as a Unicode escape.
      if(decode&&(i-keyAt>65536||(keyBytes+=i-keyAt)>2*1024*1024))throw new RelayError(413);
      const key=decode||(!depth&&i-keyAt<=38)?JSON.parse(raw.toString('utf8',keyAt,i)):'';
      space();
      if(raw[i++]!==58)invalid();
      space();
      const at=i;
      const child=value(depth+1);
      if(decode)record[key]=child;
      else if(key==='model') {
        if(start!==-1)invalid();
        start=at;end=i;
        if(raw[at]===34&&end-start<=4096)model=JSON.parse(raw.toString('utf8',start,end));
      } else if(key==='stream') {
        if(seenStream||![116,102,110].includes(raw[at]))invalid();
        seenStream=true;stream=raw[at]===116;
      }
      space();
      if(raw[i]===125){i++;return record;}
      if(raw[i++]!==44)invalid();
      space();
    }
  }
  if(!isUtf8(raw))invalid();
  space();
  if(raw[i]!==123)invalid();
  const result=object(0);space();
  if(i!==raw.length)invalid();
  return decode?result:{raw,model,start,end,stream};
}

// Undici copies a Buffer passed as BodyInit. Instead send a known-length
// async iterable and release its references once the upload is consumed.
export function upload({raw,model,start,end},target=model) {
  const replacement=model===target?null:Buffer.from(JSON.stringify(target));
  const length=raw.length+(replacement?replacement.length-(end-start):0);
  async function* chunks() {
    try {
      if(!replacement){yield raw;return;}
      yield raw.subarray(0,start);
      yield replacement;
      yield raw.subarray(end);
    } finally {raw=null;}
  }
  return {length,body:chunks()};
}
