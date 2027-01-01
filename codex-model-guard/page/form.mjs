import {el,input,select,check,field,toggle,note} from './ui.mjs';
import {referenceFor} from '../shared/reference.mjs';
import {policyEditor} from './policy.mjs';
import {initialDefaults,ruleFor,planText,ruleText} from '../shared/defaults.mjs';
import {timingControls} from './defaults.mjs';
import {hostPicker} from './host-picker.mjs';
export function referencePicker(models,current='') {
  const sorted=[...models].sort((a,b)=>a.id.localeCompare(b.id));
  return select('预期参考模型',[['','自动识别'],...sorted.map(m=>[m.id,m.id])],current);
}
export async function editor({t,models,call,button,popup,refresh,notify,defaults=initialDefaults}) {
  let sources=[];
  const name=input('任务名称',t?.name,'例如 诺亚 · 主线路');
  const model=input('请求模型 ID',t?.model,'例如 gpt-5.5');
  const expected=referencePicker(models,t?.autoReference?'':t?.expected);
  const url=input('Base URL',t?.baseUrl,'https://api.example.com/v1');
  const key=input('API Key','',t?.hasKey?'••••••••  留空沿用':'可选，仅保存在本机','password');
  const clear=check('清除旧密钥');
  const wire=select('接口协议',[['responses','Responses'],['chat','Chat Completions']],t?.wireApi??'responses');
  const stream=check('流式检测',t?.stream??true);
  const scheduled=check('定时检测',t?.scheduled??defaults.scheduled);
  const time=timingControls(t??defaults);
  const policySlot=el('div','policySlot');
  let policy=policyEditor({t:t??{...defaults,autoBlock:false},button,call,refresh});
  policySlot.append(policy.panel);
  const info=note();
  const details=el('details','override',el('summary','','手动指定参考型号（可选）'),field('参考型号',expected));
  details.open=!!expected.value;
  const streamToggle=toggle('流式检测',stream,true);
  const manual=el('div','grid',field('Base URL',url),field('API Key',key),field('接口协议',wire),
    el('div','checks',streamToggle,t?.hasKey?toggle('清除旧密钥',clear):null));
  const request=field('请求模型 ID',model);
  const modelSlot=el('div','slot',request);
  const linkSlot=el('div','linkslot');
  name.maxLength=60;
  const linkedSlot=el('div','linked');
  let current=t?.link||'',chosen=null,modelSelect;
  let nativeTarget=null,found='',lastAutoName=t?.name,autoName=false,seenCatalog=false;
  let preferredRule=t?.rule??defaults.rule,retargeted=false;
  const origin=t?.agent||'codex';
  const changedNative=target=>!!target&&(target.agent!==origin||target.binding!==t.binding||target.model!==t.model);
  function suggest(v,reset=false) {
    if(reset)expected.value='';
    found=expected.value||(t?.native?(nativeTarget?.reference??(t.autoReference?t.expected:'')):referenceFor(models,v));
    info.textContent=found?(expected.value?'手动指定 · ':'自动匹配 · ')+found:'自动识别 · 只显示候选排名，不判断是否相符。';
    policy.update(found);
    if(!t&&reset)policy.apply({...policy.draft(),rule:ruleFor(defaults,found)});
  }
  suggest(t?.model||'');
  model.oninput=()=>suggest(model.value.trim(),true);
  expected.onchange=()=>suggest(chosen?modelSelect.value:model.value.trim());
  function use(p) {
    chosen=p;
    current=p?.id||'';
    manual.hidden=!!p;
    linkedSlot.replaceChildren();
    if(p){
      modelSelect=select('请求模型 ID',p.models.map(m=>[m,m]),p.models.includes(t?.model)?t.model:p.models[0]);
      modelSelect.onchange=()=>suggest(modelSelect.value,true);
      modelSlot.replaceChildren(field('请求模型 ID',modelSelect));
      if(!t||p.id!==t.link||t.model!==modelSelect.value)suggest(modelSelect.value,true);
      if(!name.value)name.value=p.name;
      linkedSlot.append(note(p.baseUrl+'  ·  '+p.wireApi+'  ·  每次请求读取该供应商的密钥，不另存。'),streamToggle);
    } else {
      modelSlot.replaceChildren(request);manual.querySelector('.checks').prepend(streamToggle);model.readOnly=false;suggest(model.value.trim(),true);
    }
  }
  async function connect() {
    sources=await call('sources');
    if(!sources.length)throw new Error('未找到启用且有勾选模型的原始供应商。可直接手动填写。');
    const picker=select('关联供应商',[['','手动填写'],...sources.map(p=>[p.id,p.name+'  ·  '+p.id])],current||sources[0].id);
    picker.onchange=()=>use(sources.find(p=>p.id===picker.value));
    linkSlot.replaceChildren(field('关联供应商',picker));
    if(!picker.value&&current)throw new Error('原关联不可用，请重新选择。');
    picker.onchange();
  }
  linkSlot.append(button('关联已有供应商','network',connect),note('仅在关联时读取同一 Host 的「Codex 第三方 API 供应商」。'));
  if(t?.link) {
    manual.hidden=true;
    model.readOnly=true;
    const detach=button('改为手动填写',null,()=>{
      use(null);
      linkSlot.replaceChildren(button('关联已有供应商','network',connect));
    },'plain');
    linkSlot.append(detach);
    linkedSlot.append(note('已关联 '+t.link+' · '+t.baseUrl),streamToggle);
  }

  const consent=check('允许每轮创建 3 个 Agent 会话',false);
  const optIn=el('div','form',note('每轮会使用当前 Agent 的账号和权限，新会话保留在宿主历史中。'),
    toggle('允许每轮创建 3 个 Agent 会话',consent));
  const changeNote=el('div','changeNote');
  changeNote.hidden=true;
  const thread=()=>t?.native&&(nativeTarget?.agent??origin)!=='codex';
  function scheduleUI(){
    optIn.hidden=!thread()||!scheduled.checked;
    time.timeoutBox.hidden=!t?.native||thread();
  }
  scheduled.onchange=scheduleUI;scheduleUI();
  function pick(target){
    const before=nativeTarget;
    if(!target)return;
    nativeTarget=target;
    const changed=changedNative(target);
    if(!seenCatalog){
      autoName=!!target.originalLabel&&name.value===target.originalLabel||name.value===t.model.slice(0,60);
      seenCatalog=true;
    }
    if(autoName&&name.value===lastAutoName){
      lastAutoName=changed?target.label.slice(0,60):t.name;
      name.value=lastAutoName;
    }
    consent.checked=false;scheduleUI();
    changeNote.hidden=!changed;
    changeNote.textContent='原模型 '+t.model+' 的历史会单独归档。保留已用额度，清空连续计数。新目标默认仅告警，工作保护需另行开启。';
    const same=before&&target.agent===before.agent&&target.model===before.model&&target.binding===before.binding;
    if(!same&&(changed||retargeted)){
      const draft=policy.draft();
      expected.value=changed||t.autoReference?'':t.expected||'';
      details.open=!!expected.value;
      const ref=expected.value||target.reference;
      if(!retargeted||before?.reference)preferredRule=draft.rule;
      const rule=changed?ruleFor({rule:preferredRule},ref):t.rule;
      const next=changed?{...t,...draft,agent:target.agent,model:target.model,expected:ref,rule,
        autoBlock:false,work:null,latest:null}:t;
      policy=policyEditor({t:next,button,call,refresh});
      policySlot.replaceChildren(policy.panel);
      retargeted=changed;
      void policy.init().catch(e=>notify(e.message,true));
    }
    suggest(target.model);
  }
  const picker=t?.native?hostPicker({t,button,call,onPick:pick}):null;
  const useDefaults=t?button('填入默认参数','settings',()=>{
    time.set(defaults);
    policy.apply({...defaults,rule:ruleFor(defaults,found)});
    applied.hidden=false;
  },'plain'):null;
  const applied=note('已填入时间和规则。定时开关保持原样，保存后生效。');
  applied.hidden=true;
  const panel=el('div','form',t?.native?[picker.panel,changeNote,field('任务名称',name)]:
    [linkSlot,linkedSlot,el('div','grid',field('任务名称',name),modelSlot),manual],
    t?.work?note('工作保护已开启。修改规则、间隔、额度或参考、暂停定时，会取消待继续会话。设置不兼容时工作保护将关闭。'):null,
    info,details,el('div','separator'),el('div','line',toggle('定时检测',scheduled,true),useDefaults),applied,
    time.fields,time.cost,optIn,policySlot);
  popup(t?'编辑任务':'添加其他接口',panel,t?'保存更改':'创建任务',async()=>{
    if(clear.checked&&key.value)throw new Error('请输入新密钥或清除旧密钥，不能同时操作。');
    if(thread()&&scheduled.checked&&!consent.checked)throw new Error('请确认允许每轮创建 3 个 Agent 会话。');
    const target=picker?.value();
    const values={...(t?{id:t.id,revision:t.revision}:{defaultsRevision:defaults.revision}),
      name:name.value,model:target?.model??(chosen?modelSelect.value:model.value),native:!!t?.native,
      agent:target?.agent,binding:target?.binding,consent:consent.checked,link:current,expected:expected.value,
      wireApi:chosen?.wireApi??wire.value,baseUrl:chosen?.baseUrl??url.value,apiKey:current?'':key.value,
      clearKey:clear.checked,stream:stream.checked,scheduled:scheduled.checked,...policy.values(),...time.values()};
    const changed=t&&(t.native?changedNative(target):values.model.trim()!==t.model||values.link!==t.link||
      values.wireApi!==t.wireApi||values.baseUrl.trim().replace(/\/$/,'')!==t.baseUrl);
    if(changed&&t.blocked)throw new Error('请先恢复旧模型，再更换检测目标。');
    async function save(){
      const result=await call('save',{...values,confirmTarget:!!changed,manualReference:!!values.expected,
        confirmAutoBlock:!!changed&&values.autoBlock});
      key.value='';await refresh(result.id);
      notify(result.reconnect?'目标已改变，请重新导出并接入防护通道。':
        result.archiveId?'目标已更新。原模型的历史可在「历史 → 已归档」查看。':'任务已保存。');
    }
    if(!changed&&!t&&values.scheduled){
      return {review:{title:'确认新增定时任务？',label:'确认添加定时任务',save,content:[
        el('h3','',values.name),el('code','',values.model),note(ruleText(values)),
        note(planText(values)+'。下一个间隔后开始，每轮 3 组挑战，可能计费。'),
        note(values.autoBlock?'已开启自动禁用。触发后将拦截本机通道的新请求。':'此任务仅告警。')
      ]}};
    }
    if(!changed)return save();
    return {review:{title:'确认更换检测目标？',content:[
      el('div','switchTarget',note('原目标 · '+(t.agentName||'其他接口')),el('code','',t.model),
        note('新目标 · '+(target?.agentName||'其他接口')),el('code','',values.model)),
      note('参考型号 · '+(found||'仅排名')+' · '+ruleText(values)),
      note(values.scheduled?planText(values)+'。下个间隔后首次检测，可能计费。':'定时检测关闭。'),
      note('保留现有额度用量，原记录归档。新目标从零累计，工作保护关闭。不会改动正在运行的会话。'),
      values.autoBlock?el('div','warning','已为新模型勾选自动禁用。触发后会拦截新请求。'):null
    ],label:values.autoBlock?'更换并开启自动禁用':'确认更换',save,style:values.autoBlock?'danger':'primary'}};
  },'primary',null,t?'edit':'network');
  await Promise.all([policy.init(),picker?.init()]);
}
