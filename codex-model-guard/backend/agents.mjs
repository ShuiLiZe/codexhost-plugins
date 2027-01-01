import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stat,mkdtemp,rmdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {native} from './native.mjs';
import {workSessions} from './work-sessions.mjs';
import {hash} from './files.mjs';
import {check,Notice} from '../shared/providers.mjs';
import {directory} from './agent-directory.mjs';
import {challenges,runRound} from './engine.mjs';

const execute=promisify(execFile);
const missing='无法读取本机 Agent 列表。请确认 CodexHost CLI 和本地外部客户端监听已启用。';
async function binary(data) {
  const exe=process.platform==='win32'?'codexhost.exe':'codexhost';
  const pkg='cli-'+process.platform+'-'+process.arch;
  const dirs=[path.resolve(data,'../npm-global'),...(process.env.PATH||'').split(path.delimiter)];
  const candidates=[process.env.CODEXHOST_CLI_PATH];
  for(const dir of dirs.filter(d=>path.isAbsolute(d))) {
    candidates.push(path.join(dir,exe),path.join(dir,'node_modules','@codexhost',pkg,'bin',exe));
  }
  for(const f of candidates)if(f&&path.isAbsolute(f)&&(await stat(f).catch(()=>null))?.isFile())return f;
  throw new Notice(missing);
}
function hostCli(dir) {
  const data=path.resolve(dir,'../..');
  const env={...process.env,CODEXHOST_DATA_DIR:data,CODEXHOST_CLI_NODE_PATH:process.execPath};
  for(const key of ['CODEXHOST_RUNTIME_ENDPOINT','CODEXHOST_RUNTIME_TOKEN','CODEXHOST_CLIENT_TOKEN','CODEXHOST_CLIENT_TOKEN_FILE',
    'CODEXHOST_THREAD_ID','CODEX_THREAD_ID','CODEX_SESSION_ID'])delete env[key];
  let cli;
  return async (args,signal,timeout=20000,format='json')=>{
    cli??=await binary(data);
    try {
      const {stdout}=await execute(cli,[...args,'--format',format],{env,windowsHide:true,timeout,signal,maxBuffer:5*1024*1024});
      return JSON.parse(stdout);
    } catch {
      throw new Notice(args[0]==='harness'?(args[1]==='list'?missing:'读取 Agent 模型失败，请检查该 Agent 是否已安装、登录或响应超时。'):
        'Agent 未能完成请求，请检查本机 CodexHost、所选模型和账号状态。');
    }
  };
}

// Other Harnesses are only invoked on an explicit user choice. Each sample
// belongs to a new local Thread. Never inspect, send to or stop an existing one.
async function sample(cli,t,c,signal) {
  const cwd=await mkdtemp(path.join(os.tmpdir(),'codex-model-guard-'));
  const started=Date.now();
  let thread,done=false;
  try {
    signal.throwIfAborted();
    const task='Answer only with the requested numbers. Do not use tools, files, commands or other agents.\n'+c.prompt;
    const job=await cli(['delegate','start','--harness',t.agent,'--model',t.model,'--cwd',cwd,'--watch','false',
      '--task-name','模型指纹检测 · '+t.model.slice(0,65),'--request-id',randomUUID(),'--task',task],undefined,30000,'compact');
    check(job.harnessId===t.agent&&typeof job.thread==='string'&&/^codex:\/\/threads\/[^\s?#]+$/.test(job.thread),
      '宿主没有返回预期的本机会话，已停止检测。');
    thread=job.thread;
    check(!job.model||job.model===t.model,'Agent 未采用所选型号，已停止检测。');
    while(Date.now()-started<120000) {
      signal.throwIfAborted();
      const step=await cli(['thread','wait',thread,'--timeout-ms','4000'],signal,12000,'compact');
      check(step.harnessId===t.agent&&step.thread===thread,'宿主会话不匹配，已停止检测。');
      check(!step.pendingQuestions?.length,'Agent 正在请求额外操作，已停止本次采样。');
      if(['creating','running'].includes(step.status)){await delay(120,undefined,{signal});continue;}
      done=true;
      const text=step.result?.text;
      check(step.status==='completed'&&typeof text==='string'&&text.length>0&&text.length<100000,
        'Agent 没有完成采样，请检查模型权限和额度。');
      return {text,prompt:c.prompt,expected_count:c.expected_count,ms:Date.now()-started,tokens:0};
    }
    throw new Notice('单组 Agent 采样超过 120 秒，已停止本轮。');
  } finally {
    if(thread&&!done)await cli(['thread','cancel',thread],undefined,6000,'compact').catch(()=>{});
    // Remove only our empty scratch folder, never any content created there.
    await rmdir(cwd).catch(()=>{});
  }
}

export function agents(ctx,{cli=hostCli(ctx.dataDir),codex=native(ctx.dataDir)}={}) {
  const controller=new AbortController(),stop=controller.signal;
  const name=async id=>{
    if(id==='codex')return 'Codex';
    let title;
    try{title=(await ctx.harnesses?.describe(id))?.name;}catch{}
    return typeof title==='string'&&title.trim()?title.slice(0,80):id;
  };
  const {groups,selected,checkEnabled}=directory({dir:ctx.dataDir,cli,codex,name,stop});
  async function list(agent='codex',signal=stop) {
    const guard=signal===stop?stop:AbortSignal.any([signal,stop]);
    if(agent==='codex'){
      await checkEnabled(agent);
      const rows=await codex.list(guard);
      await checkEnabled(agent);
      return {...rows,agent,agentName:'Codex'};
    }
    const models=await selected(agent,guard);
    return {agent,agentName:await name(agent),provider:agent,binding:hash('codexhost-agent:'+agent),models};
  }
  async function probe(t,signal,progress,batch=challenges()) {
    if(!t.agent||t.agent==='codex')return codex.probe(t,signal,progress,batch);
    const guard=AbortSignal.any([stop,signal]);
    const current=await list(t.agent,guard);
    check(t.binding===current.binding&&current.models.some(x=>x.id===t.model),'此 Agent 的模型已变化，未发送请求。');
    return runRound(t,guard,progress,batch,c=>sample(cli,t,c,guard));
  }
  return {groups,list,probe,sessions:workSessions(ctx,cli,stop),home:codex.home,hooks:codex.hooks,approveHook:codex.approveHook,
    close(){controller.abort();codex.close();}};
}
