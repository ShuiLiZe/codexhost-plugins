import {el,check,input,field,toggle,icon,select,note,productMark,avatar,tabs,present,feedback} from './ui.mjs';
import {modelLabel,variableName,inCodex,protocols,providerProtocols,normalizeBaseUrl} from '../shared/providers.mjs';
import {providerModels,catalogModels} from './models.mjs';
import {agentsPage} from './agents.mjs';
import {healthView} from './health.mjs';

export async function mount(root,api) {
  const shell=el('main','cap');
  const top=el('header','top'), nav=el('nav','tabs'), body=el('div','body');
  nav.setAttribute('aria-label','模型与中转页面');
  const toast=el('div','toast');toast.hidden=true;toast.setAttribute('role','status');
  const file=el('input');file.type='file';file.accept='.json,application/json';file.hidden=true;
  shell.append(top,nav,body,toast,file);root.replaceChildren(shell);
  let providers=[],revision='',current='',tab='providers',draft,editing=false,dirty=false;
  let closed=false,busy=false,timer,blobUrl,dialog,multi,bindings=[],agentId='',agentProvider='',pageEpoch=0;
  const cleanup=()=>{
    if (closed) return;
    closed=true;clearTimeout(timer);if(blobUrl)URL.revokeObjectURL(blobUrl);
    dialog?.close();shell.remove();draft=null;providers=[];
    api.signal?.removeEventListener('abort',cleanup);
  };
  api.signal?.addEventListener('abort',cleanup,{once:true});
  const call=async(method,params={})=>{
    const result=await api.backend.invoke(method,{...params,pageErrors:true});
    if(closed) throw new Error('页面已关闭。');
    if(result?.failure)throw new Error(result.failure);
    return result;
  };
  function say(text,bad=false) {
    if(closed)return;
    const box=dialog?.open?dialog.querySelector('.dialog-status'):toast;
    feedback(box,text,bad);
    clearTimeout(timer);
    if (box===toast)timer=setTimeout(()=>{toast.hidden=true;},5500);
  }
  async function task(run,button) {
    if (closed||busy)return;
    busy=true;
    button?.setAttribute('aria-busy','true');
    try {await run();}
    catch(e){say(e?.message || '操作失败，请重试。',true);}
    finally {busy=false;button?.removeAttribute('aria-busy');}
  }
  function btn(label,symbol,run,cls='',compact=false) {
    const b=el('button',cls+(compact?' compact':''),symbol?icon(symbol):null,compact?null:label);
    b.type='button';b.title=label;b.setAttribute('aria-label',label);
    b.onclick=()=>task(run,b);return b;
  }
  const line=(...parts)=>el('div','line',...parts);
  const actions=(...parts)=>el('div','actions',...parts);
  const head=(title,desc,...rest)=>el('div','section-head',el('div','',el('h3','',title),desc?note(desc):null),...rest);
  const ui={btn,line,actions,head,modal,task,discard,say};
  function modal(title,contents,confirm,run,warning=false,symbol=warning?'warning':'settings',cancelLabel='取消',actionIcon=warning?symbol:'save') {
    dialog?.close();
    const d=el('dialog','cap-dialog sheet'+(warning?' caution':''));dialog=d;
    const msg=el('div','dialog-status feedback');msg.hidden=true;msg.setAttribute('role','alert');
    d.addEventListener('input',()=>{msg.hidden=true;});
    const close=()=>d.close();
    const ok=btn(confirm,actionIcon,async()=>{
      msg.hidden=true;
      if(await run()!==false)close();
    },warning?'critical':'primary');
    const cancel=btn(cancelLabel,null,close);
    const content=el('div','dialog-content sheet-body',contents);
    if(warning)cancel.autofocus=true;
    else if(!matchMedia('(pointer: coarse)').matches) {
      const first=content.querySelector('input:not([type=checkbox]):not([readonly]):not(:disabled)');
      if(first)first.autofocus=true;
    }
    d.append(el('div','line sheet-head',el('span','sheet-icon',icon(symbol)),el('h2','',title),btn('关闭','close',close,'plain',true)),
      content,msg,el('div','actions sheet-actions',cancel,ok));
    d.setAttribute('aria-label',title);
    d.oncancel=e=>{if(busy)e.preventDefault();};
    present(shell,d,()=>{if(dialog===d)dialog=null;});
    return ok;
  }
  function discard(next) {
    if(!dirty)return next();
    modal('放弃未保存的更改？',note('继续后，本页未保存的字段和模型选择将丢失。'),'放弃更改',async()=>{dirty=false;await next();},true);
  }
  function accept(data) {
    providers=data.providers;revision=data.revision;bindings=data.bindings??[];multi=data.multi;
  }
  function choose(id) {
    const p=providers.find(p=>p.id===id)??providers[0];
    current=p?.id??'';editing=!!p;draft=p?structuredClone(p):null;dirty=false;
  }
  async function load(id=current) {
    accept(await call('listProviders'));
    choose(id);
    await render();
  }
  function create() {
    current='';tab='providers';editing=false;dirty=false;
    draft={id:'',name:'',baseUrl:'',models:[],wireApi:'responses',requiresOpenaiAuth:false,enabled:true,defaultModel:'',restrictModels:true};
    renderProviders();body.querySelector('[aria-label="供应商名称"]')?.focus();
  }
  async function go(id,preselect=false) {
    if(id==='agents')agentProvider=preselect?current:'';
    tab=id;choose(current);shell.scrollTop=0;
    return render(id==='config'&&preselect);
  }
  function manageCodex() {agentId='codex';return go('agents');}
  async function render(fromAgent=false,message='') {
    const epoch=++pageEpoch;
    if(tab==='providers')return renderProviders();
    if(tab==='config')return renderConfig(fromAgent);
    chrome();
    const visible=()=>!closed&&epoch===pageEpoch&&tab==='agents';
    agentsPage({body,ui,call,providers,bindings,revision,agentId,visible,message,source:providers.find(p=>p.id===agentProvider),
      selectId:id=>{agentId=id;},mark:value=>{dirty=value;},go,create,
      reload:async text=>{dirty=false;accept(await call('listProviders'));await render(false,text);}})
      .catch(e=>{if(visible()){body.replaceChildren(el('div','panel',note(e.message),btn('重试','refresh',()=>render())));}});
  }
  function chrome() {
    if(!top.childElementCount)top.append(el('div','title',productMark(),el('div','',el('h1','','Agent 模型与中转'),
      note('为每个 Agent 选择可用模型和中转'))),
      actions(btn('导入','upload',()=>discard(()=>{file.value='';file.click();})),
        btn('导出','download',exportData),btn('新增供应商','plus',()=>discard(create),'primary')));
    const buttons=[['providers','供应商','server'],['agents','Agent','bot'],['config','Codex 配置','settings']].map(([id,name,key])=>{
      const item=btn(name,key,async()=>{if(id!==tab)await discard(()=>go(id));},'tab');
      if(id==='config')item.replaceChildren(icon(key),el('span','',el('span','config-prefix','Codex '),'配置'));
      item.setAttribute('aria-pressed',String(id===tab));return item;
    });
    const health=btn('中转状态','test',status,'plain relay-button');
    health.replaceChildren(icon('test'),el('span','','中转状态'));
    tabs(nav,[...buttons,el('span','grow'),health,btn('刷新','refresh',()=>discard(()=>load()),'plain',true)]);
  }
  async function status() {
    const content=el('div','relay-health');
    async function update(){
      const data=await call('getRelayHealth');
      content.replaceChildren(...healthView(data));
      return false;
    }
    modal('本机中转状态',content,'刷新状态',update,false,'test','完成','refresh');
    await update();
  }
  async function exportData() {
    const data=await call('exportProviders');
    if(blobUrl)URL.revokeObjectURL(blobUrl);
    blobUrl=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));
    const anchor=el('a');anchor.href=blobUrl;anchor.download='codex-api-providers.json';anchor.hidden=true;
    shell.append(anchor);anchor.click();anchor.remove();say('已导出供应商配置，文件不含密钥。');
  }
  file.onchange=()=>task(async()=>{
    if (!file.files[0])return;
    if(file.files[0].size>900000)throw new Error('导入文件不能超过 900 KB。');
    let payload;
    try {payload=JSON.parse((await file.files[0].text()).replace(/^\uFEFF/,''));}
    catch {throw new Error('文件不是有效的 JSON。');}
    file.value='';
    const preview=await call('inspectImport',{payload});
    const fields=preview.conflicts.map(id=>[id,select('冲突处理 '+id,[['skip','跳过'],['overwrite','覆盖']],'skip')]);
    modal('导入 '+preview.count+' 家供应商',[
      note('已验证所有记录。遇到同一 ID 时逐项选择。覆盖时仅为相同地址保留已有密钥。'),
      ...fields.map(([id,node])=>field(id,node))],'确认导入',async()=>{
        const choices=Object.fromEntries(fields.map(([id,node])=>[id,node.value]));
        const result=await call('importProviders',{revision,payload,choices});
        accept(result);choose(current);tab='providers';renderProviders();
        dialog.close();dialog=null;say('新增 '+result.added+'，覆盖 '+result.overwritten+'，跳过 '+result.skipped+'。');
      },false,'upload');
  });
  function renderProviders() {
    chrome();
    const side=el('aside','side',line(el('h3','','全部供应商'),el('span','count',String(providers.length))));
    for (const p of providers) {
      const item=btn(p.name,null,()=>discard(()=>{choose(p.id);renderProviders();}),'provider');
      item.setAttribute('aria-pressed',String(p.id===current));
      item.replaceChildren(line(avatar(p.id),el('b','',p.name),el('span','state'+(p.enabled?' on':''),p.enabled?'已启用':'已停用')),
        el('span','url',p.baseUrl),el('span','meta',el('code','',p.extraProtocols?.length?providerProtocols(p).length+' 种协议':p.wireApi),p.models.filter(m=>m.enabled).length+' / '+p.models.length+' 个模型'));
      side.append(item);
    }
    if (!providers.length)side.append(note('尚未添加供应商'));
    side.append(el('div','security',icon('shield'),note('密钥仅保存在宿主机的插件数据目录。导出不含密钥。')));
    const editor=el('section','panel editor');
    const switcher=el('div','provider-switch');
    if (providers.length) {
      const picker=select('切换供应商',[...(!current?[['','正在新增供应商']]:[]),
        ...providers.map(item=>[item.id,item.name+' · '+(item.enabled?'启用':'停用')+' · '+item.models.filter(m=>m.enabled).length+' 个模型'])],current);
      picker.onchange=()=>{
        const selected=picker.value;
        picker.value=current;
        if(selected!==current)task(()=>discard(()=>{choose(selected);renderProviders();}));
      };
      switcher.append(field('切换供应商（'+providers.length+'）',picker));
    }
    body.replaceChildren(el('div','layout',switcher,side,editor));
    if(multi?.dirty)body.prepend(el('section','agent-source',head('Codex 多中转待同步',
      '请核对 Codex 要使用的型号。新增模型需勾选后应用。',
      btn('管理 Codex 模型','arrow',()=>discard(manageCodex)))));
    const activeProvider=side.querySelector('[aria-pressed=true]');
    if (activeProvider&&side.scrollWidth>side.clientWidth) side.scrollLeft=activeProvider.offsetLeft-side.offsetLeft-4;
    if (!draft) {
      editor.append(el('div','empty',el('span','empty-icon',icon('network')),el('h2','','添加第一家供应商'),note('准备好接口地址和 API Key，即可拉取模型并测试连接。'),btn('新增供应商','plus',create,'primary')));
      return;
    }
    const p=draft;
    
    const name=input('供应商名称',p.name,'例如 诺亚云');
    const id=input('供应商 ID',p.id,'例如 noah');
    id.readOnly=editing;id.maxLength=60;id.title='小写字母开头，可使用数字、点、下划线和连字符。';
    const url=input('Base URL',p.baseUrl,'https://api.example.com/v1','url');
    const key=input('API Key','',p.hasApiKey?'••••••••  留空保留原密钥':'输入 API Key','password');
    const clear=check('清除原密钥');
    const wire=select('接口协议',Object.entries(protocols),p.wireApi);
    const saved=providers.find(item=>item.id===current);
    const extras=Object.entries(protocols).map(([id,label])=>{
      const pick=check('其他协议 '+label,p.extraProtocols?.includes(id));
      return {id,pick,row:toggle(label,pick)};
    });
    const extraHelp=note(),impact=el('div','warning');
    const testWire=saved?.extraProtocols?.length?
      select('测试协议',providerProtocols(saved).map(id=>[id,protocols[id]]),saved.wireApi):null;
    const auth=check('requires_openai_auth',p.requiresOpenaiAuth);
    const enabled=check('启用供应商',p.enabled);
    const auto=check('自动补齐 /v1',p.autoV1!==false);
    const codex=check('同步到 Codex',p.codexEnabled!==false);
    const limit=check('限制可用模型',p.restrictModels===true);
    const advanced=el('details','advanced',el('summary','',icon('settings'),'连接选项'),
      el('div','options',toggle('自动补齐 /v1',auto),toggle('加入 Codex 同步范围',codex),toggle('限制可用模型',limit),
        toggle('需要 OpenAI 登录',auth),p.hasApiKey?toggle('清除原密钥',clear):null),
      note(multi?.active?'多中转仅转发已启用的模型。需要 OpenAI 登录的供应商无法加入多中转。':
        '限制可用模型时，Codex 仅能通过本机中转调用已启用的模型。关闭后，直连 Responses 仅同步目录。'));
    const defaultField=el('div','default');
    const status=el('div','test-result');status.hidden=true;status.setAttribute('role','status');
    const modelBox=el('div','model-box');
    const heading=el('h2','',editing?p.name:'新增供应商');
    const dirtyFlag=el('span','pending','未保存');dirtyFlag.hidden=!dirty;
    const help=note();
    const infer=check('发送最小请求');
    const skip=check('跳过模型列表');
    const skipLabel=toggle('跳过模型列表',skip);skipLabel.hidden=true;
    const linked=bindings.filter(b=>b.provider===p.id);
    const affected=rows=>linked.filter(b=>rows.some(m=>b.models.includes(m.id))).map(b=>b.agent).join('、');
    function mark(){dirty=true;dirtyFlag.hidden=false;status.hidden=true;}
    function sync() {
      mark();
      const anthropic=wire.value==='anthropic',responses=wire.value==='responses';
      codex.disabled=anthropic;
      limit.disabled=!responses||!codex.checked;
      if(!responses)limit.checked=wire.value==='chat';
      for(const {id,pick,row} of extras) {
        row.hidden=id===wire.value;
        if(row.hidden)pick.checked=false;
      }
      const selected=extras.filter(entry=>entry.pick.checked).map(entry=>entry.id);
      if(selected.length)p.extraProtocols=selected;
      else delete p.extraProtocols;
      auth.disabled=!responses||!codex.checked||limit.checked||!!selected.length;
      if(auth.disabled)auth.checked=false;
      for(const {pick} of extras)pick.disabled=auth.checked;
      extraHelp.textContent=auth.checked?'需要 OpenAI 登录时只能使用主协议。':
        '只勾选同一地址和密钥支持的协议。同步到 Codex 时，主协议选 Responses 或 Chat Completions。';
      Object.assign(p,{id:id.value,name:name.value,baseUrl:url.value,wireApi:wire.value,
        autoV1:auto.checked,codexEnabled:codex.checked&&!anthropic,restrictModels:responses&&limit.checked,
        enabled:enabled.checked,requiresOpenaiAuth:auth.checked});
      help.textContent=auth.checked?'此选项需要登录及进程变量 '+variableName(id.value)+'，仅用于受信任的 Responses 服务。':
        anthropic?'用于支持 Anthropic Messages 的 Agent，按协议发送 x-api-key。':
        wire.value==='chat'&&codex.checked?'Codex 使用本机 Chat 转换，支持文本和函数工具。':'';
      help.hidden=!help.textContent;
      if(saved&&linked.length) {
        let address;
        try {address=normalizeBaseUrl(url.value,auto.checked);} catch {}
        const reset=address!==saved.baseUrl||wire.value!==saved.wireApi;
        const lost=reset?linked:linked.filter(b=>providerProtocols(saved).includes(b.wireApi)&&!providerProtocols(p).includes(b.wireApi));
        impact.textContent=lost.length?(reset?'更改地址或主协议后，':'关闭协议后，')+
          lost.map(b=>b.agent).join('、')+(reset?' 需要重新接入。':' 的中转将停止转发。'):'';
        impact.hidden=!lost.length;
      }
    }
    editor.oninput=sync;
    const originalDirty=dirty;sync();dirty=originalDirty;dirtyFlag.hidden=!dirty;
    const defaultOptions=()=>{
      const active=p.models.filter(m=>m.enabled);
      if (!active.some(m=>m.id===p.defaultModel))p.defaultModel='';
      const picker=select('默认模型',[['','未指定'],...active.map(m=>[m.id,modelLabel(m)])],p.defaultModel);
      picker.onchange=()=>{p.defaultModel=picker.value;mark();models.render();};
      defaultField.replaceChildren(field('默认模型',picker));
    };
    const models=providerModels(modelBox,p,ui,clearing=>{
      mark();defaultOptions();
      if(clearing) {
        status.hidden=false;status.className='test-result';
        status.textContent='该线路的默认模型已清空。如 Codex 或 Agent 正在使用，请另选默认模型并同步。';
      }
    },affected);
    defaultOptions();
    async function recover() {
      const saved=providers.find(item=>item.id===current);
      const sameRoute=()=>saved&&p===draft&&p.id===saved.id&&wire.value===saved.wireApi&&
        normalizeBaseUrl(url.value,auto.checked)===saved.baseUrl;
      if(!sameRoute())throw new Error('请先还原已保存的接口地址和协议，再恢复模型。');
      const result=await call('listRemovedModels',{id:current,revision});
      if(!sameRoute())throw new Error('线路已更改，请核对后重试。');
      models.recover(result.models);
    }
    async function save(show=true) {
      const values={...p,clearKey:clear.checked};
      if (key.value)values.apiKey=key.value;
      if (clear.checked&&key.value)throw new Error('请取消清除密钥选项或清空新密钥。');
      const r=await call('saveProvider',{revision,edit:editing,provider:values});
      key.value='';accept(r);choose(p.id);renderProviders();
      if(show)say(r.menuWarning??(multi?.dirty?'供应商已保存。请到 Agent 页核对并应用 Codex 模型。':
        '已保存。点「用于 Agent」勾选要使用的模型。'));
    }
    function useForAgents() {
      if(editing&&!dirty)return go('agents',true);
      modal('保存供应商并选择 Agent？',note('先保存当前表单。选择 Agent 并确认接入后，才会写入客户端配置。'),
        '保存并继续',async()=>{await save(false);await go('agents',true);},false,'bot');
    }
    async function pull() {
      if(dirty||!editing)await save(false);
      const {models}=await call('fetchModels',{id:p.id});
      const selected=new Set(draft.models.filter(m=>m.enabled).map(m=>m.id));
      const search=input('搜索模型','','搜索模型 ID','search');
      const rows=el('div','discovery');
      const options=models.map(m=>{
        const node=check(m.id,selected.has(m.id));
        return {m,node,row:toggle(m.id,node)};
      });
      function filter(){for(const {m,row} of options)row.hidden=!m.id.toLowerCase().includes(search.value.toLowerCase());}
      search.oninput=filter;
      rows.append(...options.map(o=>o.row));
      modal('发现 '+models.length+' 个模型',[note('勾选以添加或启用。取消勾选会停用对应条目。只保存在本地的模型保持不变。'),search,
        actions(...[true,false].map(v=>btn(v?'全选可见':'取消可见',null,()=>{for(const o of options)if(!o.row.hidden)o.node.checked=v;},'plain'))),rows],
        '使用所选模型',()=>{
          for(const {m,node} of options) {
            const prior=draft.models.find(x=>x.id===m.id);
            if (prior)prior.enabled=node.checked;
            else if (node.checked)draft.models.push({...m,sort:draft.models.length+1});
          }
          if(!draft.models.some(m=>m.enabled&&m.id===draft.defaultModel))draft.defaultModel=draft.models.find(m=>m.enabled)?.id??'';
          dirty=true;renderProviders();
        },false,'cube');
    }
    async function test() {
      if(dirty||!editing)throw new Error('请先保存供应商，再测试连接。');
      if(infer.checked&&!p.defaultModel)throw new Error('请先选择默认模型并保存。');
      status.hidden=false;status.textContent='正在检查接口…';status.className='test-result';
      try {
        const wireApi=testWire?.value??p.wireApi;
        const result=await call('testConnection',{id:p.id,wireApi,sendRequest:infer.checked,skipDiscovery:skip.checked,model:p.defaultModel});
        status.textContent=(testWire?protocols[wireApi]+' · ':'')+result.summary;status.classList.toggle('bad',!result.ok);
      } catch(e) {status.textContent='未完成连接测试。';throw e;}
    }
    async function duplicate() {
      await discard(async()=>{
        const r=await call('duplicateProvider',{id:current,revision});
        accept(r);choose(r.id);renderProviders();say('已复制供应商及其密钥。副本默认停用。');
      });
    }
    function remove() {
      modal('删除 '+p.name+'？',note('将删除插件中的供应商和密钥。请在 Agent 页核对已接入的型号。'+
        (linked.length?'以下 Agent 的中转将停止转发，请另选线路或解除接入。'+linked.map(b=>b.agent).join('、'):'')),'删除',async()=>{
        accept(await call('deleteProvider',{revision,id:current}));choose('');renderProviders();
        dialog.close();say('供应商已删除。');
      },true,'trash');
    }
    editor.append(line(el('div','heading',editing?avatar(p.id):null,heading,toggle('启用',enabled,true),dirtyFlag),
      actions(btn('用于 Agent','arrow',useForAgents),
        editing?btn('复制','copy',duplicate,'plain'):null,editing?btn('删除','trash',remove,'danger plain'):null)),
      el('div','grid',field('名称',name),field('供应商 ID',id),field('Base URL',url),field('API Key',key),
        field('主协议',wire),defaultField),
      el('div','options',el('span','','其他协议（可选）'),...extras.map(entry=>entry.row)),extraHelp,
      advanced,help,
      ...(linked.length?[note('已关联 '+linked.map(b=>b.agent+' · '+protocols[b.wireApi]).join('、')+'。停用或删除会在保存后停止相应模型的转发。'),impact]:[]),
      el('section','models',head([icon('cube'),'模型目录'],'停用保留设置，删除移出此线路。保存供应商后生效。',
        actions(btn('手动添加','plus',models.add),btn('拉取模型','refresh',pull),
          editing?btn('恢复模型','back',recover):null,models.undo)),modelBox),
      ...(testWire?[field('测试协议',testWire,'test-wire')]:[]),
      status,el('div','footer',el('div','test-options',toggle('发送最小请求（可能计费）',infer),skipLabel),
        actions(btn('测试连接','test',test),btn('保存供应商','save',()=>save(),'primary'))),
      note('拉取前会保存当前表单。模型选择完成后请再次保存。'));
    infer.oninput=e=>{e.stopPropagation();skipLabel.hidden=!infer.checked;};
    skip.oninput=e=>e.stopPropagation();
    if(testWire)testWire.oninput=e=>{e.stopPropagation();status.hidden=true;};
  }
  async function renderConfig(fromAgent=false,mode) {
    chrome();
    const prefs=await call('getSettings');
    const folder=input('Codex Home',prefs.codexHome,prefs.defaultHome);
    let edited=false,catalogEdits=0;
    const mark=()=>{edited=true;dirty=true;};
    const updateDirty=()=>{dirty=edited||catalogEdits>0||folder.value!==prefs.codexHome;};
    folder.oninput=updateDirty;
    const savePath=async()=>{
      await call('saveSettings',{codexHome:folder.value});dirty=false;await renderConfig();say('目录设置已保存。');
    };
    const save=btn('保存路径','save',()=>edited||catalogEdits?discard(savePath):savePath());
    const pathHint=note('核对宿主机目录。留空使用默认路径。');
    const paths=el('section','panel',el('h3','','Codex Home'),pathHint,el('div','path',folder,save));
    body.replaceChildren(paths);
    const conf=await call('getConfig');
    multi=conf.multi;
    const live=providers.filter(inCodex);
    const source=fromAgent&&live.find(p=>p.id===agentProvider);
    const multiple=multi.active||multi.available&&(mode??(fromAgent&&!source?.requiresOpenaiAuth));
    const heading=head(multi.active?'多中转 · 按模型选择':'Codex 线路','当前使用 '+conf.selected+' / '+(conf.model||'默认模型'));
    const routing=el('section','panel routing',heading);
    if(multi.active) {
      folder.disabled=save.hidden=true;
      pathHint.textContent='退出多中转后可更改目录。';
      heading.append(btn('退出多中转','back',()=>preview(true),'plain danger'));
    } else if(multi.available) {
      const modes=el('div','route-modes');
      modes.setAttribute('role','group');modes.setAttribute('aria-label','线路模式');
      for(const [value,title] of [[false,'单一默认线路'],[true,'多中转 · 按模型选择']]) {
        const button=btn(title,null,()=>value!==multiple?discard(()=>renderConfig(false,value)):undefined);
        button.setAttribute('aria-pressed',String(value===multiple));
        modes.append(button);
      }
      heading.append(modes);
    }
    if(multi.reason)routing.append(el('div','warning',multi.reason));
    const defaults=conf.defaults&&note('新会话 · '+(conf.defaults.newThread||'跟随 Agent')+'　委派 · '+(conf.defaults.delegation||'跟随 Agent'));
    let options;
    if(multiple) {
      const legacy=providers.find(p=>p.id===multi.legacy);
      routing.append(el('div','route-summary',
        multi.active?el('strong','','已写入 '+multi.count+' 个中转模型'+(multi.dirty?' · 供应商有变化，待同步':'')):null,
        note('官方模型走原网关，中转模型走各自的供应商。保持当前默认值，使用期间请保持插件启用。'),
        legacy&&!multi.active?note('沿用「'+legacy.name+'」的旧别名，仅保留该供应商已启用的型号。'):null,defaults));
      routing.append(actions(btn('管理 Codex 模型','stack',()=>discard(manageCodex),'primary')));
    } else {
      const target=select('默认供应商',[['keep','保持当前设置'],['openai','官方 OpenAI / ChatGPT'],
        ...live.map(p=>[p.id,p.name])],source?.id??'keep');
      const modelBox=el('div','default');
      const sync=check('同时更新 Host 新会话和委派');
      let pick;
      const update=()=>{
        const p=live.find(p=>p.id===target.value);
        pick=p ? select('Codex 默认模型',[['','请选择模型'],...p.models.filter(m=>m.enabled).map(m=>[m.id,modelLabel(m)])],p.defaultModel) :
          input('Codex 默认模型',target.value==='openai'?conf.official:conf.model,'留空使用官方默认模型');
        pick.disabled=target.value==='keep';
        pick.oninput=mark;
        sync.disabled=pick.disabled;
        if(sync.disabled)sync.checked=false;
        modelBox.replaceChildren(field('默认模型',pick));
      };
      sync.onchange=mark;
      target.onchange=()=>{mark();update();};
      update();
      routing.append(el('div','grid',field('默认供应商',target),modelBox));
      if(defaults)routing.append(el('div','pref-summary',toggle('同时更新 Host 新会话和委派',sync),defaults));
      options=()=>({target:target.value,model:pick.value,syncHost:sync.checked,preferenceRevision:conf.preferenceRevision});
    }
    const box=el('div','catalog-list'),pending=el('span','pending');
    let catalogRevision=null,changes=()=>[];
    async function preview(detach=false) {
      if(folder.value!==prefs.codexHome)throw new Error('请先保存新路径。');
      const plan=await call('getConfigPreview',detach?{revision,multi:'detach'}:
        {revision,...options(),catalogChanges:changes(),catalogRevision});
      const blocks=[];
      for(const [file,text] of [[plan.config,plan.diff],[plan.catalog,plan.modelsDiff]]) {
        blocks.push(el('strong','filename',file),el('pre','diff',...(text||'无变化').split('\n').map(l=>el('span',l[0]==='+'?'added':l[0]==='-'?'removed':'',l+'\n'))));
      }
      const action=modal(detach?'退出多中转？':'确认配置差异',[
        note(detach?'还原首次启用前的网关和目录。请先结束使用中转模型的任务。写入前会自动备份。':
          '请核对路径、默认值和目录变动。写入前会自动备份。'),
        plan.hostFile?el('code','filename',plan.hostFile):null,
        ...plan.warnings.map(w=>el('div','warning',w)),...blocks],
        plan.changed?detach?'退出并恢复原网关':'备份并写入':'没有可写入的变化',async()=>{
          const result=await call('applyConfig',{token:plan.token});dirty=false;await renderConfig();
          dialog.close();dialog=null;restart(detach?'已退出多中转并恢复原网关。':'已备份并写入。',result.menuWarning);
        });
      action.disabled=!plan.changed;
      action.closest('dialog').classList.add('config-preview');
    }
    function restart(text,warning) {
      shell.scrollTop=0;
      body.prepend(el('div','success',icon('save'),text+(warning??'请在任务结束后重启 CodexHost，再刷新 Agent。')));
    }
    const restore=()=>{
      modal('恢复上一版？',[
        note('恢复上次写入的文件。首次新建的文件会移除，现状会另作备份。供应商库保持不变。'),
        dirty?el('div','warning','恢复后会放弃尚未保存的更改。'):null,
        note(conf.backup.files.join('、'))],'恢复上一版',async()=>{
          const result=await call('restoreBackup',{time:conf.backup.time});dirty=false;await renderConfig();
          dialog.close();dialog=null;restart('已恢复。',result.menuWarning);
        },true,'back');
    };
    const backup=btn('恢复上一版','back',restore);backup.disabled=!conf.backup;
    const review=btn('预览配置差异','arrow',preview,'primary');
    const catalog=el('section','panel',head('Codex 模型目录','直连时仅修改本机目录，无法阻止外部调用。',pending),
      box,el('div','footer',note('同步 '+live.length+' 家供应商。不会修改源缓存和账号。'),review));
    body.replaceChildren(
      routing,catalog,
      paths,el('section','panel',head('备份与恢复',conf.backup?'最近备份  '+new Date(conf.backup.time).toLocaleString():'此目录暂无备份。',backup),
        el('div','file-list',el('code','',conf.config),el('code','',conf.catalog))));
    if(multiple){catalog.remove();return;}
    box.append(note('正在核对模型来源…'));
    try {
      const view=await call('getCatalog');
      if(view.strict) {
        catalog.replaceChildren(head('中转模型','在 Agent 页勾选或删除此线路的模型。',
          actions(btn('管理 Codex 模型','stack',()=>discard(manageCodex)),review)));
        return;
      }
      catalogRevision=view.revision;
      changes=catalogModels(box,view.items,ui,count=>{
        catalogEdits=count;updateDirty();pending.textContent=count?count+' 项待写入':'';
      });
    } catch(e){box.replaceChildren(el('div','warning',e.message));}
  }
  async function start() {
    body.replaceChildren(note('正在读取供应商…'));
    try {await load();}
    catch(e) {
      if(!closed)body.replaceChildren(el('div','panel',note(e.message||'读取供应商失败。'),btn('重试','refresh',start)));
    }
  }
  await task(start);
  return cleanup;
}

