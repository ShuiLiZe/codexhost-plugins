// Local browser fixture with the real page, backend, a temporary Host and
// synthetic catalogs. RPC accepts only same-origin requests from this page.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {lab,catalogNames} from './providers-fixture.mjs';

const l=await lab(),root=new URL('../codex-api-providers/',import.meta.url);
const mock=createServer(async(req,res)=>{
  let text='';for await(const buf of req)text+=buf;
  res.setHeader('content-type','application/json');
  if(req.url.endsWith('/models')) {
    res.end(JSON.stringify({data:[...catalogNames,'nova-pro','nova-mini','feature/new-model','example/'+('long-model-id-'.repeat(10))].map(id=>({id}))}));
  } else res.end(JSON.stringify({content:[{text:'OK'}],output_text:'OK',choices:[{message:{content:'OK'}}]}));
});
await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));
const mockUrl='http://127.0.0.1:'+mock.address().port;
const multi=process.argv.includes('--multi');
const data=[
  {id:'north',name:'北辰智能',wireApi:'responses',restrictModels:true,models:[
    {id:'nova-pro',displayName:'Nova Pro',prefix:'北辰 · ',contextWindow:256000},
    {id:'nova-mini',displayName:'Nova Mini',prefix:'北辰 · ',contextWindow:128000},
    {id:'nova-vision',displayName:'Nova Vision',prefix:'北辰 · ',enabled:false,contextWindow:128000}
  ]},
  {id:'harbor',name:'港湾模型服务',wireApi:'chat',models:[{id:'deepseek-v4-pro',displayName:'DeepSeek V4 Pro'},{id:'qwen3-coder',displayName:'Qwen3 Coder'}]},
  {id:'cloud',name:'云端 Messages',wireApi:'anthropic',models:[{id:'claude-sonnet-5',displayName:'Sonnet 5'}]},
  {id:'backup',name:'备用线路',wireApi:'responses',enabled:false,models:[{id:'test'}]}
];
if(multi) {
  await l.write(path.join(l.home,'config.toml'),[
    'model = "nova-pro"','model_provider = "north-gateway"','model_catalog_json = "gateway.json"',
    '[model_providers.north-gateway]','name = "Gateway"', 'base_url = "'+mockUrl+'/v1"',
    'wire_api = "responses"','supports_websockets = false',''
  ].join('\n'));
  await l.write(path.join(l.home,'gateway.json'),{models:[
    'nova-pro','north-nova-pro','north-retired','example/'+('long-model-id-'.repeat(10)),...catalogNames.slice(0,3)
  ].map(slug=>({slug,display_name:slug,visibility:'list'}))});
  data[1].models.unshift({id:'nova-pro',displayName:'Nova Pro',prefix:'港湾 · '});
}
for(const row of data)await l.save({...row,baseUrl:'https://api.'+row.id+'.example/v1',apiKey:l.secret,defaultModel:row.models[0].id});
l.catalogs['deepseek-harness']=['deepseek-official/deepseek-flash','deepseek-official/deepseek-pro'];
if(process.argv.includes('--dsh')) {
  const models=[{id:'native-a',name:'Native A',contextWindow:128000},{id:'native-b',name:'Native B',contextWindow:64000}];
  const config={providers:{local:{displayName:'Local',apiKeyEnv:'DEMO_DSH_KEY',api:'openai-completions',
    baseURL:mockUrl+'/v1',models}}};
  await l.write(path.join(l.base,'.dsh','profiles','web','cordis.patch.yml'),[
    '- id: llm-pi-ai','  name: "@deepseek-ai/dsh-llm-pi-ai"','  config: '+JSON.stringify(config),
    '- id: agent-default-model','  name: "@deepseek-ai/dsh-agent-default-model"',
    '  config: {provider: local, model: native-a}',
    '- id: llm-deepseek','  disabled: true','- id: llm-deepseek-account','  disabled: true',''
  ].join('\n'));
  l.catalogs['deepseek-harness']=models.map(m=>({ref:{id:'local/'+m.id},label:'Local / '+m.name}));
}
l.catalogs.pi=['OpenAI / GPT-5.5','Anthropic / Sonnet 5','Google / Gemini Pro'];
l.catalogs.antigravity=['Gemini Pro','Gemini Flash','Sonnet','Opus','GPT OSS'];
l.state['kimi-code']='notInstalled';l.state['qwen-code']='unavailable';l.state.omp='notInstalled';l.state.hermes='notInstalled';
l.state['muse-app']='notInstalled';
l.state['workbuddy-cn']='notInstalled';l.state.workbuddy='notInstalled';l.state.codebuddy='unavailable';
const html='<!doctype html><html lang="zh"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8">'+
  '<link rel="icon" href="data:,"><link rel="stylesheet" href="/page/style.css"><style>'+
  'html,body,#root{margin:0;width:100%;height:100%}body{--cx-page-bg:#fafafa;--cx-page-surface:#fff;--cx-page-text:#202124;--cx-page-text-muted:#62656b;--cx-page-border:#e2e4e7;--cx-page-accent:#2867d9;--cx-page-danger:#c93932;--cx-page-radius:14px}'+
  '@media(prefers-color-scheme:dark){body{color-scheme:dark;--cx-page-bg:#18191b;--cx-page-surface:#222428;--cx-page-text:#f2f3f5;--cx-page-text-muted:#aaafb9;--cx-page-border:#3c4046;--cx-page-accent:#8db9ff;--cx-page-danger:#ff9691}}'+
  '</style><title>Agent · 本机测试</title><div id="root"></div><script type="module">'+
  'import {mount} from "/page/index.mjs";await mount(document.getElementById("root"),{backend:{invoke:async(method,params)=>{'+
  'JSON.stringify(params,(_,v)=>{if(v===undefined)throw Error("Invalid JSON value");return v});'+
  'const resp=await fetch("/invoke",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({method,params})});const data=await resp.json();if(data.error)throw Error(data.error);return data.result;}}});</script></html>';
const server=createServer(async(req,res)=>{
  const {port}=server.address();
  if(req.headers.host!=='127.0.0.1:'+port){res.writeHead(403);return res.end();}
  const send=(type,body)=>{res.writeHead(200,{'content-type':type+';charset=utf-8','cache-control':'no-store'});res.end(body);};
  const json=data=>send('application/json',JSON.stringify(data));
  try {
    if(req.method==='GET'&&req.url==='/')return send('text/html',html);
    if(req.method==='GET'&&/^\/(page|shared)\/[\w-]+\.(css|mjs)$/.test(req.url))return send(req.url.endsWith('css')?'text/css':'text/javascript',await readFile(new URL(req.url.slice(1),root)));
    if(req.method==='POST'&&req.url==='/invoke'&&req.headers.origin==='http://127.0.0.1:'+port) {
      let raw='';for await(const buf of req)raw+=buf;
      const {method,params}=JSON.parse(raw);
      if(method==='saveSettings'&&params.codexHome!==l.home)throw Error('测试时请保留临时目录。');
      if(['testConnection','fetchModels'].includes(method)) {
        const p=(await l.call('listProviders')).providers.find(p=>p.id===params.id);
        if(!p||p.baseUrl!==mockUrl+'/v1')throw Error('测试只允许本机模拟接口。');
      }
      return json({result:await l.call(method,params)});
    }
    res.writeHead(404);res.end();
  } catch(e){json({error:e.message});}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
console.log(JSON.stringify({origin:'http://127.0.0.1:'+server.address().port,mockUrl,pid:process.pid}));
async function close(){
  for(const s of [server,mock]){s.closeAllConnections();s.close();}
  await l.close();
}
process.on('SIGINT',close);
process.on('SIGTERM',close);
process.stdin.on('data',buf=>{if(buf.toString().trim()==='stop')close().finally(()=>process.exit());});
