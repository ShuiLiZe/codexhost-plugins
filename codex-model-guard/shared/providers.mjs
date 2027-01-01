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
export function normalizeBaseUrl(value) {
  const input = string(value, 'Base URL', 1024);
  let url;
  try { url = new URL(input); } catch { throw new Notice('Base URL 格式错误。'); }
  check(!url.username && !url.password && !/[?#\\\s]/.test(input), 'Base URL 不能含账号、密码、查询参数、空格或锚点。');
  check(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)),
    '远程地址请使用 HTTPS。本机回环地址可使用 HTTP。');
  const base = url.href.replace(/\/+$/, '');
  check(!/\/(models|responses|chat\/completions)$/i.test(base), '请输入接口根地址，请勿包含具体接口名。');
  return /\/v1$/i.test(base) ? base : base + '/v1';
}
export function modelId(value) {
  const id = string(value, '模型 ID', 180);
  check(!/\s/.test(id), '模型 ID 不能含空格。');
  return id;
}
