export class Notice extends Error {}
export function check(condition, message) {
  if (!condition) throw new Notice(message);
}
export function record(obj) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj), '需要 JSON 对象。');
  return obj;
}
function string(value, label, max, optional = false, trim = true) {
  check(typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value),
    label + ' 必须是单行文本，最多 ' + max + ' 个字符。');
  if (!optional) check(value.trim(), label + ' 不能为空。');
  return trim ? value.trim() : value;
}
function flag(value, fallback) {
  if (value === undefined) return fallback;
  check(typeof value === 'boolean', '启用和认证选项应为布尔值。');
  return value;
}
function number(value, min, max, label) {
  check(Number.isSafeInteger(value) && value >= min && value <= max,
    label + ' 应为 ' + min + ' 至 ' + max + ' 的整数。');
  return value;
}
export function normalizeBaseUrl(value,autoV1=true) {
  const input = string(value, 'Base URL', 1024);
  let url;
  try { url = new URL(input); } catch { throw new Notice('Base URL 格式错误。'); }
  check(!url.username && !url.password && !/[?#\\\s]/.test(input), 'Base URL 不能含账号、密码、查询参数、空格或锚点。');
  check(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)),
    '远程地址请使用 HTTPS。本机回环地址可使用 HTTP。');
  const base = url.href.replace(/\/+$/, '');
  check(!/\/(models|responses|chat\/completions|messages)$/i.test(base), '请输入接口根地址，请勿包含具体接口名。');
  return !autoV1 || /\/v1$/i.test(base) ? base : base + '/v1';
}
export function providerId(value) {
  check(typeof value === 'string' && /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(value) && value.length <= 60 &&
    !['openai','ollama','lmstudio','azure','gcp','amazon-bedrock','bedrock','constructor','prototype','chatgpt','keep','oss','amazon_bedrock'].includes(value),
    'ID 请用小写字母开头，限 60 字符，可用数字、点、连字符和下划线。不可使用内置名称。');
  return value;
}
export function modelId(value) {
  const id = string(value, '模型 ID', 180);
  check(!/\s/.test(id), '模型 ID 不能含空格。');
  return id;
}
export function model(input, i = 0) {
  record(input);
  const id = modelId(input.id);
  const size = input.contextWindow ?? input.context_window ?? null;
  return {
    id, enabled: flag(input.enabled, true),
    prefix: string(input.prefix ?? '', '显示名前缀', 52, true, false),
    displayName: string(input.displayName ?? input.display_name ?? id, '显示名', 200, true) || id,
    contextWindow: size === null ? null : number(size, 1, 2147483647, '上下文窗口'),
    sort: number(input.sort ?? i + 1, 0, 2147483647, '排序')
  };
}
export function providerProtocols(p) {
  return [p.wireApi,...(p.extraProtocols??[])];
}
export function validate(input, previous, importing = false) {
  record(input);
  for (const key of ['enabled','requiresOpenaiAuth','requires_openai_auth','clearKey','autoV1','codexEnabled','restrictModels']) {
    if (Object.hasOwn(input,key)) flag(input[key],false);
  }
  const id = providerId(input.id);
  const name = string(input.name, '供应商名称', 80);
  const autoV1=flag(input.autoV1,true);
  const baseUrl = normalizeBaseUrl(input.baseUrl ?? input.base_url,autoV1);
  const wireApi = input.wireApi ?? input.wire_api ?? 'responses';
  const supportedProtocol=value=>typeof value==='string'&&Object.hasOwn(protocols,value);
  check(supportedProtocol(wireApi), '请选择 Responses、Chat Completions 或 Anthropic Messages。');
  const {extraProtocols=[]}=input;
  check(Array.isArray(extraProtocols)&&extraProtocols.length<=2&&extraProtocols.every(supportedProtocol)&&
    new Set([wireApi,...extraProtocols]).size===extraProtocols.length+1,'其他协议必须有效，且不能重复或包含主协议。');
  const enabled = flag(input.enabled, true);
  const requiresOpenaiAuth = flag(input.requiresOpenaiAuth ?? input.requires_openai_auth, false);
  const codexEnabled=wireApi!=='anthropic' && flag(input.codexEnabled,true);
  const restrictModels=wireApi==='chat' || (wireApi==='responses' && flag(input.restrictModels,false));
  check(!requiresOpenaiAuth || (wireApi==='responses' && !restrictModels),'登录认证仅适用于直连 Responses。请关闭「限制可用模型」或登录选项。');
  check(!requiresOpenaiAuth || !extraProtocols.length,'登录认证仅适用于单协议供应商。请取消其他协议或关闭登录认证。');
  if (importing) {
    const supported = new Set(['name','id','apiKey','wireApi','wire_api','extraProtocols','baseUrl','base_url','requiresOpenaiAuth','requires_openai_auth','enabled','models','defaultModel','default_model','codexEnabled','autoV1','restrictModels']);
    check(Object.keys(input).every(k=>supported.has(k)), '导入的供应商包含不支持的字段。');
    for (const [a,b] of [['wireApi','wire_api'],['baseUrl','base_url'],['requiresOpenaiAuth','requires_openai_auth'],['defaultModel','default_model']]) {
      check(!Object.hasOwn(input,a) || !Object.hasOwn(input,b),'导入字段重复。');
    }
  }
  check(input.models === undefined || (Array.isArray(input.models) && input.models.length <= 1000), '模型列表应为数组，最多 1000 项。');
  const models = (input.models ?? []).map(model);
  check(new Set(models.map(m => m.id)).size === models.length, '同一供应商内有重复的模型 ID。');
  const defaultModel = string(input.defaultModel ?? input.default_model ?? '', '默认模型', 180, true);
  check(!defaultModel || models.some(m => m.enabled && m.id === defaultModel), '请选择已启用的默认模型，或清空默认值。');
  let apiKey = '';
  if (input.apiKey !== undefined) {
    apiKey = string(input.apiKey, 'API Key', 4096, true);
    check(!apiKey || (/^[!-~]+$/.test(apiKey) && !/^\*+$/.test(apiKey)), 'API Key 须为不含空格的可见 ASCII 字符。');
  }
  if (!apiKey && previous?.apiKey && !flag(input.clearKey, false)) {
    if (previous.baseUrl === baseUrl) apiKey = previous.apiKey;
    else if (!importing) throw new Notice('地址已改变。请重新输入密钥，或勾选清除密钥。');
  }
  const fields = {id,name,baseUrl,wireApi,requiresOpenaiAuth,enabled,models,defaultModel,
    ...(extraProtocols.length?{extraProtocols:[...extraProtocols]}:{}),
    ...(!autoV1?{autoV1:false}:{}), ...(!codexEnabled?{codexEnabled:false}:{}),
    ...(restrictModels && wireApi==='responses'?{restrictModels:true}:{})};
  check(!apiKey || apiKey.length < 6 || !JSON.stringify(fields).includes(apiKey), '密钥不能出现在其他公开字段中。');
  return {...fields, apiKey};
}
export function publicProvider({apiKey, ...fields}) {
  return {...fields, hasApiKey: !!apiKey, apiKeyMasked: apiKey ? '••••••••' : ''};
}
export function modelLabel(m) { return m.prefix + (m.displayName || m.id); }
export const inCodex=p=>p.enabled && p.codexEnabled!==false && p.wireApi!=='anthropic';
export const usesBridge=p=>p.wireApi==='chat'||p.restrictModels===true;
export const protocols={responses:'Responses',chat:'Chat Completions',anthropic:'Anthropic Messages'};
export const apiPath={responses:'/responses',chat:'/chat/completions',anthropic:'/messages'};
export function variableName(id) {
  return 'CODEX_RELAY_' + [...id].map(c => ({'.':'_DOT_','-':'_DASH_','_':'_US_'}[c] || c.toUpperCase())).join('') + '_KEY';
}
