import {el,icon,note} from './ui.mjs';
import {metrics,percentage} from '../shared/rules.mjs';
import {distribution,replayAlert,svg,duration,swatch} from './insights.mjs';
import {marks} from './marks.mjs';

const glyphs={
  g:[14,17,16,23,17,17,14],c:[14,17,16,16,16,17,14],m:[17,27,21,21,17,17,17],
  q:[14,17,17,17,21,18,13],d:[30,17,17,17,17,17,30],k:[17,18,20,24,20,18,17],
  l:[16,16,16,16,16,16,31],z:[31,1,2,4,8,16,31],o:[14,17,17,17,17,17,14],
  fingerprint:[124,130,313,325,341,85,338,170,68]
};
function pixel(id='') {
  const bits=glyphs[id[0]?.toLowerCase()]||glyphs.fingerprint;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-hidden','true');
  const big=bits.length>7;
  svg.setAttribute('viewBox',big?'0 0 11 11':'0 0 9 9');
  const path=document.createElementNS(svg.namespaceURI,'path');
  let d='';
  bits.forEach((mask,y)=>{
    for(let x=0;x<(big?9:5);x++)if(mask&(1<<x))d+='M'+((big?9:6)-x)+' '+(y+1)+'h1v1h-1Z';
  });
  path.setAttribute('d',d);svg.append(path);
  return el('span','pixel tone'+(id?String(id.charCodeAt(0)%4):'0'),svg);
}

// Resolve local monochrome SVG marks. Build a low resolution first frame for
// the large result mark only. The final frame stays sharp on high-DPI screens.
const rasters=new Map();
function mosaic(key,paths) {
  if(rasters.has(key))return rasters.get(key);
  try {
    const canvas=document.createElement('canvas');canvas.height=canvas.width=24;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    for(const d of paths)ctx.fill(new Path2D(d),'evenodd');
    const pixels=ctx.getImageData(0,0,24,24).data;
    const chunks=['','','',''];
    for(let i=0;i<576;i++){
      if(pixels[i*4+3]<88)continue;
      const x=i%24,y=Math.floor(i/24);
      chunks[(x+3*y)%4]+='M'+x+' '+y+'h1v1h-1Z';
    }
    rasters.set(key,chunks);
    return chunks;
  }catch{return [];}
}
export function modelMark(id='',hero=false) {
  const prefix=id.toLowerCase().split('-')[0];
  const family=prefix.startsWith('hy4')?'hunyuan':prefix.startsWith('qwen')?'qwen':prefix;
  const paths=Object.hasOwn(marks,family)?marks[family]:null;
  if(!paths)return pixel(id);
  const art=svg('svg',{viewBox:'0 0 24 24','aria-hidden':'true','fill-rule':'evenodd'});
  if(hero&&!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
    const chunks=mosaic(family,paths);
    if(chunks.length)art.append(svg('g',{class:'coarse'},chunks.map(d=>svg('path',{d}))));
  }
  art.append(svg('g',{class:'sharp'},paths.map(d=>svg('path',{d}))));
  return el('span','pixel mark',art);
}

function animate(entries) {
  if(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const start=performance.now();
  for(const [i,{node}] of entries.entries()){
    node.animate?.([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],
      {duration:360,delay:Math.min(i,8)*60,easing:'cubic-bezier(.16,1,.32,1)',fill:'backwards'});
  }
  function frame(t) {
    let active=false;
    for(const [i,item] of entries.entries()){
      if(item.done||!item.node.isConnected||!Number.isFinite(item.value))continue;
      const u=Math.max(0,Math.min(1,(t-start-Math.min(i,8)*60)/800));
      const pct=u===1?1:1-(1+7*u)*Math.exp(-7*u);
      item.text.textContent=u===1?percentage(item.value):(item.value*100*pct).toFixed(1)+'%';
      if(item.meter)item.meter.value=item.value*pct;
      item.done=u===1;active||=!item.done;
    }
    if(active)requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function decision(r,restored) {
  const p=r.policy;
  if(!p)return null;
  const text=!p.usable?'本轮未计入禁用判定':restored?'当时自动禁用，现已恢复':r.auto?'本轮已自动禁用':p.unavailable?'防护未就绪，仅告警':
    r.recovered?'已通过两轮验证，模型自动恢复':p.reviewing?'恢复验证 '+p.healthyCount+' / 2 轮':
    p.warning&&!p.hit?'低分预警，未达停止条件':p.hit?(p.enabled?'连续触发 '+p.strikes+' / '+p.required+' 轮':'已触发，仅告警'):'未触发';
  const rule=p.rule==='severe'?'严重不符 · 首位门槛 '+p.limit+'%':
    metrics[p.rule]+(p.usable?(p.hit||p.warning?'低于 ':'达到 '):' · 下限 ')+p.limit+'%';
  return el('div','line decision'+(p.hit?' low':''),el('b','',rule),el('span','',text));
}
function sampleList(r,button) {
  if(!r.samples?.length)return null;
  const groups=r.detail?.groups;
  const picker=el('div','samplePicker'),body=el('div','sampleReview');
  body.hidden=true;
  let selected=-1;
  for(const [i,s] of r.samples.entries()) {
    const sample=groups?.[i];
    const stat=(s.truncated?'已截断 · ':'')+s.count+' / '+s.wanted+' 个数字'+
      (s.ms?' · '+duration(s.ms):'')+(s.tokens?' · '+s.tokens.toLocaleString()+' tokens':'');
    const label='样本 '+(i+1);
    const b=button(label,'chevron',()=>{
      selected=selected===i?-1:i;
      for(const [j,entry] of [...picker.children].entries())entry.setAttribute('aria-expanded',String(j===selected));
      body.hidden=selected===-1;
      if(body.hidden){body.replaceChildren();return;}
      body.replaceChildren(el('div','line',el('b','',label),note(stat)));
      if(sample?.prompt)body.append(el('p','challenge',sample.prompt));
      if(sample?.numbers)body.append(distribution(sample.numbers),el('code','numbers',sample.numbers));
      else body.append(note(sample?'没有提取到整数。':'此记录仅保留样本摘要。'));
      if(s.outOfRange)body.append(note('已忽略 '+s.outOfRange+' 个范围外的数字。'));
    },'sampleBtn');
    b.title=label+' · '+stat;b.setAttribute('aria-expanded','false');
    picker.append(b);
  }
  return el('div','sampleList',picker,body);
}

export function ranking(r,{expected='',samples=false,load,button,restored=false}={}) {
  const panel=el('div','ranking');
  if(!r?.top?.length) {
    panel.append(el('div','empty',icon('print'),el('h3','',r?'暂无有效排名':'等待第一次检测'),
      note(r?.reason||'每轮使用三组随机数字挑战，在本机比对参考库。')));
    return panel;
  }
  const entries=[];
  const number=el('strong','heroPct',Number.isFinite(r.confidence)?percentage(r.confidence):'仅排名');
  const hero=el('div','win',modelMark(r.candidate,true),el('div','winner',note('首位候选'+(r.top[0].family?' · '+r.top[0].family:'')),el('b','',r.candidate)),swatch(r.palette,true),
    el('div','heroNumber',number,note(Number.isFinite(r.confidence)?'库内可信度':'无有效概率')));
  entries.push({node:hero,text:number,value:r.confidence});
  number.setAttribute('aria-label',number.textContent);
  const verdict=decision(r,restored);
  const target=expected?el('div','line target',el('span','','预期 · '+expected),
    el('b','',(r.expectedRank?'#'+r.expectedRank+'  ':'')+percentage(r.expectedProbability))):null;
  panel.append(hero);
  if(target)panel.append(target);
  const warning=replayAlert(r);
  if(warning)panel.append(warning);
  if(verdict)panel.append(verdict);
  if(Number.isFinite(r.confidence)&&r.confidence<.75)
    panel.append(el('div','weak',icon('test'),'首位候选可信度不足 75%，建议重新采样。'));
  if(samples) {
    if(r.samples?.length){
      const ok=r.samples.filter(s=>!s.truncated&&s.count>=s.wanted*.9&&s.count<=s.wanted*1.1).length;
      panel.append(el('div','line sampleHeader',el('h3','','挑战与回复'),note(ok+' / '+r.samples.length+' 组长度合格')));
    }
    const list=sampleList(r,button);
    if(list)panel.append(list);
  }
  const rows=el('div','rankRows');
  const make=(x,i,queue)=>{
    const text=el('strong','',percentage(x.probability));
    const meter=el('progress');meter.max=1;meter.value=x.probability??0;
    meter.setAttribute('aria-label',x.id+' '+percentage(x.probability));
    if(!Number.isFinite(x.probability))meter.hidden=true;
    const node=el('div','rank'+(!i?' first':'')+(x.id===expected?' reference':'')+(!Number.isFinite(x.probability)?' unscored':''),
      el('small','',String(i+1).padStart(2,'0')),modelMark(x.id),el('code','',x.id),meter,text);
    node.title=x.id+(x.id===expected?' · 预期型号':'');
    queue.push({node,text,value:x.probability,meter});
    return node;
  };
  r.top.forEach((x,i)=>rows.append(make(x,i,entries)));
  panel.append(el('div','line rankHeader',el('h3','','候选排名'),note('参考库内可信度')),rows);
  let all=r.detail?.rows;
  if((load||all?.length>r.top.length)&&button) {
    let open=false;
    const expand=button('展开全部候选',null,async()=>{
      if(!all)all=(await load())?.detail?.rows;
      if(!all?.length)throw new Error('此记录仅保留前几名。');
      open=!open;
      if(open){
        const more=[];
        all.slice(r.top.length).forEach((x,i)=>rows.append(make(x,i+r.top.length,more)));
        animate(more);
      } else {
        while(rows.children.length>r.top.length)rows.lastChild.remove();
        panel.querySelector('.rankHeader')?.scrollIntoView({block:'nearest'});
      }
      expand.textContent=open?'收起排名':'展开全部候选（'+all.length+'）';
      expand.setAttribute('aria-label',expand.textContent);
      expand.setAttribute('aria-expanded',String(open));
    },'plain expandRanks');
    panel.append(expand);
  }
  if(!samples&&r.samples?.length)panel.append(note('有效数字 / 请求数  '+r.samples.map(x=>x.count+'/'+x.wanted).join('  ·  ')));
  animate(entries);
  return panel;
}
