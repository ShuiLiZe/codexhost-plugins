import {el,icon,note} from './ui.mjs';

const labels={disconnected:'尚未接入',review:'等待授权',disabled:'钩子已停用',
  unavailable:'需要检查',ready:'已就绪'};

// The checkbox is an intent. Installing the command, trusting that exact
// command, and saving a rule are separate, visible user actions.
export function codexProtection({button,call,refresh,changed,saveLabel}) {
  const panel=el('section','hookControls');
  panel.setAttribute('aria-label','Codex 防护');
  const summary=el('div','hookSummary');
  const status=el('span','badge');
  status.setAttribute('role','status');
  const text=note(),steps=el('div','setupSteps'),body=el('div','hookPreview');
  const heading=el('div','line',el('h3','',icon('shield'),'Codex 防护'),status);
  const actions=el('div','row hookActions');
  const alert=el('p','hookError bad');
  alert.setAttribute('role','alert');
  const help=el('details','whyHook',el('summary','','这个钩子做什么？'),
    note('指纹检测负责发现异常，钩子负责拦截。你在普通 Codex 会话中发送消息时，本机脚本会按完整模型 ID 核对禁用名单。命中后会拦住这次提交，其他模型照常使用。'),
    note('Codex 会传入本次提交的内容。脚本只取事件名和模型 ID，不保存提问，不调用模型。钩子本身只拦新提交，临时会话和直连 API 不经此钩子。另开工作保护后，守卫可中断受影响的运行会话。'),
    note('同一 Codex Home 的同名模型共用名单。卸载或长期停用守卫前，请先恢复模型并解除接入。'));
  panel.append(heading,text,steps,summary,body,alert,actions,help);
  let info,busy=false,wanted=false,expanded=false,removing=false,message='',force=false;
  const state=()=>info?.state||'unavailable';
  const ready=()=>!!info?.ready&&!busy;
  const control=(label,symbol,run,cls='plain')=>button(label,symbol,run,cls);
  function focusSetup() {
    if(panel.isConnected)panel.scrollIntoView({block:'nearest'});
  }
  function code(v){return el('code','reviewCommand',v);}
  function commandBox() {
    const listing=el('details','scriptReview',el('summary','','查看脚本和文件位置'),
      note('钩子配置'),code(info.file),
      info.review?note('信任记录'):null,info.review?code(info.review.config):null,
      note('守卫脚本'),el('pre','',info.script));
    return el('div','reviewBox',note('UserPromptSubmit · 每次发送新消息前运行'),code(info.command),listing);
  }
  function draw(){
    panel.dataset.mode=state();
    panel.setAttribute('aria-busy',String(busy));
    status.textContent=busy?'正在处理…':labels[state()];
    status.className='badge'+(ready()?' match':state()==='disabled'||state()==='unavailable'&&!busy?' low':'');
    alert.textContent=message;
    alert.hidden=!message;
    summary.replaceChildren();body.replaceChildren();actions.replaceChildren();steps.replaceChildren();
    summary.hidden=true;steps.hidden=true;
    text.textContent=busy?(info?'请稍候，正在核对本机 Codex 状态。':'正在检查本机 Codex 防护…'):'';
    if(busy)return;
    const show=expanded||wanted&&!ready();
    if(!info){
      text.textContent='还未能确认本机防护状态，请重新检查。';
      actions.append(control('检查状态','refresh',()=>inspect()));
      return;
    }
    if(!removing&&((show&&!ready()&&(state()==='disconnected'||state()==='review'))||(ready()&&wanted&&!force))){
      const phase=ready()?2:info.installed?1:0;
      steps.hidden=false;
      for(const [i,name] of ['接入','信任','保存'].entries()){
        const item=el('span',i===phase?'current':i<phase?'done':'',i<phase?icon('tick'):el('b','',String(i+1)),name);
        if(i===phase)item.setAttribute('aria-current','step');
        steps.append(item);
      }
    }
    if(removing){
      text.textContent='解除前请先恢复禁用的模型并关闭对应自动禁用。';
      body.append(el('b','','确认解除 Codex 防护？'),note('将移除守卫的钩子、脚本、名单和由本页面创建的授权。其他钩子和账号设置保留。'),
        code(info.file),el('div','row',control('取消操作',null,()=>{removing=false;draw();}),
          control('确认解除',null,()=>apply(false),'danger')));
      return;
    }
    if(!info.installed){
      text.textContent=show?'只在本机核对禁用名单。不会记录问题、联网或额外消耗模型额度。':
        '打开上方开关即可开始接入。完成后才能拦截已禁用的模型。';
      if(show){
        body.append(commandBox(),note('将先备份 hooks.json，再添加这一条命令。接入后还需你单独确认信任。'),
          control('确认接入','shield',()=>apply(true),'primary'));
      }else{
        summary.hidden=false;
        summary.append(control('接入 Codex 防护','shield',open,'connectHelp'));
      }
    }else if(info.ready){
      text.textContent=wanted?'已获 Codex 信任。请点「'+saveLabel+'」启用此规则。新建普通会话后生效。':
        '钩子已获信任。勾选「触发时自动禁用」并保存后生效。';
      if(force)text.textContent='防护已就绪。新建普通会话后，新提交将按已保存的规则检查。';
    }else if(info.review){
      text.textContent='已接入，尚未获信任。请核对下方命令，授权仅限这一项。';
      if(show){
        body.append(commandBox(),
          note('守卫先备份 config.toml，再由 Codex 保存本命令的授权。此命令以当前用户权限执行，请核对后再信任。'),
          control('仅信任此命令','shield',trust,'primary'));
      }else{
        summary.hidden=false;
        summary.append(control('审核并信任','shield',open,'connectHelp'));
      }
    }else{
      text.textContent=info.reason;
    }
    if(info.installed&&!info.ready){
      body.append(el('details','manualReview',el('summary','',info.review?'也可用 Codex CLI 审核':'用 Codex CLI 核对'),
        note('在宿主机以同一 Codex Home 打开 Codex CLI，输入 /hooks。在 UserPromptSubmit 下只核对并启用这条命令。'),
        code(info.command),note('配置位置'),code(info.file),note('然后回到此处点「检查状态」。')));
    }
    if(info.installed||expanded||wanted||message){
      actions.append(control('检查状态','refresh',()=>inspect()));
      if(info.installed)actions.append(control('解除接入',null,()=>{removing=true;draw();focusSetup();}));
      else if(!wanted&&expanded)actions.append(control('取消操作',null,()=>{expanded=false;draw();}));
    }
  }
  async function inspect(mutation,scroll=false){
    if(busy)return;
    const warning=panel.closest('dialog')?.querySelector('.alert');
    if(warning)warning.hidden=true;
    busy=true;message='';draw();
    try {
      if(mutation){
        try{await mutation();}
        catch(e){message=e?.message||'操作未完成，请检查后重试。';}
        if(!message)removing=false;
      }
      try {info=await call('hookPreview');}
      catch(e){info=null;message=message||e?.message||'检查防护状态失败。';}
      if(info?.ready||mutation&&!message&&!info?.installed)expanded=false;
      if(mutation||scroll||info?.installed)await refresh();
    }finally{
      busy=false;draw();changed();
      if(scroll||message)focusSetup();
    }
  }
  async function apply(install){
    const request={install,digest:info.digest,consent:true};
    await inspect(()=>call('hookApply',request),true);
  }
  async function trust(){
    const request={action:'trust-this-command',command:info.command,reviewId:info.review.id,consent:true};
    await inspect(()=>call('hookAuthorize',request),true);
  }
  function open(){
    expanded=true;removing=false;draw();focusSetup();
  }
  draw();
  return {
    panel,ready,open,init:()=>inspect(),
    update(selected,already=false){
      if(selected===wanted&&force===already)return;
      wanted=selected;force=already;
      if(!selected){expanded=false;removing=false;}
      draw();
    },
    requireReady(){
      if(ready())return;
      open();
      throw new Error(busy?'正在核对防护，请稍候。':info?.review?'请先核对并信任守卫命令，再保存规则。':
        info?.installed?info.reason:'请先确认接入 Codex 防护并审核命令。仅告警可取消勾选后保存。');
    }
  };
}
