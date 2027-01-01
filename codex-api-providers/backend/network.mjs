import {Notice, check, model, modelId,apiPath} from '../shared/providers.mjs';

export function headers(p,wireApi=p.wireApi) {
  return {Accept:'application/json', 'Content-Type':'application/json',
    ...(wireApi==='anthropic'?{'anthropic-version':'2023-06-01',...(p.apiKey?{'x-api-key':p.apiKey}:{})}:
      p.apiKey ? {Authorization:'Bearer ' + p.apiKey} : {})};
}
export async function limitedBytes(stream, max) {
  const chunks = [];
  let size = 0;
  if (stream) for await (const chunk of stream) {
    size += chunk.length;
    check(size <= max, '响应超过大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}
export async function limited(stream,max) {
  return (await limitedBytes(stream,max)).toString('utf8');
}
function http(status, raw, request) {
  if (status === 401) return '认证失败（401），请检查 API Key 是否正确或过期。';
  if (status === 403) return '无访问权限（403），请检查密钥授权和 IP 白名单。';
  if (request && [400,404,422].includes(status) && /model[_ -]?not[_ -]?found|unknown model|does not exist|模型不存在/i.test(raw))
    return '模型不存在或无权调用，请核对模型 ID 和权限。';
  if (status === 404) return '接口不存在（404），请检查 Base URL 的 /v1 路径及请求协议。';
  if (status === 408 || status === 504) return '供应商响应超时，请稍后重试。';
  if (status === 429) return '请求受限（429），请检查额度或稍后再试。';
  if (status >= 300 && status < 400) return '接口返回重定向，已停止发送。请使用最终地址。';
  return '请求失败（HTTP ' + status + '），请检查供应商状态、模型与协议。';
}
async function request(p, suffix, signal, payload) {
  const timeout = AbortSignal.timeout(4100);
  try {
    const res = await fetch(p.baseUrl + suffix, {
      method: payload ? 'POST' : 'GET', headers: headers(p), redirect:'manual',
      body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.any([signal, timeout])
    });
    const raw = await limited(res.body, 2*1024*1024);
    if (!res.ok) throw Object.assign(new Notice(http(res.status, raw, !!payload)), {status:res.status});
    let data;
    try { data = JSON.parse(raw); } catch { throw new Notice('接口未返回 JSON，请检查地址是否指向 API。'); }
    check(!data?.error && data?.status !== 'failed', '供应商在成功状态中返回了错误，请检查模型权限。');
    return data;
  } catch (e) {
    if (e instanceof Notice) throw e;
    if (signal.aborted) throw new Notice('扩展已停止，请求已取消。');
    if (timeout.aborted) throw new Notice('请求超时（约 4 秒），请检查网络或稍后重试。');
    throw new Notice('网络连接失败，请检查域名、端口和 TLS 证书。');
  }
}
export async function discover(p, signal) {
  const body = await request(p, '/models', signal);
  const rows = Array.isArray(body) ? body : body?.data??body?.models;
  check(Array.isArray(rows), '模型接口缺少 data 数组。');
  const found = new Map();
  for (const row of rows) {
    const id = typeof row === 'string' ? row : row?.id;
    if (!id || found.has(id)) continue;
    check(typeof id === 'string' && !(p.apiKey && id.includes(p.apiKey)), '模型列表含有异常字段，已停止显示。');
    const n = row?.context_window ?? row?.context_length;
    found.set(id, model({id,contextWindow: Number.isSafeInteger(n) && n>0 ? n : null},found.size));
    check(found.size <= 1000, '供应商返回超过 1000 个模型，请先按权限筛选。');
  }
  check(!rows.length || found.size, '接口未返回有效的模型 ID。');
  return [...found.values()];
}
export async function testConnection(p, {sendRequest, model: chosen,skipDiscovery}, signal) {
  let stage = 'models';
  try {
    const direct=sendRequest===true&&skipDiscovery===true;
    const models = direct?[]:await discover(p,signal);
    if (!sendRequest) return {ok:true,status:200,stage,summary:'模型接口可访问，共 ' + models.length + ' 个模型。'};
    stage = 'model';
    const id = modelId(chosen || p.defaultModel);
    check(p.models.some(m=>m.id===id && m.enabled) && (direct || models.some(m => m.id === id)), '模型不存在、已停用或未在 /models 中列出。');
    stage = 'request';
    const chat = p.wireApi === 'chat',anthropic=p.wireApi==='anthropic';
    const body = await request(p, apiPath[p.wireApi], signal, chat||anthropic
      ? {model:id,messages:[{role:'user',content:'Reply OK'}],max_tokens:8}
      : {model:id,input:'Reply OK',max_output_tokens:16,store:false});
    check(anthropic ? Array.isArray(body?.content) : chat ? !!body?.choices?.[0]?.message : Array.isArray(body?.output) || typeof body?.output_text === 'string',
      '接口响应与所选协议不符，无法确认模型可用。');
    return {ok:true,status:200,stage,summary:direct?'最小推理请求成功，已跳过模型列表。':'模型列表与最小推理请求均成功。'};
  } catch (e) {
    return {ok:false,stage,status:e.status ?? null,summary:e instanceof Notice ? e.message : '测试失败，请检查连接。'};
  }
}
