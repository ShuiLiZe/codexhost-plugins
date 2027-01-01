import {el,note} from './ui.mjs';

const mib=n=>(n/1048576).toLocaleString('zh-CN',{maximumFractionDigits:1})+' MiB';
const time=n=>new Date(n).toLocaleString('zh-CN',{hour12:false});
const metric=(label,value,detail)=>el('div','metric',note(label),el('strong','',value),note(detail));
function issues(row) {
  const error=row.lastError;
  return el('div','health-errors',
    note('共 '+row.total+' 次请求，失败 '+row.failed+' 次（含本机限流 '+row.rejected+' 次），中断 '+row.cancelled+' 次。'),
    error?note('最近失败　HTTP '+error.status+' · '+time(error.time)):null);
}
export function healthView({current:c,previous:p,listening,writeFailed}) {
  const meter=el('meter');
  meter.max=c.limit;meter.value=c.bytes;
  meter.setAttribute('aria-label','在途预留字节');
  return [
    el('div','health-heading',el('span','state'+(listening?' on':''),listening?'正在监听':'未监听'),
      note('采样于 '+time(c.time))),
    el('div','health-load',
      el('div','line',el('strong','','在途预留'),el('span','',mib(c.bytes)+' / '+mib(c.limit))),meter,
      note('单次最多 12 MiB。Chat 转换按 12 MiB 预留，额度不足时返回 429。')),
    el('div','health-metrics',metric('在途请求',String(c.active),'最多 '+c.peakActive+' 个'),
      metric('JS 堆',mib(c.heapUsed),'采样峰值 '+mib(c.peakHeapUsed)),
      metric('常驻内存',mib(c.rss),'采样峰值 '+mib(c.peakRss))),
    el('div','health-log',el('h3','','本次运行'),note('启动于 '+time(c.started)),issues(c)),
    p?el('div','health-log',el('h3','','上次运行的最后记录'),note(time(p.time)),
      note('在途 '+p.active+' 个 · 预留 '+mib(p.bytes)+' · JS 堆 '+mib(p.heapUsed)+' · 常驻内存 '+mib(p.rss)),
      issues(p)):null,
    writeFailed?el('div','warning','上次状态写入失败，当前仍可查看实时读数。'):null,
    note('仅在本机保存最近两次有请求时的运行记录。每 10 秒采样一次，不含对话、模型名、地址或密钥。')
  ].filter(Boolean);
}
