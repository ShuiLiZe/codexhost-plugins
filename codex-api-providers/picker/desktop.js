// Shared by both picker entries. Desktop is a classic script, so the test checks parity.
// Web and the role editor expose titles, not model IDs.
function rulesFor(settings) {
  const byId=new Map(),byName=new Map();
  const previous=new Map((settings.modelVisibility??[]).map(entry=>[entry.id,entry]));
  const access=new Map((settings.modelAccess??[]).map(entry=>[entry.id,entry]));
  const titles=row=>[row.label,...(row.labels??[])].filter(Boolean);
  const ids=row=>[row.id,...(row.ids??[])];
  for(const id of new Set([...previous.keys(),...access.keys()])) {
    const old=previous.get(id),active=access.get(id),name=active?.name??old?.name;
    const hidden=old?.hidden??[],only=active?.only===true;
    const excluded=[...hidden,...(active?.removed??[])];
    if(!only&&!excluded.length)continue;
    const legacy=new Set(hidden.map(row=>row.id));
    const allowed=(active?.allowed??[]).filter(row=>!legacy.has(row.id));
    const keepIds=new Set(allowed.flatMap(ids)),keepTitles=new Set(allowed.flatMap(titles));
    const removedIds=new Set(excluded.flatMap(ids)),owners=new Map();
    for(const row of excluded)for(const label of titles(row)) {
      if(!owners.has(label))owners.set(label,new Set());
      owners.get(label).add(row.id);
    }
    const rule={
      rejectId:key=>!keepIds.has(key)&&(only||removedIds.has(key)),
      rejectTitle:(title,n)=>!keepTitles.has(title)&&(only||owners.get(title)?.size===n)
    };
    byId.set(id,rule);
    if(name)byName.set(name,byName.has(name)?null:rule);
  }
  return {byId,byName};
}

// Without IDs a shared title is removable only if every occurrence is denied.
function rejectedTitles(titles,rule) {
  const counts=new Map();
  for(const title of titles)counts.set(title,(counts.get(title)??0)+1);
  return new Set([...counts.keys()].filter(title=>rule.rejectTitle(title,counts.get(title))));
}

// Host keyboard and favorite handlers can still activate a cached button.
function guardClicks(menu,blocked) {
  function capture(event) {
    if(event.composedPath().some(blocked)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  menu.addEventListener('click',capture,true);
  return ()=>menu.removeEventListener('click',capture,true);
}

// Watch only direct portal children. In particular, never observe a conversation subtree.
function watchPortal(parent,watch) {
  const open=new Map();
  function add(node) {
    if(!(node instanceof HTMLElement)||!node.isConnected||open.has(node))return;
    const dispose=watch(node);
    if(dispose)open.set(node,dispose);
  }
  const observer=new MutationObserver(records=>{
    for(const record of records) {
      for(const node of record.removedNodes)if(open.has(node)) {
        open.get(node)();open.delete(node);
      }
      for(const node of record.addedNodes)add(node);
    }
  });
  observer.observe(parent,{childList:true});
  for(const child of parent.children)add(child);
  return ()=>{observer.disconnect();for(const dispose of open.values())dispose();open.clear();};
}

// RoleEditorDrawer and SelectField portal into the same container. SelectField has
// no aria-controls, so require the linked field labels and a matching checked row.
function watchRoleMenu(api,menu,rules) {
  if(!menu.matches('[role="menu"][data-menu-material]'))return;
  const layers=[...menu.parentElement.children].filter(node=>!node.inert);
  const editors=layers.filter(node=>node.matches('[role="presentation"]'))
    .map(node=>node.querySelector(':scope > [role="dialog"][data-role-editor]')).filter(Boolean);
  if(editors.length!==1||layers.filter(node=>node.matches('[role="menu"][data-menu-material]')).length!==1)return;
  const [agent,trigger]=editors[0].querySelectorAll('label[for] + span > button[id][aria-haspopup="listbox"][title]');
  const label=button=>{
    const field=button.parentElement.previousElementSibling;
    if(field.htmlFor===button.id)return field.textContent;
  };
  if(!trigger||trigger.getAttribute('aria-expanded')!=='true'||label(agent)!=='Harness'||
     !['模型','Model','Modell','Modelo','Modèle','モデル','모델','Модель'].includes(label(trigger)))return;
  let marked=new Set(),visible=[];
  function sync() {
    if(api.signal.aborted||menu.inert)return;
    const rows=[...menu.querySelectorAll(':scope > [role="presentation"] > div > button[role="menuitem"]')];
    const selected=rows.filter(button=>button.querySelector(':scope > svg'));
    const title=button=>button.firstElementChild?.textContent;
    const rule=agent.isConnected&&trigger.isConnected&&trigger.getAttribute('aria-expanded')==='true'&&
      selected.length===1&&title(selected[0])===trigger.title&&rules.get(agent.title);
    // Row zero is always "Default", even when a model has that exact name.
    const models=rows.slice(1);
    const denied=rule&&rejectedTitles(models.map(title),rule);
    const next=new Set(models.filter(row=>denied&&denied.has(title(row))).map(row=>row.parentElement));
    for(const row of marked)if(!next.has(row))api.dom.unmark(row,'picker-hidden');
    visible=rows.filter(button=>!button.disabled&&!next.has(button.parentElement));
    if(next.has(menu.getRootNode().activeElement?.parentElement))trigger.focus({preventScroll:true});
    for(const row of next)if(!marked.has(row))api.dom.mark(row,'picker-hidden');
    marked=next;
  }
  // Menu's arrow walk includes all enabled buttons, including display:none.
  function navigate(event) {
    if(!marked.size||menu.inert||event.isComposing||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey)return;
    const {key}=event;
    if(!['ArrowDown','ArrowUp','Home','End'].includes(key)||!visible.length)return;
    const index=visible.indexOf(event.target);
    const next=key==='Home'?0:key==='End'?visible.length-1:
      key==='ArrowDown'?(index+1)%visible.length:(Math.max(index,0)+visible.length-1)%visible.length;
    event.preventDefault();event.stopPropagation();
    visible[next].focus();
  }
  const observer=new MutationObserver(sync);
  observer.observe(menu,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','inert']});
  observer.observe(agent,{attributes:true,attributeFilter:['title']});
  observer.observe(trigger,{attributes:true,attributeFilter:['title','aria-expanded']});
  const unguard=guardClicks(menu,node=>marked.has(node));
  menu.addEventListener('keydown',navigate,true);
  trigger.addEventListener('keydown',navigate,true);
  sync();
  return ()=>{
    observer.disconnect();
    unguard();
    menu.removeEventListener('keydown',navigate,true);
    trigger.removeEventListener('keydown',navigate,true);
    if(!api.signal.aborted)for(const row of marked)api.dom.unmark(row,'picker-hidden');
  };
}
// End shared picker helpers.

// Classic Desktop entry. Each composer has its own Agent control and model popover.
define({
  activate(api) {
    const selector='[role="menu"][popover][data-codexhost-model-scrollable][id$="-model-submenu"]';
    const open=new Map(),notices=new WeakMap();
    let rules,stopRoles,initial=true;
    function watchRoles(host,labels) {
      if(!host.matches('[data-codexhost-desktop-surface-host="roles"]'))return;
      const portal=host.shadowRoot?.lastElementChild;
      if(!portal?.matches('div'))return;
      // Each role surface has a separate shadow root.
      const style=document.createElement('style');
      style.textContent='[data-cx-codex-api-providers-picker-hidden]{display:none!important}';
      api.dom.mount(style,portal);
      const stop=watchPortal(portal,node=>watchRoleMenu(api,node,labels));
      return ()=>{stop();style.remove();};
    }

    function agentId(icon) {
      const key=icon.dataset.agent;
      if(!key?.startsWith('['))return key;
      // A role's icon key is [harnessId, roleSlug, avatar, ...].
      try {return JSON.parse(key)[0];}catch {return undefined;}
    }
    function watch(menu) {
      if(open.has(menu))return;
      const composer=menu.id.slice(0,-'-model-submenu'.length);
      const icons=document.querySelectorAll('[data-codexhost-agent-control="'+CSS.escape(composer)+'"] button[aria-haspopup="menu"] > span[data-agent]');
      if(icons.length!==1)return;
      const icon=icons[0];
      let marked=new Set(),visible=[];
      function sync() {
        if(api.signal.aborted)return;
        const rule=icon.isConnected&&rules.get(agentId(icon));
        const next=new Set();
        visible=[];
        for(const button of menu.querySelectorAll(':scope > [data-codexhost-model-row] > button[role="menuitemradio"][data-model-id]')) {
          const row=button.parentElement;
          if(rule&&rule.rejectId(button.dataset.modelId.split('\u001f')[0]))next.add(row);
          else if(!row.hidden)visible.push(button);
        }
        for(const row of marked)if(!next.has(row))api.dom.unmark(row,'picker-hidden');
        if(next.has(document.activeElement?.parentElement))
          (menu.querySelector('input[type="search"]:not([hidden])')??visible.find(item=>!item.disabled)??icon.parentElement)?.focus();
        for(const row of next)if(!marked.has(row))api.dom.mark(row,'picker-hidden');
        marked=next;
        const empty=!visible.length&&[...marked].some(row=>!row.hidden);
        let note=notices.get(menu);
        if(!note&&empty) {
          note=document.createElement('div');
          note.className='cap-picker-empty';
          note.setAttribute('role','status');
          notices.set(menu,note);
        }
        if(empty) {
          const message=menu.querySelector('input[type="search"]')?.value.trim()
            ?'没有匹配的模型。':'当前没有可选的模型，请刷新模型列表。';
          if(note.textContent!==message)note.textContent=message;
        }
        if(empty&&!note.isConnected)api.dom.mount(note,menu);
        else if(!empty)note?.remove();
      }
      function navigate(event) {
        if(!marked.size||event.isComposing||event.defaultPrevented)return;
        const direction=event.key==='ArrowUp'?-1:event.key==='ArrowDown'?1:0;
        if(!direction)return;
        const options=visible.filter(button=>!button.disabled);
        if(!options.length)return;
        const index=options.indexOf(event.target);
        event.preventDefault();event.stopPropagation();
        const start=index<0&&direction<0?0:index;
        options[(start+direction+options.length)%options.length].focus();
      }
      const observer=new MutationObserver(sync);
      observer.observe(menu,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-model-id']});
      observer.observe(icon,{attributes:true,attributeFilter:['data-agent']});
      const unguard=guardClicks(menu,node=>marked.has(node));
      menu.addEventListener('keydown',navigate,true);
      open.set(menu,()=>{
        observer.disconnect();
        unguard();
        menu.removeEventListener('keydown',navigate,true);
        notices.get(menu)?.remove();
        if(!api.signal.aborted)for(const row of marked)api.dom.unmark(row,'picker-hidden');
        open.delete(menu);
      });
      sync();
    }
    function toggle(event) {
      const menu=event.target;
      if(!menu.matches(selector))return;
      if(event.newState==='open')watch(menu);
      else open.get(menu)?.();
    }
    function clear() {
      stopRoles?.();
      stopRoles=undefined;
      document.removeEventListener('beforetoggle',toggle,true);
      for(const dispose of open.values())dispose();
    }
    function update(settings) {
      initial=false;
      clear();
      const {byId,byName}=rulesFor(settings);
      rules=byId;
      if(!rules.size)return;
      if(byName.size)stopRoles=watchPortal(document.body,node=>watchRoles(node,byName));
      if(!HTMLElement.prototype.showPopover)return;
      document.addEventListener('beforetoggle',toggle,true);
      for(const menu of document.querySelectorAll(selector+':popover-open'))watch(menu);
    }
    const off=api.storage.onChange(update);
    api.storage.get().then(settings=>{if(initial&&!api.signal.aborted)update(settings);},()=>{});
    return ()=>{initial=false;off();clear();};
  }
});
