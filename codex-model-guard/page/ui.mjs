const paths={
  warning:'M10.3 4.7a2 2 0 0 1 3.4 0l8 13.5a1.8 1.8 0 0 1-1.6 2.7H3.9a1.8 1.8 0 0 1-1.6-2.7ZM12 9v4m0 3.8h.01',
  success:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12l2.7 2.7L16.5 9',
  cube:'m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  prev:'m15 5-7 7 7 7',
  next:'m9 5 7 7-7 7',
  undo:'M3 11h11a6 6 0 0 1 0 12h-4M8 6l-5 5 5 5',
  transfer:'M4 7h16l-4-4M20 17H4l4 4',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  spark:'M11 3l2.5 6.5L20 12l-6.5 2.5L11 21l-2.5-6.5L2 12l6.5-2.5ZM19 2v5m-2.5-2.5h5',
  chevron:'M9 5l7 7-7 7',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6m0-10v.3',
  tick:'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  history:'M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v5l4 2',
  trend:'M3 17l6-7 5 4 7-9m-6 0h6v6',
  print:'M3 11a9 9 0 0 1 18 0v3M3 17c3-3 2-5 3-8a6.5 6.5 0 0 1 12 2q0 5 2 7M6 20q3-4 3-9a3 3 0 0 1 6 0q0 6 2 9M12 11q0 5-2 10m4-4-1 5',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  play:'M6 4v16l13-8Z',
  stop:'M5 5h14v14H5z',
  file:'M6 3h9l4 4v14H5V3h1m8 0v5h5M9 12h6m-6 4h4',
  edit:'M4 20l1-5L17 3l4 4-12 12-5 1Zm10-14 4 4',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  plus:'M12 5v14M5 12h14',
  upload:'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  download:'M12 3v13m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  stack:'M3 7l9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4',
  settings:'M4 7h5m6 0h5M4 17h10m5 0h1M9 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0m4 10a3 3 0 1 0 6 0 3 3 0 0 0-6 0',
  refresh:'M20 4v6h-6M4 20v-6h6M20 10A8 8 0 0 0 6 6l-2 3M4 14a8 8 0 0 0 14 4l2-3',
  trash:'M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7',
  copy:'M9 9h11v12H9zM15 6V3H4v12h2',
  network:'M12 2v7m0 0L5 14m7-5 7 5M2 14h6v6H2zm14 0h6v6h-6zM9 2h6v5H9z',
  test:'M2 12h5l3-9 4 18 3-9h5',
  save:'M4 12l5 5L20 6',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  close:'M6 6l12 12M18 6 6 18',
  back:'M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v6l3 2',
  shield:'M12 2l8 3v6q0 6-8 11-8-5-8-11V5zM8 11l3 3 5-5',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6'
};
export function icon(key) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const line=document.createElementNS(svg.namespaceURI,'path');
  line.setAttribute('d',paths[key]);svg.dataset.icon=key;svg.append(line);return svg;
}
// The same geometry is used for the install tile and the live header.
export function productMark() {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 64 64');
  svg.setAttribute('aria-hidden','true');
  for(const [part,d] of [
    ['outline','M32 6 53 14V30C53 43 45 51 32 58 19 51 11 43 11 30V14Z'],
    ['arc','M19.5 31C19.5 14 44.5 14 44.5 31V33'],
    ['ring','M21.8 39.5Q25 36 25 31C25 21.5 39 21.5 39 31Q39 36 42.2 39.5'],
    ['print','M27 45Q32 38 32 31C32 36 33 41 37 45']
  ]) {
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('class','emblem-'+part);
    path.setAttribute('d',d);
    path.setAttribute('pathLength','1');
    svg.append(path);
  }
  return el('div','emblem',svg);
}
export function el(tag, cls, ...children) {
  const item=document.createElement(tag);
  if (cls) item.className=cls;
  item.append(...children.flat().filter(v=>v!=null));return item;
}
export function input(label,value='',placeholder='',type='text') {
  const node=el('input');node.type=type;node.value=value;node.placeholder=placeholder;
  node.autocomplete=type==='password'?'new-password':'off';
  node.spellcheck=false;node.autocapitalize='none';node.setAttribute('autocorrect','off');
  if(type==='number')node.inputMode='numeric';
  if(label==='Base URL')node.inputMode='url';
  node.setAttribute('aria-label',label);return node;
}
export function select(label,options,value) {
  const node=el('select');node.setAttribute('aria-label',label);
  for(const [key,txt] of options) {const opt=el('option','',txt);opt.value=key;node.append(opt);}
  node.value=value;return node;
}
export function check(label,value=false) {
  const node=input(label,'','','checkbox');node.checked=value;return node;
}
export const field=(label,node,cls='')=>el('label','field '+cls,el('span','',label),node);
export const toggle=(txt,node,switcher=false)=>el('label',switcher?'toggle switch':'toggle',node,txt);
export const note=(...content)=>el('p','note',...content);

// Each plugin ships its own page. Keep focus, the top layer and keyboard
// dismissal with the browser even when the dialog looks like a phone sheet.
export function present(shell,dialog,dispose) {
  // Interrupt a trailing exit animation when a second dialog replaces it.
  shell.querySelector('dialog:not([open])')?.remove();
  const previous=shell.getRootNode().activeElement;
  dialog.addEventListener('close',()=>{
    dispose();
    dialog.inert=true;
    dialog.setAttribute('aria-hidden','true');
    if(previous?.isConnected&&!shell.querySelector('dialog[open]')&&
      !shell.contains(shell.getRootNode().activeElement))previous.focus({preventScroll:true});
    const animations=dialog.getAnimations?.()??[];
    if(!animations.length)dialog.remove();
    else Promise.allSettled(animations.map(a=>a.finished)).then(()=>dialog.remove());
  },{once:true});
  shell.append(dialog);
  dialog.showModal();
}

export function feedback(box,message,bad) {
  box.classList.toggle('bad',bad);
  box.replaceChildren(icon(bad?'warning':'success'),el('span','',message));
  box.hidden=false;
  box.scrollTop=0;
}

// Keep keyboard focus on the selected tab across a synchronous redraw.
// Only animate explicit navigation, never polling or background updates.
export function tabs(nav,items) {
  const active=nav.querySelector('[aria-pressed=true]');
  const before=active?.getBoundingClientRect();
  const focused=nav.contains(nav.getRootNode().activeElement);
  nav.replaceChildren(...items);
  const current=nav.querySelector('[aria-pressed=true]');
  if(focused)current.focus({preventScroll:true});
  if(!before||active.title===current.title||matchMedia('(prefers-reduced-motion:reduce)').matches)return;
  const after=current.getBoundingClientRect();
  if(!after.width)return;
  current.animate?.([
    {transform:'translateX('+(before.left-after.left)+'px) scaleX('+(before.width/after.width)+')'},
    {transform:'none'}
  ],{duration:220,easing:'cubic-bezier(.2,.75,.25,1)',pseudoElement:'::before'});
}
