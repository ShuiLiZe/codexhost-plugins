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

// Only replace the Host's verified "(total)" or "(matches / total)" counter.
function countHeader(list,rows) {
  const panel=list.closest('[role="group"]');
  const count=panel?.querySelector(':scope > div > button[aria-label] + span + span');
  if(!count||count.previousElementSibling.textContent!==panel.getAttribute('aria-label'))return;
  const match=count.textContent.trim().match(/^\((\d+)(?:\s*\/\s*(\d+))?\)$/);
  if(match&&Number(match[1])===rows)
    return {count,total:Number(match[2]??match[1]),searching:!!match[2]};
}

function annotation(api,current,parent,className,text) {
  if(current&&current.container.parentElement!==parent) {
    current.dispose();
    current=null;
  }
  if(!parent)return;
  const mount=current??api.dom.mount(parent);
  if(mount&&!current) {
    mount.container.className=className;
    mount.container.setAttribute('role','status');
  }
  if(mount&&mount.container.textContent!==text)mount.container.textContent=text;
  return mount;
}

function agentTitle(controls) {
  const buttons=controls.querySelectorAll('button[data-harness-trigger]');
  if(buttons.length!==1)return;
  const button=buttons[0];
  const role=button.querySelector(':scope > span:last-child')?.textContent;
  if(!role)return button.title;
  const prefix=role+' · ';
  if(button.title.startsWith(prefix))return button.title.slice(prefix.length);
}

// The list lives in a portal. Tie it to the individual composer via aria-controls.
function watchMenu(api,portal,rules,catalogs) {
  const triggers=document.querySelectorAll('button[aria-haspopup="menu"][aria-controls="'+CSS.escape(portal.id)+'"]');
  if(triggers.length!==1)return;
  const trigger=triggers[0],controls=trigger.parentElement?.parentElement;
  if(!controls?.querySelector('[data-harness-trigger]'))return;
  const prefix=portal.id.slice(0,-4);
  let list,search,rows=[],marked=new Set(),empty,badge,refresh,replaced;
  const hidden=button=>marked.has(button?.parentElement);
  const first=()=>rows.find(button=>!button.disabled&&!hidden(button));
  function replaceCount(count,text) {
    if(replaced!==count) {
      if(replaced)api.dom.unmark(replaced,'picker-hidden');
      if(count)api.dom.mark(count,'picker-hidden');
      replaced=count;
    }
    badge=annotation(api,badge,count?.parentElement,'cap-picker-count',text);
    const button=count?.nextElementSibling;
    const next=button?.matches('button[aria-label][title]')?button:undefined;
    if(refresh!==next) {
      if(refresh)api.dom.unmark(refresh,'picker-refresh');
      if(next)api.dom.mark(next,'picker-refresh');
      refresh=next;
    }
  }
  function sync() {
    if(api.signal.aborted)return;
    const name=trigger.isConnected&&trigger.getAttribute('aria-controls')===portal.id&&agentTitle(controls);
    const rule=rules.get(name);
    list=rule?portal.querySelector('[role="menu"]#'+CSS.escape(prefix+'models')):null;
    search=list?.closest('[role="group"]')?.querySelector('input[role="searchbox"][aria-controls="'+CSS.escape(list.id)+'"]');
    rows=list?[...list.querySelectorAll(':scope > [role="none"][data-slide-item] > button[role="menuitemradio"][title]')]:[];
    const header=list&&countHeader(list,rows.length);
    const titles=rows.map(row=>row.title);
    // Searching removes unmatched DOM rows. Retain the actual unfiltered list,
    // never count an approved model which this Host hasn't loaded yet.
    if(header?.total===titles.length)catalogs.set(list,{name,titles});
    const cached=catalogs.get(list);
    const full=cached&&cached.name===name&&cached.titles.length===header?.total?cached.titles:null;
    const denied=rule&&rejectedTitles(titles,rule);
    const next=new Set(rows.filter(row=>denied.has(row.title)).map(row=>row.parentElement));
    for(const row of marked)if(!next.has(row))api.dom.unmark(row,'picker-hidden');
    const active=document.activeElement;
    if(next.has(active?.parentElement))
      (search??rows.find(row=>!row.disabled&&!next.has(row.parentElement))??trigger).focus({preventScroll:true});
    for(const row of next)if(!marked.has(row))api.dom.mark(row,'picker-hidden');
    marked=next;
    const matches=rows.length-marked.size;
    const rejected=full&&full!==titles?rejectedTitles(full,rule):denied;
    const total=full?.filter(title=>!rejected.has(title)).length;
    const correct=header&&(marked.size||total<header.total||header.searching&&!full);
    replaceCount(correct?header.count:undefined,
      header?.searching&&full?'('+matches+' / '+total+')':'('+matches+')');
    empty=annotation(api,empty,rows.length&&marked.size===rows.length&&list,
      'cap-picker-empty',search?.value.trim()?'没有匹配的模型。':'当前没有可选的模型，请刷新模型列表。');
  }
  // Host indexes include hidden rows. Moving focus through a visible radio updates
  // its own highlight and keeps the search field ready for further typing.
  function navigate(event) {
    if(!marked.size||event.isComposing||event.defaultPrevented||(event.shiftKey&&event.key==='Tab'))return;
    const target=event.target;
    if(target===trigger) {
      if(event.key==='Tab'&&!search&&hidden(rows.find(row=>row.getAttribute('aria-checked')==='true'))) {
        event.preventDefault();event.stopPropagation();first()?.focus();
      }
      return;
    }
    if(!list.closest('[role="group"]')?.contains(target))return;
    const active=search?rows.find(row=>row.hasAttribute('data-highlighted')):target;
    const direction=event.key==='ArrowUp'?-1:event.key==='ArrowDown'?1:0;
    if(direction) {
      const index=rows.indexOf(active);
      event.preventDefault();event.stopPropagation();
      for(let step=1;step<=rows.length;step++) {
        const base=index<0&&direction<0?0:index;
        const option=rows[(base+step*direction+rows.length)%rows.length];
        if(option.disabled||hidden(option))continue;
        option.focus({preventScroll:true});
        search?.focus({preventScroll:true});
        option.scrollIntoView({block:'nearest'});
        break;
      }
    } else if(target===search&&(event.key==='Enter'||event.key==='Tab')&&(!active||hidden(active))) {
      event.preventDefault();event.stopPropagation();first()?.click();
    }
  }
  const observer=new MutationObserver(sync);
  observer.observe(portal,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['title','id']});
  observer.observe(controls,{childList:true,subtree:true,attributes:true,attributeFilter:['title','aria-controls']});
  const unguard=guardClicks(portal,node=>marked.has(node));
  portal.addEventListener('keydown',navigate,true);
  trigger.addEventListener('keydown',navigate,true);
  sync();
  return ()=>{
    observer.disconnect();
    unguard();
    portal.removeEventListener('keydown',navigate,true);
    trigger.removeEventListener('keydown',navigate,true);
    empty?.dispose();
    if(!api.signal.aborted) {
      replaceCount();
      for(const row of marked)api.dom.unmark(row,'picker-hidden');
    } else badge?.dispose();
  };
}

export function activate(api) {
  let clear,initial=true;
  const catalogs=new WeakMap();
  function update(settings) {
    initial=false;
    clear?.();
    const rules=rulesFor(settings).byName;
    if(!rules.size)return;
    clear=watchPortal(document.body,node=>node.id.endsWith('-menu')
      ?watchMenu(api,node,rules,catalogs):watchRoleMenu(api,node,rules));
  }
  const off=api.storage.onChange(update);
  api.storage.get().then(settings=>{if(initial&&!api.signal.aborted)update(settings);},()=>{});
  return ()=>{initial=false;off();clear?.();};
}
