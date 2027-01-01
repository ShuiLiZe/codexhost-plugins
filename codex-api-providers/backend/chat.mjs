import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {headers,limitedBytes} from './network.mjs';
import {isText,joinText,toolResult,chatBody,encoded} from './chat-json.mjs';
import {maxBody,chatObject,RelayError,readRequest,requestBudget,upload} from './relay-body.mjs';
import {apiPath,check, Notice,inCodex,usesBridge,providerProtocols} from '../shared/providers.mjs';

// Codex 0.180 accepts Responses only. Translate text and function calls locally.
// Each request is self-contained. Never forward inbound headers to the relay.
function translate(input) {
  const messages=[];
  if (input.instructions) messages.push({role:'system',content:input.instructions});
  const items=isText(input.input) ? [{role:'user',content:input.input}] : input.input;
  for (const item of items) {
    if (item.type==='function_call') {
      const call={id:item.call_id,type:'function',function:{name:item.name,arguments:item.arguments}};
      if (messages.at(-1)?.tool_calls) messages.at(-1).tool_calls.push(call);
      else messages.push({role:'assistant',content:null,tool_calls:[call]});
    } else if (item.type==='function_call_output') {
      messages.push({role:'tool',tool_call_id:item.call_id,content:toolResult(item.output)});
    } else if (item.role) {
      const content=isText(item.content)?item.content:joinText(item.content.map(x=>x.text));
      messages.push({role:item.role==='developer'?'system':item.role,content});
    } else check(item.type==='reasoning','不支持的输入。');
  }
  const tools=(input.tools??[]).filter(t=>t.type==='function').map(t=>({type:'function',
    function:{name:t.name,description:t.description,parameters:t.parameters}}));
  return {model:input.model,messages,tools:tools.length?tools:undefined,stream:false,
    max_tokens:input.max_output_tokens,temperature:input.temperature};
}
function send(res,request,result,signal) {
  const msg=result?.choices?.[0]?.message;
  check(msg && (isText(msg.content)||msg.tool_calls?.length)&&
    (!msg.tool_calls||Array.isArray(msg.tool_calls)&&msg.tool_calls.length<=1024),'Chat 返回内容无效。');
  const output=[];
  if (msg.content || !msg.tool_calls?.length) output.push({type:'message',id:'msg_'+randomUUID(),
    role:'assistant',status:'completed',content:[{type:'output_text',text:msg.content,annotations:[]}]});
  for (const call of msg.tool_calls??[]) output.push({type:'function_call',id:'fc_'+randomUUID(),call_id:call.id,
    name:call.function.name,arguments:call.function.arguments,status:'completed'});
  const usage=result.usage??{};
  const body={object:'response',id:'resp_'+randomUUID(),created_at:Math.floor(Date.now()/1000),
    model:request.model,status:'completed',output,usage:{input_tokens:usage.prompt_tokens??0,
      output_tokens:usage.completion_tokens??0,total_tokens:usage.total_tokens??0}};
  if (!request.stream) {
    res.writeHead(200,{'Content-Type':'application/json'});return pipeline(encoded(body),res,{signal});
  }
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
  return pipeline(events(body),res,{signal});
}
function* events(body) {
  let sequence=0;
  function* emit(type,data) {
    yield 'event: '+type+'\ndata: ';
    yield* encoded({type,sequence_number:sequence++,...data});
    yield '\n\n';
  }
  yield* emit('response.created',{response:{...body,status:'in_progress',output:[],usage:null}});
  for(const [output_index,item] of body.output.entries()) {
    const base={output_index,item_id:item.id};
    yield* emit('response.output_item.added',{output_index,item:{...item,status:'in_progress',
      ...(item.type==='message'?{content:[]}:{arguments:''})}});
    if (item.type==='message') {
      const part=item.content[0],pos={...base,content_index:0};
      yield* emit('response.content_part.added',{...pos,part:{...part,text:''}});
      yield* emit('response.output_text.delta',{...pos,delta:part.text});
      yield* emit('response.output_text.done',{...pos,text:part.text});
      yield* emit('response.content_part.done',{...pos,part});
    } else {
      yield* emit('response.function_call_arguments.delta',{...base,delta:item.arguments});
      yield* emit('response.function_call_arguments.done',{...base,arguments:item.arguments});
    }
    yield* emit('response.output_item.done',{output_index,item});
  }
  yield* emit('response.completed',{response:body});
}

// Each client has its own token. A saved Agent binding is pinned to its
// original upstream and its approved models, including after a restart.
export function boundProvider(binding,providers) {
  return providers.find(p=>p.id===binding.provider && p.enabled && !p.requiresOpenaiAuth &&
    p.baseUrl===binding.baseUrl && p.instance===binding.instance && providerProtocols(p).includes(binding.wireApi));
}
// Only the original loopback gateway may receive Codex account and session
// headers. Rebuild both directions so local permissions and hop headers stop here.
const requestMeta=new Set(['authorization','chatgpt-account-id','openai-beta','openai-organization',
  'openai-project','originator','user-agent','x-client-request-id','session-id','session_id','thread-id',
  'x-codex-exclude-stream-fields','x-codex-exclude','x-codex-beta-features','x-codex-window-id',
  'x-codex-turn-metadata','x-codex-turn-state','x-openai-subagent']);
const responseMeta=new Set(['x-request-id','x-models-etag','x-server-model','openai-model',
  'x-reasoning-included','retry-after','openai-processing-ms']);
function metadata(raw,allowed) {
  const hop=(raw.connection??'').toLowerCase().split(',').map(h=>h.trim());
  return Object.fromEntries(Object.entries(raw).filter(([k])=>allowed(k)&&!hop.includes(k)));
}
function multiProvider(route,list,port) {
  const p=boundProvider(route,list);
  if (!p || !inCodex(p) || p.wireApi!==route.wireApi || !p.models.some(m=>m.enabled&&m.id===route.model))return;
  const url=new URL(p.baseUrl);
  if (['127.0.0.1','localhost','[::1]'].includes(url.hostname) && Number(url.port||80)===port)return;
  return p;
}
// Only the Codex-to-Chat adapter needs a materialized object. Finish the
// transformation before awaiting the network; do not pin the conversation
// in the async frame for the lifetime of a generation.
function chatUpload(input,model) {
  const translated=translate(chatObject(input.raw));
  translated.model=model;
  return upload({raw:chatBody(translated)});
}
export function chatBridge(providers,stop,resolveBinding=()=>null,resolveMulti=()=>null,allows=()=>true) {
  let server;
  const budget=requestBudget();
  let cancelled=0,failed=0,lastError=null;
  const port=()=>server?.address()?.port ?? 0;
  const close=async()=>{
    if (!server) return;
    const old=server; server=undefined;
    await new Promise(resolve=>{old.close(resolve);old.closeAllConnections();});
  };
  async function multi(req,res,endpoint,deny,slot) {
    const b=resolveMulti();
    if (!b?.token || b.port!==port() || req.headers['x-codex-relay']!==b.token)return deny();
    const gateway=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1$/.exec(b.gateway);
    if (!gateway || Number(gateway[1])>65535 || Number(gateway[1])===port())return deny();
    if (req.method==='GET' && endpoint==='/models') {
      const list=providers();
      const data=b.official.map(id=>({id,object:'model',owned_by:'openai'}));
      for (const r of b.routes) if (multiProvider(r,list,b.port))
        data.push({id:r.slug,object:'model',owned_by:r.provider});
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify({object:'list',data}));return;
    }
    if (req.method!=='POST' || !['/responses','/responses/compact'].includes(endpoint))return deny();
    const input=await readRequest(req,slot);
    if (resolveMulti()!==b || typeof input?.model!=='string')return deny();
    // Codex can send auto/<id> verbatim. Prefer an exact configured ID.
    const exact=b.routes.find(r=>r.slug===input.model);
    if(input.model.startsWith('auto/')&&b.rules?.some(r=>r.id===input.model&&['remove','hide'].includes(r.action)))return deny();
    const id=exact||b.official.includes(input.model)?input.model:input.model.replace(/^auto\//,'');
    const route=exact??b.routes.find(r=>r.slug===id);
    if (b.official.includes(id)) {
      if (route)return deny();
      return forward(res,input,slot,{baseUrl:b.gateway,endpoint,official:true,
        auth:metadata(req.headers,k=>requestMeta.has(k))});
    }
    const p=route&&multiProvider(route,providers(),b.port);
    if (!p || (p.wireApi==='chat'&&endpoint!=='/responses'))return deny();
    return forward(res,input,slot,{baseUrl:p.baseUrl,endpoint,model:route.model,
      convert:p.wireApi==='chat',auth:headers(p)});
  }
  async function serve(req,res,slot) {
    const deny=()=>{res.writeHead(403);res.end();};
    // Grok's Messages base URL can be interpreted as a root or an API prefix.
    const url=req.url.replace(/^\/agent\/grok(?=\/messages(?:\/count_tokens)?(?:\?|$))/,'/agent/grok/v1');
    const match=/^\/(agent\/)?([a-z0-9._-]+)\/v1(\/(?:models|responses(?:\/compact)?|chat\/completions|messages(?:\/count_tokens)?))(?:\?.*)?$/.exec(url);
    if (!match || req.headers.origin!==undefined || req.headers['sec-fetch-site']!==undefined ||
        req.headers.host!=='127.0.0.1:'+port())return deny();
    const [,external,id,endpoint]=match;
    if (!external && id==='_codex')return multi(req,res,endpoint,deny,slot);
    const binding=external?resolveBinding(id):null;
    const resolve=()=>external ? binding && resolveBinding(id)===binding && boundProvider(binding,providers()) :
      providers().find(x=>x.id===id && inCodex(x) && usesBridge(x) && !x.requiresOpenaiAuth);
    const p=resolve();
    const token=external?binding?.token:p?.bridgeToken;
    const wireApi=external?binding?.wireApi:p?.wireApi;
    const anthropic=wireApi==='anthropic';
    if (!p || !token || !(req.headers.authorization==='Bearer '+token || anthropic && req.headers['x-api-key']===token))return deny();
    const allowed=(m,requested)=>m.enabled && (binding?binding.models.includes(m.id):allows(p,m.id,requested));
    if(req.method==='GET' && endpoint==='/models') {
      const data=p.models.filter(m=>allowed(m)).map(m=>({id:m.id,object:'model',display_name:m.displayName,type:'model',owned_by:p.id}));
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify({object:'list',data,has_more:false}));return;
    }
    const convert=!external && wireApi==='chat';
    const compact=!external && wireApi==='responses' && endpoint==='/responses/compact';
    if (req.method!=='POST' || (endpoint!==(convert?'/responses':apiPath[wireApi]) &&
      !compact && !(anthropic&&endpoint==='/messages/count_tokens')))return deny();
    const input=await readRequest(req,slot);
    if (resolve()!==p || typeof input?.model!=='string')return deny();
    // A literal auto/... model, including a disabled one, takes precedence.
    let model=p.models.find(m=>m.id===input.model);
    if(!model&&!external&&!resolveMulti()&&input.model.startsWith('auto/'))
      model=p.models.find(m=>m.id===input.model.slice(5));
    if(!model||!allowed(model,input.model))return deny();
    const auth=headers(p,wireApi);
    if (anthropic&&req.headers['anthropic-beta'])auth['anthropic-beta']=req.headers['anthropic-beta'];
    return forward(res,input,slot,{baseUrl:p.baseUrl,endpoint,model:model.id,convert,auth});
  }
  async function forward(res,input,slot,{baseUrl,endpoint,model=input.model,convert,auth,official}) {
    if (res.destroyed)return;
    // Translation also buffers a bounded reply. Reserve a full slot before
    // dispatch so even a tiny request cannot fan out unbounded Chat responses.
    if(convert)slot.reserve(maxBody);
    const {stream}=input;
    const {body,length}=convert?chatUpload(input,model):upload(input,model);
    input=null;
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    const signal=AbortSignal.any([stop,controller.signal,AbortSignal.timeout(600000)]);
    const sse=stream&&!convert&&endpoint!=='/responses/compact'&&endpoint!=='/messages/count_tokens';
    const out=await fetch(baseUrl+(convert?'/chat/completions':endpoint),{method:'POST',redirect:'error',
      headers:{...auth,'Content-Type':'application/json','Content-Length':String(length),
        Accept:sse?'text/event-stream':'application/json'},body,duplex:'half',signal});
    const meta=official?metadata(Object.fromEntries(out.headers),k=>responseMeta.has(k)||
      k.startsWith('x-ratelimit-')||(k.startsWith('x-codex-')&&k!=='x-codex-relay')):{};
    if (!out.ok) {
      await out.body?.cancel();
      res.writeHead(out.status,{'Content-Type':'application/json',...meta});
      res.end(JSON.stringify({error:{message:'API HTTP '+out.status}}));return;
    }
    if (convert) {
      const raw=await limitedBytes(out.body,maxBody);
      let result;
      try {result=chatObject(raw);}
      catch {throw new Notice('Chat 返回内容无效。');}
      return send(res,{model,stream},result,signal);
    }
    const type=out.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if(!out.body||!['application/json','text/event-stream'].includes(type)){
      await out.body?.cancel();throw new Notice('上游未返回 JSON 或 SSE。');
    }
    res.writeHead(out.status,{'Content-Type':type,'Cache-Control':'no-store',...meta});
    await pipeline(out.body,res,{signal});
  }
  async function listen(wanted=0) {
    if (port()) return port();
    const s=createServer((req,res)=>{
      const slot=budget.enter();
      res.once('close',()=>{
        if(!res.writableFinished)cancelled++;
        else if(res.statusCode>=400) {
          failed++;
          lastError={time:Date.now(),status:res.statusCode};
        }
      });
      serve(req,res,slot).catch(error=>{
        if(res.destroyed||res.writableEnded)return;
        if(res.headersSent){res.destroy();return;}
        const known=error instanceof RelayError;
        const status=known?error.status:502;
        if(!req.complete)req.resume();
        res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',
          ...(!req.complete&&{Connection:'close'}),...(status===429&&{'Retry-After':'2'})});
        res.end(JSON.stringify({error:{message:known?error.message:'Relay request failed'}}));
      }).finally(slot.release);
    });
    s.maxConnections=24;
    try {
      await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(wanted,'127.0.0.1',resolve);});
    } catch { throw new Notice('本机中转端口已被占用，请释放该端口。'); }
    server=s;
    return port();
  }
  const stats=()=>({...budget.stats(),failed,cancelled,lastError});
  return {port,listen,close,stats};
}
