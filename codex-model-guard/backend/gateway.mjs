import {createServer} from 'node:http';
import {once} from 'node:events';
import {timingSafeEqual} from 'node:crypto';
import {readLimited} from './engine.mjs';
import {Notice} from '../shared/providers.mjs';

const same=(a,b)=>{
  const x=Buffer.from(a??''),y=Buffer.from(b);
  return x.length===y.length&&timingSafeEqual(x,y);
};
function reply(res,status,message) {
  if (res.headersSent){res.destroy();return;}
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  res.end(JSON.stringify(typeof message==='string'?{error:{message,code:'model_guard_'+status}}:message));
}
export const route=(port,id)=>'http://127.0.0.1:'+port+'/guard/'+id+'/v1';
export const profileId=id=>'fp-'+id;
export function profile(t,port) {
  return {version:1,providers:[{id:profileId(t.id),name:('指纹防护 · '+t.name).slice(0,80),
    baseUrl:route(port,t.id),apiKey:t.access,wireApi:t.wireApi,enabled:true,requiresOpenaiAuth:false,
    defaultModel:t.model,models:[{id:t.model,enabled:true,displayName:t.model,prefix:'受保护 · ',sort:1}]}]};
}
// Only a credential for this exact model is accepted. No passthrough of cookies or Codex auth.
export function gateway(find,resolve) {
  let server;
  const port=()=>server?.address()?.port??0;
  async function handle(req,res) {
    if(req.headers.host!=='127.0.0.1:'+port()||req.headers.origin)return reply(res,403,'仅允许本机 API 客户端。');
    const m=/^\/guard\/([a-f0-9]{16})\/v1\/(models|responses|chat\/completions)$/.exec(req.url);
    const item=m&&find(m[1]);
    if (!item||item.native||!same(req.headers.authorization,'Bearer '+item.access))return reply(res,401,'本地访问令牌无效。');
    const controller=new AbortController();
    res.once('close',()=>controller.abort());
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(600000)]);
    if(req.method==='GET'&&m[2]==='models')
      return reply(res,200,{object:'list',data:item.blocked?[]:[{object:'model',id:item.model}]});
    if(item.blocked)return reply(res,403,'该模型已被指纹守卫禁用，请先复核并手动恢复。');
    const path=item.wireApi==='chat'?'chat/completions':'responses';
    if(req.method!=='POST'||m[2]!==path)return reply(res,404,'仅支持此通道配置的推理协议。');
    let data;
    try {data=JSON.parse(await readLimited(req,20*1024*1024));}
    catch {return reply(res,400,'需要不超过 20 MiB 的 JSON 请求。');}
    if(data?.model!==item.model)return reply(res,403,'模型不在该通道允许的范围内。');
    const source=await resolve(item);
    const live=find(item.id);
    if (!live || live.blocked || live.access!==item.access)return reply(res,403,'防护状态已改变。');
    const upstream=await fetch(source.baseUrl+'/'+path,{method:'POST',signal,redirect:'manual',
      headers:{'Content-Type':'application/json',Accept:data.stream?'text/event-stream':'application/json',
        ...(source.apiKey?{Authorization:'Bearer '+source.apiKey}:{})},body:JSON.stringify(data)});
    if(!upstream.ok){
      await upstream.body?.cancel();
      return reply(res,upstream.status<400?502:upstream.status,'上游请求失败，状态码 '+upstream.status+'。');
    }
    res.writeHead(200,{'Content-Type':upstream.headers.get('content-type')?.includes('text/event-stream')?
      'text/event-stream':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    // Redact an accidentally echoed upstream Key even across HTTP chunk boundaries.
    const key=source.apiKey;
    const decoder=new TextDecoder();
    let rest='';
    for await(const chunk of upstream.body) {
      let text=rest+decoder.decode(chunk,{stream:true});
      if(key)text=text.replaceAll(key,'[redacted]');
      let n=0;
      if(key&&text.includes(key[0]))for(let i=Math.min(key.length-1,text.length);i>0;i--)if(text.endsWith(key.slice(0,i))){n=i;break;}
      rest=n?text.slice(-n):'';
      if(!res.write(n?text.slice(0,-n):text))await once(res,'drain',{signal});
    }
    res.end(rest+decoder.decode());
  }
  async function start(preferred) {
    if (port())return port();
    const s=createServer({requestTimeout:60000,headersTimeout:15000},(req,res)=>{
      handle(req,res).catch(()=>reply(res,502,'上游暂时不可用，请核对关联供应商及接口设置。'));
    });
    s.maxConnections=24;
    try {s.listen(preferred||0,'127.0.0.1');await once(s,'listening');server=s;return port();}
    catch {throw new Notice('本机防护端口被占用。请释放端口后重试。');}
  }
  async function close() {
    if(!server)return;
    const s=server;server=null;
    await new Promise(resolve=>{s.close(resolve);s.closeAllConnections();});
  }
  return {port,start,close};
}
