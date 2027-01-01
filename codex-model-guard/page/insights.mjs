import {el,icon,note} from './ui.mjs';
import {percentage,metrics,labels,simulate,resultName,below} from '../shared/rules.mjs';

const fmt=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
export const stamp=ms=>Number.isFinite(ms)&&ms>0?fmt.format(ms):'—';
export function duration(ms){
  if(!Number.isFinite(ms)||ms<0)return '—';
  if(ms<1000)return Math.round(ms)+' 毫秒';
  if(ms<60000)return (ms/1000).toFixed(1)+' 秒';
  return Math.floor(ms/60000)+' 分 '+Math.floor(ms/1000)%60+' 秒';
}
export function svg(tag,attrs,children=[]){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));
  node.append(...children);
  return node;
}
export function fingerprint(mode='') {
  const paths=[
    'M11 15C23 3 41 3 53 15',
    'M6 33C6 21 18 12 32 12S58 21 58 36',
    'M8 46C15 39 8 29 19 22C31 13 50 21 51 34C51 39 54 44 57 45',
    'M13 51C23 40 12 32 26 26C36 22 45 29 45 36S49 48 52 51',
    'M19 55C29 46 22 35 30 32C40 29 35 41 46 55',
    'M27 58C33 51 30 45 32 39M34 50L39 58'
  ];
  const ridge=svg('svg',{viewBox:'0 0 64 64','aria-hidden':true,class:'ridge'},paths.map(d=>svg('path',{d,pathLength:1})));
  return el('span','printArt '+mode,el('span','wave'),el('span','wave echo'),ridge,el('i','laser'));
}
// Render the 12 × 12 measured colours as data, independent of UI theme.
// A short ordered reveal settles on the original full RGB values.
export function swatch(value,animate=false) {
  if(typeof value!=='string'||!/^[A-Za-z0-9+/]{576}$/.test(value))return null;
  const pixels=atob(value);
  const canvas=el('canvas','swatch');
  canvas.width=canvas.height=48;
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label','三组数字样本的指纹色块图，仅用于观察');
  canvas.title='本轮数字样本的指纹色块，不参与禁用决策';
  const ctx=canvas.getContext('2d');
  if(!ctx)return null;
  const bitmap=ctx.createImageData(48,48),dest=bitmap.data;
  const rank=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
  const start=performance.now();
  function draw(t){
    for(let y=0;y<48;y++)for(let x=0;x<48;x++){
      const i=((y>>2)*12+(x>>2))*3;
      const pos=(y*48+x)*4;
      const level=(rank[(y%4)*4+x%4]+.5)/16;
      const reveal=Math.min(1,Math.max(0,(t*1.7-(x+y)/160)*1.4));
      for(let k=0;k<3;k++){
        const c=pixels.charCodeAt(i+k);
        const mono=c/255>=level?255:0;
        dest[pos+k]=Math.round(mono+(c-mono)*reveal);
      }
      dest[pos+3]=255*Math.min(1,reveal*4);
    }
    ctx.putImageData(bitmap,0,0);
  }
  const reduce=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  if(!animate||reduce?.matches)draw(1);
  else requestAnimationFrame(function frame(time){
    if(!canvas.isConnected)return;
    const t=reduce?.matches?1:Math.min(1,(time-start)/1450);
    draw(t);
    if(t<1)requestAnimationFrame(frame);
  });
  return canvas;
}
export function progressSection(job) {
  const parts=el('div','steps');
  for(let i=0;i<3;i++){
    const group=job.samples?.[i];
    const parallel=job.stage==='parallel';
    const done=parallel?Number.isFinite(group?.count):i<job.done,current=parallel?!done:i===job.done&&job.stage==='sampling';
    const label=done?(group?group.count+' 个数字':'已完成'):current?job.playback?'回放中':'采样中':'等待';
    parts.append(el('div',done?'done':current?'current':'',el('span','',done?icon('save'):String(i+1)),
      el('div','',el('b','',label),note(done&&!job.playback?duration(group?.ms):current?'目标 '+(parallel?group?.wanted:job.wanted||'—')+' 个':'第 '+(i+1)+' 组'))));
  }
  const heading=job.playback?job.done<3?'样本回放 · 第 '+(job.done+1)+' 组':'本机比对指纹':
    job.stage==='parallel'?'正在并行采样':job.stage==='preparing'?'正在连接模型':job.stage==='scoring'?'正在本机比对指纹':'正在采样 · 第 '+(job.done+1)+' 组';
  const elapsed=el('span','liveTime','00:00');
  elapsed.setAttribute('data-start',String(job.start));
  const section=el('section','scanStudio',el('div','row',fingerprint('active'),
    el('div','scanTitle',el('h3','',heading),job.playback?note('Dubias 公开样本 · 离线演示'):note('完成 '+job.done+' / 3 组 · 已用时 ',elapsed))),
    parts,job.playback?null:note('关闭页面后继续检测。'+(job.tokens?'已报告用量 '+job.tokens.toLocaleString()+' tokens。':'')));
  section.setAttribute('aria-label','检测进度');
  return section;
}
export function timerUpdate(root,serverNow) {
  for(const el of root.querySelectorAll('.liveTime')){
    const value=Math.max(0,Math.floor((serverNow-Number(el.getAttribute('data-start')))/1000));
    el.textContent=String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
  }
}
export function replayAlert(r) {
  const replay=r.replay;
  if(!replay)return null;
  const edits=n=>n?' · '+n+' 处差异':' · 共同部分相同';
  const details=[
    ...replay.references.map(x=>'样本 '+x.sample+' 与 '+x.model+' 的参考数据重合'+edits(x.edits)),
    ...replay.pairs.map(x=>'样本 '+x.a+' 和 '+x.b+' 对比了 '+x.length+' 个数字'+edits(x.edits)),
    ...(replay.prior||[]).map(x=>'样本 '+x.sample+' 与 '+stamp(x.time)+' 的样本 '+x.previousSample+' 相同')
  ];
  return el('div','replayAlert',el('div','row',icon('test'),el('b','',replay.exact?'疑似重放 · 不计分':'数列高度相似 · 不计入禁用')),
    ...details.map(x=>note(x)),note('缓存、固定采样参数或重复返回都可能造成这一结果，建议换一组挑战复查。'));
}
export function distribution(numbers){
  const bins=Array(24).fill(0);
  for(const text of numbers.split(/\s+/)){
    const n=Number(text);
    if(Number.isInteger(n)&&n>=1&&n<=355)bins[Math.floor((n-1)*24/355)]++;
  }
  const max=Math.max(1,...bins);
  const graph=svg('svg',{viewBox:'0 0 240 46',class:'spectrum',preserveAspectRatio:'none','aria-hidden':'true'},
    bins.map((y,i)=>{
      const h=y/max*42;
      return svg('rect',{x:i*10+1,y:45-h,width:7,height:h,rx:1.4});
    }));
  return el('div','spectrumBox',graph,el('div','line',el('small','','1'),el('small','','整数分布 · 相对频数'),el('small','','355')));
}
export function simulationPreview(task,events) {
  const sim=simulate(task,events);
  const {usable,hits,first,rounds}=sim;
  if(!rounds.length)return null;
  if(!usable)return note('近期没有符合条件的检测可供试算。无效结果会中断连续计数。');
  const desc=first?'首次达到条件 · '+stamp(first.time):'没有达到所需连续轮次';
  const strip=el('div','simStrip');
  for(const r of rounds.slice(-30)){
    const cell=el('i',r.usable?(r.hit?'hit':'pass'):'na');
    cell.title=stamp(r.time)+' · '+(r.usable?percentage(r.value):'不可用');
    strip.append(cell);
  }
  return el('div','simSample',el('div','line',el('b','','历史试算'),el('small','','从早到晚')),
    strip,el('div','line',el('span','','有效 '+usable+' 轮 · 触发 '+hits+' 轮'),el('strong',first?'low':'',first?'会达到禁用条件':'未达到禁用条件')),
    note(desc+'。按当前设置回看，不补执行禁用。'));
}

// Draw each round at its own x position, leaving gaps for missing or unusable data.
export function trend(task,events,button,show) {
  const rows=events.filter(r=>r.id===task.id&&r.type==='probe'&&r.time>=(task.targetSince??0)&&r.model===task.model)
    .slice(0,16).reverse();
  if(rows.length<2)return null;
  const panel=el('section','trend');
  let which=task.rule==='top'||!task.expected?'top':'expected';
  const buttons=el('div','switchRail');
  const content=el('div','trendContent');
  if(task.expected)for(const mode of ['expected','top']){
    const b=button(metrics[mode],null,()=>{which=mode;draw();},'rail');
    b.dataset.metric=mode;buttons.append(b);
  }
  function draw() {
    for(const b of buttons.children)b.setAttribute('aria-pressed',String(b.dataset.metric===which));
    const showFloor=which===task.rule&&Number.isFinite(task.floor);
    const points=rows.map(r=>{
      const value=which==='top'?r.confidence:r.expected===task.expected?r.expectedProbability:null;
      return r.scored===false||r.replay||!Number.isFinite(value)?null:value;
    });
    const width=480,height=83;
    const x=i=>width*(i+.5)/rows.length;
    const y=n=>8+(1-n)*height;
    const image=svg('svg',{viewBox:'0 0 480 100',class:'trace',preserveAspectRatio:'none','aria-hidden':true});
    for(const pos of [0,.5,1])image.append(svg('path',{d:'M0 '+y(pos)+'H480',class:'axis'}));
    if(showFloor)image.append(svg('path',{d:'M0 '+y(task.floor/100)+'H480',class:'cutoff'}));
    let path='';
    points.forEach((n,i)=>{
      if(n!=null)path+=(i&&points[i-1]!=null?'L':'M')+x(i)+' '+y(n)+' ';
    });
    if(path)image.append(svg('path',{d:path,class:'series',pathLength:1}));
    const readout=el('div','trendReadout');
    const targets=el('div','traceTargets');
    const dots=[];
    function inspect(i){
      const r=rows[i];
      dots.forEach((dot,j)=>dot.classList.toggle('inspecting',i===j));
      readout.replaceChildren(el('span','',stamp(r.time)),el('b','',points[i]==null?labels[resultName(r)]||'无效':percentage(points[i])),
        note(r.candidate?'首位 '+r.candidate:r.reason));
    }
    points.forEach((n,i)=>{
      // Round, non-scaling strokes stay circular even when the chart narrows.
      const d='M'+x(i)+' '+y(n??0)+'h.01';
      const dot=svg('g',{class:'dot '+(n==null?'missing':showFloor&&below(n,task.floor)?'under':'')},
        [svg('path',{d,class:'rim'}),svg('path',{d,class:'pin'})]);
      dots.push(dot);image.append(dot);
      const b=button(stamp(rows[i].time)+' · '+(n==null?'未评分':percentage(n))+' · 查看详情',null,()=>show(rows[i]),'traceTarget');
      b.replaceChildren();
      b.onpointerenter=b.onfocus=()=>inspect(i);targets.append(b);
    });
    inspect(rows.length-1);
    content.replaceChildren(el('div','traceFrame',el('div','axisNames',el('small','','100%'),el('small','','50%'),el('small','','0%')),
      el('div','traceBox',image,targets)),readout,
      note((showFloor?'虚线为当前下限 '+task.floor+'%。':'')+'空心点表示本轮无有效分数。点击查看详情。'));
  }
  panel.append(el('div','line',el('h3','','最近 '+rows.length+' 轮'),buttons),content);
  draw();return panel;
}

