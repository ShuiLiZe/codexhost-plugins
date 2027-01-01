import {el,icon,input,field,select,note} from './ui.mjs';
import {ranking} from './results.mjs';
import {referencePicker} from './form.mjs';
import {badge} from './reports.mjs';
import {fingerprint,progressSection} from './insights.mjs';
import {percentage,evaluate} from '../shared/rules.mjs';

const demos=[
  ['ambiguous','接近','Gemini 4 Argon 的公开样本，首位候选和预期型号分数接近。'],
  ['different','错配','模拟型号不符。选择 GPT-6.3 Astra 作为预期，用 GPT-5.5 公开样本比对。'],
  ['match','吻合','使用 GPT-6.3 Astra 的公开样本，查看预期分数和排名。'],
  ['replay','重放','将一条公开回复用于两组挑战，观察重复数列的处理。']
];

export function demoPanel({call,popup,button}) {
  let request=0,active='ambiguous',report;
  const tabs=el('div','switchRail demoModes');
  const body=el('div','demoBody'),intro=note(),sim=el('div','simulator');
  const slider=input('演示可信度下限','','','range');
  slider.min=1;slider.max=100;slider.step=1;slider.value='50';
  const output=el('strong','limitValue');
  const simRows=el('div','simRows');
  const simTitle=el('div','line',el('b','','低于下限时禁用'),output);
  const info=note('按单轮触发试算，不会修改任何任务。');
  const credit=note();
  sim.append(simTitle,slider,simRows,info);
  function preview() {
    if(!report)return;
    const floor=Number(slider.value);
    output.textContent=floor+'%';
    simRows.replaceChildren(...['expected','top'].map(rule=>{
      const p=evaluate({rule,floor,required:1,expected:report.expected,autoBlock:true},report);
      return el('div','simMode',el('span','',rule==='expected'?'预期型号':'首位候选'),
        el('strong','',percentage(p.value)),el('b',p.hit?'low':'',!p.usable?'不判定':p.hit?'会禁用':'会放行'));
    }));
  }
  slider.oninput=preview;
  const signal=el('div','demoWait',fingerprint('active'),note('正在本机分析公开样本…'));
  const panel=el('div','demoPanel',tabs,intro,sim,body,credit);
  function play(){
    if(!report||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return draw();
    const seq=++request;
    const started=performance.now();
    const stage=el('div','demoStage');
    const skip=button('直接看结果','chevron',()=>{request++;draw();},'plain');
    body.replaceChildren(el('div','line',note('演示 · 不请求模型'),skip),stage);
    let previous=-1;
    const frame=time=>{
      if(!panel.isConnected||seq!==request)return;
      const done=Math.floor(Math.max(0,time-started)/720);
      if(done>=4){draw();return;}
      if(done!==previous){
        const view=progressSection({samples:report.samples,done,playback:true,wanted:report.samples[done]?.wanted,
          stage:done<3?'sampling':'scoring'});
        const print=stage.querySelector('.printArt');
        if(print)view.querySelector('.printArt').replaceWith(print);
        stage.replaceChildren(view);previous=done;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  function draw(){
    preview();
    const result=ranking(report,{expected:report.expected,samples:true,button});
    body.replaceChildren(el('div','line',badge(report.status),button('重播动效','refresh',play,'plain')),result,note(report.reason));
    credit.textContent='Dubias 公开留出样本 · '+report.sampleModel+' · '+report.group+' · '+report.detectorVersion;
  }
  async function load(mode) {
    const seq=++request;
    active=mode;report=null;credit.textContent='';sim.hidden=true;simRows.replaceChildren();
    intro.textContent=demos.find(x=>x[0]===mode)[2];
    for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    body.replaceChildren(signal);
    const next=await call('example',{mode});
    if(seq!==request||!panel.isConnected)return;
    report=next;sim.hidden=false;draw();
  }
  for(const [key,label] of demos){
    const b=button(label,null,()=>load(key),'rail');b.dataset.mode=key;tabs.append(b);
  }
  popup('体验样本 · 无需调用 API',panel,null,null,'primary',null,'spark');
  return load(active);
}

export async function offlinePanel({models,button,call,popup,notify}) {
  const ref=referencePicker(models);
  const inputs=el('div','samples'),result=el('div','offlineResult'),notice=note();
  let cards=[],revision=0,attached=false;
  const file=input('载入离线报告','','','file');file.accept='.json,application/json';file.hidden=true;
  function markChanged() {
    revision++;result.replaceChildren();
    if(attached)notice.textContent='已修改样本，将以当前输入重新评分。';
  }
  ref.onchange=markChanged;
  function build(samples,imported=false) {
    revision++;attached=imported;
    cards=samples.map((s,i)=>{
      const id=i+1;
      const text=el('textarea');text.rows=4;text.placeholder='在此粘贴对应数字回复';text.setAttribute('aria-label','回复 '+id);
      text.value=s.text||'';text.maxLength=99999;text.spellcheck=false;
      const prompt=el('textarea');prompt.rows=3;prompt.readOnly=true;prompt.value=s.prompt||'此报告未附带原始挑战。';prompt.setAttribute('aria-label','挑战 '+id);
      const n=input('请求数量 '+id,s.expected_count,'','number');n.min=80;n.max=1000;
      const copy=button('复制挑战 '+id,'copy',async()=>{
        try {await navigator.clipboard.writeText(s.prompt);notify('已复制挑战 '+id+'。');}
        catch {prompt.select();notify('已选中提示词，请用系统复制快捷键。');}
      },'plain');
      const counter=note(),trunc=s.truncated===true;
      let touched=false;
      function recount(){
        const count=(text.value.match(/\d+/g)||[]).length;
        counter.textContent='输入 '+count+' 个数字 · 目标 '+(n.value||'—')+(trunc&&!touched?' · 原记录截断':'');
      }
      text.oninput=()=>{touched=true;markChanged();recount();};
      n.oninput=()=>{markChanged();recount();};recount();
      const card=el('div','sample',el('div','line',el('h3','','样本 '+id),s.prompt?copy:null),prompt,field('请求数量',n),text,counter);
      return {card,get(){return {text:text.value,expected_count:Number(n.value),truncated:trunc&&!touched};}};
    });
    inputs.replaceChildren(...cards.map(c=>c.card));result.replaceChildren();
    notice.textContent=imported?'已载入 3 组数字。确认参考型号后点「本机评分」。':'分别提交三条挑战，再将对应的数字回复粘贴回来。';
  }
  async function fresh(){const q=await call('challenges');build(q);}
  function validate(input) {
    const r=input?.event??input;
    const sets=r?.detail?.groups;
    let imported;
    if(Array.isArray(sets)&&Array.isArray(r.samples)&&r.samples.length===3){
      imported=sets.map((g,i)=>({expected_count:r.samples[i]?.wanted,text:g?.numbers,truncated:r.samples[i]?.truncated}));
    } else if(Array.isArray(r?.outputs)){
      imported=r.outputs.map(x=>({expected_count:x?.expected_count,text:x?.text,truncated:x?.truncated}));
    }
    if(imported?.length!==3||!imported.every(o=>typeof o.text==='string'&&o.text.length>0&&o.text.length<100000&&
      /^[\d\s,，、;；|.\[\]()\-]+$/.test(o.text)&&Number.isInteger(o.expected_count)&&o.expected_count>=80&&o.expected_count<=1000))
      throw new Error('需要包含三组数字的单条守卫报告或 outputs 数组。无法使用历史摘要或缺少样本的报告。');
    return {imported,id:models.some(x=>x.id===r.expected)?r.expected:''};
  }
  file.onchange=async()=>{
    const f=file.files?.[0];if(!f)return;file.value='';
    try {
      if(f.size>1024*1024)throw new Error('报告大小不能超过 1 MiB。');
      const data=validate(JSON.parse((await f.text()).replace(/^\uFEFF/,'')));
      const apply=()=>{ref.value=data.id;build(data.imported,true);};
      if(cards.some(c=>c.get().text))popup('载入报告？',note('会替换本页尚未保存的样本。'),'载入报告',apply);
      else apply();
    } catch(e){notify(e instanceof SyntaxError?'JSON 格式有误，未载入内容。':e.message,true);}
  };
  async function analyze(){
    const seq=++revision;
    const outputs=cards.map(c=>c.get());
    if(outputs.some(o=>!o.text.trim()))throw new Error('请先填写三组数字回复。');
    const expected=ref.value;
    const r=await call('analyze',{expected,outputs});
    if(revision!==seq)return;
    result.replaceChildren(el('div','line',badge(r.status),note('离线评分 · 不触发禁用')),ranking(r,{button,expected,samples:true}),note(r.reason));
    result.scrollIntoView({block:'start'});
  }
  await fresh();
  return el('section','card form offline',el('div','line',el('h2','','离线检测'),el('div','row',
    button('载入 JSON','upload',()=>file.click()),
    button('换一组','refresh',()=>cards.some(c=>c.get().text)?popup('更换挑战？',note('本页当前输入将被清空。'),'继续',fresh):fresh(),'plain'))),
    note('只在本机评分。支持载入单条报告，不会调用供应商、写入历史或触发禁用。'),file,field('参考型号（可选）',ref),notice,inputs,
    button('本机评分','test',analyze,'primary'),result);
}
