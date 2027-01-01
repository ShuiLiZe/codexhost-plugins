// Private host layout for development and integration tests. Never reads the
// user's config, real API keys, Host sessions or account files.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {activate} from '../codex-api-providers/backend/index.mjs';
export const names={codex:'Codex',pi:'Pi',omp:'OMP','deepseek-harness':'DeepSeek Harness',
  'claude-code':'Claude Code',opencode:'OpenCode','kimi-code':'Kimi Code','qwen-code':'Qwen Code',
  hermes:'Hermes',codebuddy:'CodeBuddy',workbuddy:'WorkBuddy','workbuddy-cn':'WorkBuddy CN',
  zcode:'ZCode','minimax-code':'MiniMax Code',copilot:'GitHub Copilot CLI',grok:'Grok Build','command-code':'Command Code',
  antigravity:'Antigravity','muse-app':'Muse App'};
export const catalogNames=['gpt-6.3-astra','gpt-5.5','gpt-5.4-mini','Qwen3-Coder','DeepSeek-V4','claude-sonnet-5','nyoya-gpt-6.3-astra'];

export async function upstream(t) {
  const requests=[];
  const s=createServer(async(req,res)=>{
    let text='';for await(const buf of req)text+=buf;
    const body=text&&JSON.parse(text);
    requests.push({path:req.url,body,headers:req.headers});
    res.setHeader('content-type',body.stream?'text/event-stream':'application/json');
    if(req.url.endsWith('/models'))return res.end(JSON.stringify({data:[{id:'alpha'}]}));
    if(body.stream)return res.end('data: hello\n\ndata: [DONE]\n\n');
    res.end(JSON.stringify({output:[],content:[],choices:[{message:{content:'ok'}}]}));
  });
  await new Promise(ok=>s.listen(0,'127.0.0.1',ok));
  t.after(()=>{s.closeAllConnections();s.close();});
  return {requests,url:'http://127.0.0.1:'+s.address().port};
}

export async function lab(t) {
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'cap-lab-'));
  const host=path.join(base,'host'),dir=path.join(host,'host-extension-data','codex-api-providers');
  const home=path.join(base,'codex-home'),prefs=path.join(host,'harness-preferences-v1.json');
  const secret=randomUUID(),env={HOME:base,USERPROFILE:base};
  const write=async(file,body)=>{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,typeof body==='string'?body:JSON.stringify(body));};
  const read=file=>fs.readFile(file,'utf8'),obj=async file=>JSON.parse(await read(file));
  await write(path.join(home,'config.toml'),'model = "gpt-5.5"\n');
  await write(path.join(home,'models.json'),{models:catalogNames.slice(0,3).map(id=>({slug:id,display_name:id,visibility:'list'}))});
  await write(prefs,{version:1,revision:1,scopes:{retained:{a:2},external:{favorites:{pi:['one']},
    newThread:{lastHarness:'codex',byHarness:{codex:{model:{id:'gpt-5.5'}},pi:{model:{id:'one'},permissionModeId:'ask',thinkingOptionId:'max'}}},
    delegation:{byHarness:{antigravity:{model:{id:'one'}}}}}}});
  await write(path.join(host,'harness-enablement.json'),{version:1,disabledIds:['hidden']});
  const state=Object.fromEntries([...Object.keys(names),'hidden'].map(id=>[id,'ready']));
  const catalogs={},errors={},log=[];
  async function cli(args) {
    log.push(args);
    if(args[0]==='list')return {harnesses:Object.keys(state)};
    const id=args[1];
    const ids=await catalogs[id]??(id==='codex'?catalogNames.slice(0,3):['one','two']);
    return {harnessId:id,inspection:{status:state[id],error:errors[id],capabilities:{configuration:{selectModel:id!=='muse-app'}},
      catalog:{models:[...ids.map((name,i)=>typeof name==='object'?name:({ref:{id:name},label:name,
        ...(i===0?{fastModel:{id:name,serviceTier:'priority'}}:{}),supportedThinkingOptionIds:['high']})),
        {ref:{id:'secret-model'},hidden:true}],defaultModel:ids[0]?.ref??{id:ids[0]}}}};
  }
  const handlers=new Map();
  let settings={codexHome:home},stop;
  const ctx={dataDir:dir,readSettings:async()=>settings,writeSettings:async s=>{settings=s;},
    harnesses:{describe:async id=>({name:names[id]})},handle:(method,fn)=>handlers.set(method,fn)};
  const restart=async()=>{await stop?.();stop=await activate(ctx,{cli,env});};
  await restart();
  const close=async()=>{await stop();await fs.rm(base,{recursive:true,force:true});};
  t?.after(close);
  const call=(method,params={})=>handlers.get(method)(params);
  const update=async(method,params)=>call(method,{revision:(await call('listProviders')).revision,...params});
  const provider={name:'本机测试线路',id:'lab',baseUrl:'https://example.test/v1',apiKey:secret,models:[{id:'alpha'},{id:'vendor/beta'},{id:'off',enabled:false}],defaultModel:'alpha'};
  const save=(p=provider,edit=false)=>update('saveProvider',{provider:p,edit});
  const agent=id=>call('getAgent',{id});
  const plan=async(id,options={})=>update('getAgentPreview',{id,preferenceRevision:(await agent(id)).preferenceRevision,
    mode:'bind',provider:'lab',models:['alpha','vendor/beta'],model:'alpha',use:'both',...options});
  const apply=async result=>call('applyAgent',{token:(await result).token});
  const route=id=>obj(path.join(dir,'route-'+id+'.json'));
  const configPlan=async(options={})=>update('getConfigPreview',{catalogRevision:(await call('getCatalog')).revision,
    preferenceRevision:(await call('getConfig')).preferenceRevision,...options});
  const applyConfig=async result=>call('applyConfig',{token:(await result).token});
  return {base,host,dir,home,prefs,env,read,write,obj,state,errors,log,secret,catalogs,call,update,provider,save,agent,plan,apply,route,configPlan,applyConfig,restart,close,
    settings:()=>structuredClone(settings)};
}
