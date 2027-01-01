import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {analyzeSharedOutputs,buildRequest,decodeDetector,decompress,generateChallenges,parseNumbers,supportsSharedDetector,
  exactReplay,paletteCells,paletteCoordinates} from './vendor/dubias.mjs';
import {check,Notice} from '../shared/providers.mjs';
import {judge} from '../shared/rules.mjs';

const read=name=>readFileSync(new URL('./vendor/'+name,import.meta.url));
const bank=JSON.parse(read('bank.json'));
const file=bank.files['shared_detector.bin'];
export const library=bank.models.map(({id,family,family_name})=>({id,family,label:family_name}));
export const built=bank.built_at;
export const detectorVersion='a83878c';
const sha=buf=>createHash('sha256').update(buf).digest('hex');
let core,palette;
// The upstream frozen projection is for display only. Store 144 RGB pixels in
// row-major order. They are never used by the ranking or the blocking policy.
function colorMap(groups){
  palette??=JSON.parse(read('fingerprint_palette.json'));
  const answers=groups.map(g=>g.numbers.split(' ').map(Number));
  const cells=paletteCells(paletteCoordinates(answers,palette),palette);
  return Buffer.from(cells.map(c=>c.slice(1)).join(''),'hex').toString('base64');
}
export function prepare() {
  if (!core) {
    const packed=Buffer.concat(bank.parts.map(p=>Buffer.from(read(p).toString('ascii'),'base64')));
    check(sha(packed)==='3a8864b30f459d09150ea91e56675de155b5aef7862c2a32e26fba02b7aba053','指纹库损坏，请重新安装插件。');
    const bytes=decompress(packed);
    check(sha(bytes)===file.sha256,'指纹库校验失败。');
    const decoded=decodeDetector(bytes);
    check(supportsSharedDetector(bank,decoded),'参考库与检测器版本不匹配，请重新安装插件。');
    core=decoded;
  }
}
export function score(outputs,expected,threshold=95) {
  const ref=library.find(m=>m.id===expected);
  check(ref||expected==null||expected==='','指定的参考模型不存在。');
  check(Array.isArray(outputs)&&outputs.length===3&&outputs.every(o=>typeof o?.text==='string'&&o.text.length<100000&&
    Number.isInteger(o.expected_count)&&o.expected_count>=80&&o.expected_count<=1000),'需要三组数字回复及各自的请求数量。');
  prepare();
  const a=analyzeSharedOutputs(outputs,bank,core,{allowPartial:true});
  const safeInt=x=>Number.isSafeInteger(x)&&x>=0?x:0;
  const samples=outputs.map((o,i)=>{
    const d=a.diagnostics[i];
    return {count:d.parsed_numbers,wanted:o.expected_count,truncated:!!o.truncated,ms:safeInt(o.ms),
      tokens:safeInt(o.tokens),accepted:d.accepted,outOfRange:d.raw_out_of_range_count};
  });
  const replay=a.replay?{...a.replay,exact:exactReplay(a.replay)}:null;
  // The upstream web scorer omits "decision" on a complete ranked round.
  if(a.decision==null&&a.results?.length)a.decision='scored';
  // Only retain generated challenges and bounded integer sequences. Never persist raw messages.
  const detail={rows:(a.results||[]).map(x=>({id:x.model,family:x.family_name,probability:x.probability})),
    groups:outputs.map(o=>({prompt:typeof o.prompt==='string'?o.prompt.slice(0,2500):'',
      numbers:parseNumbers(o.text).slice(0,1100).join(' ')}))};
  const stats={used:a.used_outputs,modelLike:a.sequence?.model_like??null,calibrated:a.probability_status==='reference_calibrated'};
  const result=judge({...a,replay},ref,threshold,samples);
  return {...result,replay,stats,detail,built,detectorVersion,
    ...(result.scored?{palette:colorMap(detail.groups)}:{})};
}

// Rounds from this task have fresh, independent prompts. A repeated reply to a
// different prompt cannot corroborate a second strike. Ignore pasted/offline data.
export function comparePrevious(result,history) {
  if(!result.scored||!result.detail?.groups?.length)return result;
  const prior=[];
  for(const [i,group] of result.detail.groups.entries()){
    if(!group.prompt||result.samples[i].count<80)continue;
    for(const e of history){
      const j=e.detail?.groups?.findIndex(old=>old.prompt&&old.prompt!==group.prompt&&old.numbers===group.numbers);
      if(j>=0){prior.push({sample:i+1,previousSample:j+1,time:e.time});break;}
    }
  }
  if(!prior.length)return result;
  const unscored=rows=>rows.map(r=>({...r,probability:null}));
  return {...result,scored:false,palette:null,confidence:null,expectedProbability:null,top:unscored(result.top),
    stats:{...result.stats,calibrated:false},status:'replay',replay:{pairs:[],references:[],prior,exact:true},
    reason:'新挑战收到了与历史记录相同的数列。仅展示候选顺序，不计入禁用。',
    detail:{...result.detail,rows:unscored(result.detail.rows)}};
}
export function challenges(){return generateChallenges(3);}
let examples;
export function example(mode) {
  check(['match','ambiguous','different','replay'].includes(mode),'示例不存在。');
  examples??=JSON.parse(read('examples.json'));
  const sampleModel=mode==='different'?'gpt-5.5':mode==='ambiguous'?'gemini-4-argon':'gpt-6.3-astra';
  const expected=mode==='different'?'gpt-6.3-astra':sampleModel;
  const {samples,group}=examples.models[sampleModel];
  const inputs=mode==='replay'?[samples[0],{...samples[1],text:samples[0].text},samples[2]]:samples;
  return {...score(inputs,expected),demo:mode,source:examples.source,sampleModel,group,expected};
}
export async function readLimited(stream,max) {
  let bytes=0;
  const chunks=[];
  for await (const c of stream||[]) {
    bytes+=c.length;check(bytes<=max,'响应过大，已停止处理。');chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function decoded(raw,stream) {
  const one=obj=>obj?.choices?.[0]?.message?.content ?? obj?.output_text ??
    obj?.output?.flatMap(i=>i.content??[]).filter(i=>i.type==='output_text').map(x=>x.text).join('')??'';
  const count=o=>Number.isSafeInteger(o?.usage?.total_tokens)?Math.max(0,o.usage.total_tokens):0;
  if(!stream) {
    const obj=JSON.parse(raw);
    check(!obj?.error && obj?.status!=='failed','上游返回错误，未计入判定。');
    return {text:one(obj),tokens:count(obj),truncated:obj?.choices?.[0]?.finish_reason==='length'||obj?.status==='incomplete'};
  }
  let text='',fallback='',tokens=0,truncated=false,done=false;
  for(const line of raw.split(/\r?\n/)) {
    if(!line.startsWith('data:'))continue;
    const data=line.slice(5).trim();
    if(!data)continue;
    if(data==='[DONE]'){done=true;continue;}
    const o=JSON.parse(data);
    check(!o.error && !['error','response.failed'].includes(o.type),'上游流式请求失败。');
    if(o.type==='response.output_text.delta')text+=o.delta??'';
    if(o.type==='response.output_text.done')fallback=o.text;
    if(o.type==='response.completed'){done=true;fallback=one(o.response)||fallback;}
    if(o.type==='response.incomplete'||o.choices?.[0]?.finish_reason==='length')truncated=true;
    if(o.choices?.[0]?.finish_reason==='stop')done=true;
    text+=o.choices?.[0]?.delta?.content??'';
    tokens=count(o.response??o)||tokens;
  }
  return {text:text||fallback,tokens,truncated:truncated||!done};
}
function http(code) {
  return ({401:'密钥无效或过期（401）。',403:'没有模型访问权限（403）。',404:'模型或请求路径不存在（404）。',
    429:'额度不足或请求受限（429）。',400:'上游不接受请求参数（400），请核对模型和协议。'})[code]||
    (code>=300&&code<400?'拒绝重定向，请填写最终 API 地址。':'上游请求失败（HTTP '+code+'）。');
}
async function sample(source,c,signal) {
  const api=source.wireApi==='responses'?'responses':'chat_completions';
  const req=buildRequest({api,baseUrl:source.baseUrl,model:source.model,apiKey:source.apiKey||'unused',stream:source.stream},c.prompt);
  check(req.url===source.baseUrl+(api==='responses'?'/responses':'/chat/completions'),'接口地址或请求协议不受支持。');
  if(!source.apiKey)delete req.headers.Authorization;
  // Keep individual probes bounded on long-thinking routes.
  req.body[api==='responses'?'max_output_tokens':'max_completion_tokens']=4096;
  const start=Date.now();
  const timeout=AbortSignal.timeout(75000);
  try {
    const res=await fetch(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(req.body),
      signal:AbortSignal.any([signal,timeout]),redirect:'manual'});
    if(!res.ok){await res.body?.cancel();throw new Notice(http(res.status));}
    const raw=await readLimited(res.body,3*1024*1024);
    const result=decoded(raw,(res.headers.get('content-type')??'').includes('text/event-stream')||/^\s*(event:|data:)/.test(raw));
    check(typeof result.text==='string'&&result.text.length>0,'上游未返回可分析的文本。');
    return {...result,prompt:c.prompt,expected_count:c.expected_count,ms:Date.now()-start};
  } catch(e) {
    if(e instanceof Notice)throw e;
    if(timeout.aborted)throw new Notice('单次请求超过 75 秒，已停止本轮。');
    throw new Notice('网络异常或响应格式错误，请检查地址、协议与流式选项。');
  }
}
export async function runRound(source,signal,progress,questions,request) {
  prepare();
  const outputs=[],samples=[];
  let tokens=0;
  for(const c of questions){
    signal.throwIfAborted();
    progress(outputs.length,tokens,{stage:'sampling',wanted:c.expected_count,samples:[...samples]});
    const o=await request(c);
    outputs.push(o);
    if(Number.isSafeInteger(o.tokens)&&o.tokens>0)tokens+=o.tokens;
    samples.push({count:parseNumbers(o.text).length,wanted:c.expected_count,ms:o.ms,truncated:!!o.truncated});
  }
  progress(3,tokens,{stage:'scoring',samples});
  signal.throwIfAborted();
  return score(outputs,source.expected,source.threshold);
}
// A separate native app-server per group avoids sharing a Turn listener.
// Abort sibling requests on failure and always drain the child processes.
export async function parallelRound(source,signal,progress,questions,request) {
  prepare();
  const controller=new AbortController(),combined=AbortSignal.any([signal,controller.signal]);
  const samples=questions.map(q=>({wanted:q.expected_count})),outputs=[];
  const report=()=>{
    const done=samples.filter(s=>Number.isFinite(s.count)).length;
    const tokens=outputs.reduce((n,o)=>n+(Number.isSafeInteger(o.tokens)&&o.tokens>0?o.tokens:0),0);
    progress(done,tokens,{stage:done===questions.length?'scoring':'parallel',samples:samples.slice()});
  };
  combined.throwIfAborted();
  report();
  let failure;
  await Promise.all(questions.map(async(c,i)=>{
    try {
      const o=await request(c,combined);
      combined.throwIfAborted();
      outputs[i]=o;
      samples[i]={count:parseNumbers(o.text).length,wanted:c.expected_count,ms:o.ms,truncated:!!o.truncated};
      report();
    } catch(e){failure??=e;controller.abort();}
  }));
  if(failure)throw failure;
  signal.throwIfAborted();
  return score(outputs,source.expected,source.threshold);
}
export function probe(source,signal,progress,questions=challenges()) {
  return runRound(source,signal,progress,questions,c=>sample(source,c,signal));
}
