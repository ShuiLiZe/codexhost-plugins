import path from 'node:path';
import os from 'node:os';
import {stat} from 'node:fs/promises';
import {check,modelLabel} from '../shared/providers.mjs';
import {additiveFile,structuredFile} from './agent-files.mjs';
import {hash,read} from './files.mjs';

const common=['responses','chat','anthropic'];
const buddy={protocols:['chat','responses'],notice:'写入用户自定义模型。客户端可能仍需登录，接入后请刷新模型目录确认。'};
export const adapters={
  'deepseek-harness':{protocols:common,notice:'只配置 DeepSeek Harness 的 Web 线路。桌面独立配置保持不变。'},
  'claude-code':{protocols:['anthropic'],notice:'Claude Code 使用全局 Anthropic 地址。也会影响同一用户的命令行，接入期间仅列出这条线路的模型。'},
  codebuddy:buddy,workbuddy:buddy,'workbuddy-cn':buddy,
  zcode:{protocols:['anthropic'],notice:'写入 ZCode Desktop 的个人供应商，保留内置供应商。接入后请重新检测 ZCode。'},
  'minimax-code':{protocols:common,notice:'写入 MiniMax Code 的自定义供应商。请使用支持自定义模型的版本，接入后刷新模型目录。'},
  copilot:{protocols:common,notice:'需要支持自定义供应商的 Copilot CLI。模型须支持流式输出和工具调用，已有环境变量可能优先于默认配置文件。'},
  grok:{protocols:common,notice:'写入 Grok Build 的个人模型。已有模型显示和使用限制仍然生效。'},
  'command-code':{protocols:common,notice:'请先登录 Command Code。客户端需支持自定义供应商和请求头，接入后请刷新模型目录。'},
  pi:{protocols:common},omp:{protocols:common},
  opencode:{protocols:common},
  'kimi-code':{protocols:common,notice:'Kimi 的 OpenAI 兼容线路会优先读取运行环境中的 OPENAI_BASE_URL 和 OPENAI_API_KEY。接入前请确认客户端没有设置这两个变量。'},
  'qwen-code':{protocols:common,notice:'Qwen Code 会切换用户级认证类型和默认模型。重复的模型 ID 需先处理。'},
  hermes:{protocols:common}
};

export async function agentPaths(agent,env=process.env) {
  const home=env.USERPROFILE||env.HOME||os.homedir();
  const cliHome=env.HOME||home;
  const at=(folder,...more)=>path.resolve(folder.replace(/^~(?=[\\/]|$)/,()=>home),...more);
  const personalFile=file=>{
    const builtin=env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE;
    check(path.isAbsolute(file)&&/\.json$/i.test(file)&&
      !/^(?:auth|credentials|config|settings|telemetry-state|zcode-builtin)\.json$/i.test(path.basename(file))&&
      (!builtin||path.relative(builtin,file)!==''),'请指定完整的个人供应商 JSON 文件路径，不能使用登录、设置或内置供应商文件。');
    return [path.normalize(file)];
  };
  switch(agent) {
    case 'deepseek-harness': {
      const root=env.DSH_HOME||at(home,'.dsh');
      return [at(root,'profiles','web','cordis.patch.yml'),at(root,'.env')];
    }
    case 'pi':return [at(env.PI_CODING_AGENT_DIR||at(home,'.pi','agent'),'models.json')];
    case 'omp':return [at(env.PI_CODING_AGENT_DIR||at(home,'.omp','agent'),'models.yml')];
    case 'claude-code':return [at(env.CLAUDE_CONFIG_DIR||at(home,'.claude'),'settings.json')];
    case 'codebuddy':return [at(env.CODEBUDDY_CONFIG_DIR||at(cliHome,'.codebuddy'),'models.json')];
    case 'workbuddy':return [at(env.WORKBUDDY_CONFIG_DIR||at(cliHome,'.workbuddy-ai'),'models.json')];
    case 'workbuddy-cn':return [at(env.WORKBUDDYCN_CONFIG_DIR||at(cliHome,'.workbuddy'),'models.json')];
    case 'zcode':return personalFile(env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE||
      at(env.ZCODE_DATA_BASE_DIR?.trim()||cliHome,'.zcode','v2','provider_config.json'));
    case 'minimax-code':return [at(env.MINIMAX_DATA_DIR?.trim()||env.MAVIS_DATA_DIR?.trim()||at(home,'.minimax'),'config.yaml')];
    case 'copilot':return personalFile(env.COPILOT_PROVIDERS_CONFIG||
      at(env.COPILOT_HOME?.trim()||at(cliHome,'.copilot'),'providers.json'));
    case 'grok':return [at(env.GROK_HOME?.trim()||at(cliHome,'.grok'),'config.toml')];
    case 'command-code':return [at(cliHome,'.commandcode','providers.json')];
    case 'kimi-code':return [at(env.KIMI_CODE_HOME||at(cliHome,'.kimi-code'),'config.toml')];
    case 'qwen-code':return [at(env.QWEN_RUNTIME_DIR||env.QWEN_HOME||at(home,'.qwen'),'settings.json')];
    case 'hermes':return [at(env.HERMES_HOME||at(home,'.hermes'),'config.yaml')];
    case 'opencode': {
      const root=env.OPENCODE_CONFIG_DIR||at(env.XDG_CONFIG_HOME||at(home,'.config'),'opencode');
      const file=at(root,'opencode.json');
      const custom=env.OPENCODE_CONFIG;
      if(custom && path.isAbsolute(custom) && /^opencode\.jsonc?$/.test(path.basename(custom)))return [custom];
      check(!custom,'请核对 OpenCode 的自定义配置路径，插件仅支持 opencode.json 或 opencode.jsonc。');
      return [(await stat(file+'c').catch(()=>null))?.isFile()?file+'c':file];
    }
    default:return [];
  }
}

const piApi={responses:'openai-responses',chat:'openai-completions',anthropic:'anthropic-messages'};
const safeName=p=>'ch-'+p.id.replace(/[._]/g,'-').slice(0,36).replace(/-$/,'')+'-'+hash(p.id).slice(0,6);
const title=m=>modelLabel(m).slice(0,240);
const context=m=>m.contextWindow??128000;
// Keep the native schema if a user adds personal providers to a file we created.
const emptyZcode={schemaVersion:1,config:{providerConfigRules:{providerRules:[]},
  modelConfigRules:{providerModelRules:[],manualProviderModelRules:[]}}};
export function adapterRef(agent,p,id) {
  // CodexHost uses the unqualified model ID from the Qwen SDK catalog.
  if(agent==='claude-code'||agent==='qwen-code')return id;
  if(adapters[agent]===buddy)return 'custom-local:'+id;
  if(agent==='hermes')return 'custom:'+safeName(p)+':'+id;
  if(agent==='minimax-code')return 'custom_provider:'+safeName(p)+'/'+id;
  return safeName(p)+'/'+id;
}

function jsonOrYaml(agent,route,p,selected) {
  const provider=safeName(p),api=piApi[p.wireApi],apiKey=route.token;
  const origin='http://127.0.0.1:'+route.port+'/agent/'+agent;
  const baseUrl=origin+(p.wireApi==='anthropic'?'':'/v1');
  const models=selected.map(m=>({id:m.id,name:title(m),contextWindow:context(m)}));
  return (doc,put,append)=>{
    switch(agent) {
      case 'zcode': {
        check(!Object.hasOwn(doc,'revision') && (doc.schemaVersion===undefined||doc.schemaVersion===1),
          '请核对 ZCode 的个人配置，插件仅支持第 1 版个人供应商文件。');
        if(doc.schemaVersion===undefined)put(['schemaVersion'],1);
        append(['config','providerConfigRules','providerRules'],'providerId',provider,[{
          providerId:provider,providerName:p.name,enabled:true,config:{group:'standard-personal',
            access:{type:'api-key',apiKey},api:{type:api,baseUrl},personalModelIds:route.models}
        }]);
        append(['config','modelConfigRules','providerModelRules'],'providerId',provider,
          models.map(m=>({providerId:provider,modelId:m.id,
            config:{optionSpecs:{reasoningLevel:{values:['disabled'],map:'{}'}}}})));
        append(['config','modelConfigRules','manualProviderModelRules'],'providerId',provider,[]);
        break;
      }
      case 'minimax-code': {
        check(!models.some(m=>m.id.includes('#')),'MiniMax Code 用 # 标记模型变体，请选择不含 # 的模型 ID。');
        const catalog=Object.fromEntries(selected.map(m=>[m.id,{name:title(m),enabled:true,
          ...(m.contextWindow?{limit:{context:m.contextWindow}}:{})}]));
        put(['custom_provider',provider],{name:p.name,kind:'custom',enabled:true,api,
          options:{baseURL:baseUrl,apiKey,authMode:'api-key'},models:catalog});
        break;
      }
      case 'copilot':
        append(['providers'],'name',provider,[{name:provider,type:p.wireApi==='anthropic'?'anthropic':'openai',
          baseUrl,apiKey,...(p.wireApi==='responses'?{wireApi:'responses'}:{})}]);
        append(['models'],'provider',provider,selected.map(m=>({id:m.id,provider,name:title(m),
          ...(m.contextWindow?{maxContextWindowTokens:m.contextWindow}:{})})));
        break;
      case 'command-code': {
        // providers.json accepts key references only. Disable automatic auth
        // and send the per-Agent loopback token through its custom headers.
        const headers=p.wireApi==='anthropic'?{'x-api-key':apiKey}:{Authorization:'Bearer '+apiKey};
        put(['provider',provider],{name:p.name,api,baseURL:baseUrl,apiKey:false,headers,
          models:Object.fromEntries(models.map(({id,...fields})=>[id,fields]))});
        break;
      }
      case 'codebuddy':case 'workbuddy':case 'workbuddy-cn': {
        const old=doc.models??[],visible=doc.availableModels;
        check(Array.isArray(old)&&(!visible||Array.isArray(visible)),'请先核对自定义模型列表格式。');
        const ids=new Set(old.map(m=>m?.id?.replace(/^custom-local:/,'')));
        check(selected.every(m=>!ids.has(m.id)&&!m.id.startsWith('custom-local:')),'自定义模型 ID 已存在或含有保留前缀，请先核对。');
        const rows=selected.map(m=>({id:m.id,name:title(m),vendor:p.name,url:baseUrl,apiKey,api,
          supportsToolCall:true,maxInputTokens:context(m)}));
        put(['models'],[...old,...rows],true);
        if(visible?.length)put(['availableModels'],[...visible,...route.models.filter(id=>
          !visible.includes(id)&&!visible.includes('custom-local:'+id))],true);
        break;
      }
      case 'pi':case 'omp':
        put(['providers',provider],{api,baseUrl,apiKey,models});
        break;
      case 'opencode': {
        check((!doc.enabled_providers||doc.enabled_providers.includes(provider))&&
          !doc.disabled_providers?.includes(provider),'OpenCode 的允许或停用列表阻止了这条线路，请先核对。');
        const npm={responses:'@ai-sdk/openai',chat:'@ai-sdk/openai-compatible',anthropic:'@ai-sdk/anthropic'}[p.wireApi];
        const catalog=Object.fromEntries(selected.map(m=>[m.id,{name:title(m),...(m.contextWindow?{limit:{context:m.contextWindow,output:Math.min(m.contextWindow,8192)}}:{})}]));
        put(['provider',provider],{npm,name:p.name,options:{baseURL:origin+'/v1',apiKey},models:catalog});
        break;
      }
      case 'claude-code':
        check(!selected.some(m=>m.id==='default'),'Claude Code 保留了 default 这个名称，请选择其他模型 ID。');
        put(['env','ANTHROPIC_BASE_URL'],origin,true);
        put(['env','ANTHROPIC_AUTH_TOKEN'],apiKey,true);
        // Keep ambient keys out of the local route, including during SDK initialization.
        put(['env','ANTHROPIC_API_KEY'],'',true);
        put(['env','ANTHROPIC_MODEL'],route.model,true);
        put(['model'],route.model,true);
        put(['modelPicker','replaceBuiltInOptions'],true,true);
        put(['modelPicker','options'],selected.map(m=>({model:m.id,label:title(m)})),true);
        break;
      case 'qwen-code': {
        const type=p.wireApi==='anthropic'?'anthropic':'openai';
        const envKey='CODEXHOST_QWEN_RELAY_KEY';
        const old=doc.modelProviders?.[type]??[];
        const all=Object.values(doc.modelProviders??{}).flat();
        check(Array.isArray(old)&&!all.some(m=>selected.some(s=>s.id===m?.id)),'Qwen 已配置同名模型，请先核对。');
        const rows=selected.map(m=>({id:m.id,name:title(m),baseUrl,envKey,
          ...(type==='openai'?{wireApi:p.wireApi==='responses'?'responses':'chat-completions'}:{})}));
        put(['modelProviders',type],[...old,...rows],true);
        put(['env',envKey],apiKey);
        put(['security','auth','selectedType'],type,true);
        put(['model','name'],route.model,true);
        break;
      }
      case 'hermes': {
        const api_mode={chat:'chat_completions',responses:'codex_responses',anthropic:'anthropic_messages'}[p.wireApi];
        put(['providers',provider],{name:p.name,base_url:baseUrl,api_key:apiKey,api_mode,
          models:Object.fromEntries(selected.map(m=>[m.id,{context_length:context(m)}]))});
        break;
      }
    }
  };
}

export async function adapterEdits(agent,files,prior,route,p,selected,env=process.env) {
  check(Object.hasOwn(adapters,agent)&&files.length,'该 Agent 没有可写入的中转配置。');
  if(prior)check(JSON.stringify(files)===JSON.stringify(prior.files),'Agent 配置目录已更改，请先在原目录解除接入。');
  const [file,envFile]=files;
  const old=prior?.ownership??[];
  let edits;
  if(agent==='deepseek-harness') {
    const apiKeyEnv='CODEXHOST_DSH_RELAY_KEY';
    const provider=route&&safeName(p);
    const config=route&&{provider,displayName:p.name,apiKeyEnv,api:piApi[p.wireApi],
      baseURL:'http://127.0.0.1:'+route.port+'/agent/'+agent+(p.wireApi==='anthropic'?'':'/v1'),
      models:selected.map(m=>({id:m.id,name:title(m),contextWindow:context(m)}))};
    const row=route&&{id:'llm-pi-ai-codexhost-relay',name:'@deepseek-ai/dsh-llm-pi-ai/provider',config};
    const raw=(await read(envFile))??'';
    const other=raw.split(/\r?\n/).filter(line=>/^\s*(export\s+)?CODEXHOST_DSH_RELAY_KEY\s*=/.test(line));
    check(other.length===(prior?1:0),'DeepSeek 的本机令牌变量冲突，请核对 .env。');
    edits=[await additiveFile(file,old[0],row&&'- insert: '+JSON.stringify([row]),'dsh'),
      await additiveFile(envFile,old[1],route&&apiKeyEnv+'='+route.token,'env')];
  } else if(agent==='grok') {
    let text;
    if(route) {
      const q=JSON.stringify,api={chat:'chat_completions',responses:'responses',anthropic:'messages'}[p.wireApi];
      const url='http://127.0.0.1:'+route.port+'/agent/grok'+(p.wireApi==='anthropic'?'':'/v1');
      text=selected.map(m=>['[model.'+q(adapterRef(agent,p,m.id))+']','model = '+q(m.id),'name = '+q(title(m)),
        'base_url = '+q(url),'api_key = '+q(route.token),'api_backend = '+q(api),
        ...(m.contextWindow?['context_window = '+m.contextWindow]:[])].join('\n')).join('\n\n');
    }
    edits=[await additiveFile(file,old[0],text,'toml')];
  } else if(agent==='kimi-code') {
    let text;
    if(route) {
      check(p.wireApi==='anthropic'||!(env.OPENAI_BASE_URL||env.OPENAI_API_KEY),
        'Kimi 的运行环境设置了 OpenAI 地址或密钥，会覆盖这条中转。请先核对环境变量。');
      const q=JSON.stringify,provider=safeName(p);
      const type={chat:'openai_legacy',responses:'openai_responses',anthropic:'anthropic'}[p.wireApi];
      const url='http://127.0.0.1:'+route.port+'/agent/'+agent+(p.wireApi==='anthropic'?'':'/v1');
      text=['[providers.'+provider+']','type = '+q(type),'base_url = '+q(url),'api_key = '+q(route.token),
        ...selected.flatMap(m=>['','[models.'+q(adapterRef(agent,p,m.id))+']','provider = '+q(provider),
          'model = '+q(m.id),'display_name = '+q(title(m)),'max_context_size = '+context(m)])].join('\n');
    }
    edits=[await additiveFile(file,old[0],text,'toml')];
  } else {
    const build=route&&jsonOrYaml(agent,route,p,selected);
    const yaml=agent==='omp'||agent==='hermes'||agent==='minimax-code';
    edits=[await structuredFile(file,old[0],build,{yaml,initial:agent==='zcode'?emptyZcode:undefined,
      strictJson:agent==='copilot',nullableLists:agent==='copilot'})];
  }
  if(route)route.ownership=edits.map(e=>e.state);
  return edits.map(e=>e.edit);
}
