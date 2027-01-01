const paths={
  warning:'M10.3 4.7a2 2 0 0 1 3.4 0l8 13.5a1.8 1.8 0 0 1-1.6 2.7H3.9a1.8 1.8 0 0 1-1.6-2.7ZM12 9v4m0 3.8h.01',
  success:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM8 12l2.7 2.7L16.5 9',
  cube:'m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  prev:'m15 5-7 7 7 7',
  next:'m9 5 7 7-7 7',
  undo:'M3 11h11a6 6 0 0 1 0 12h-4M8 6l-5 5 5 5',
  transfer:'M4 7h16l-4-4M20 17H4l4 4',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  edit:'M4 20l1-5L17 3l4 4-12 12-5 1Zm10-14 4 4',
  terminal:'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3Zm2 5 3 3-3 3m6 0h4',
  server:'M5 3h14q2 0 2 2v4q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Zm0 10h14q2 0 2 2v4q0 2-2 2H5q-2 0-2-2v-4q0-2 2-2ZM7 7h.5M7 17h.5',
  orbit:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM6 11C1 17 1 21 6 20c6-1 16-10 16-14 0-3-4-3-9 0',
  cloud:'M7 19h10a5 5 0 0 0 1-10A7 7 0 0 0 5 8a5.6 5.6 0 0 0 2 11Z',
  bot:'M6 7h12q3 0 3 3v7q0 3-3 3H6q-3 0-3-3v-7q0-3 3-3ZM12 7V3H9m-1 9v3m8-3v3',
  branch:'M5 3v12m14-6q0 8-11 9M8 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM22 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  power:'M12 2v9m-5-6a9 9 0 1 0 10 0',
  spark:'M11 3l2.5 6.5L20 12l-6.5 2.5L11 21l-2.5-6.5L2 12l6.5-2.5ZM19 2v5m-2.5-2.5h5',
  key:'M21 8a6 6 0 0 1-8 5.7L6 21H3v-4l6.6-6.7A6 6 0 1 1 21 8ZM16 7h.01',
  link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 1 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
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
    ['top','M31 9Q32 8.5 33 9L55 20Q58 21.5 55 23L33 34Q32 34.5 31 34L9 23Q6 21.5 9 20Z'],
    ['dot','M36 21.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
    ['middle','M10 32.5 30 42.5Q32 43.5 34 42.5L54 32.5'],
    ['base','M10 43.5 30 53.5Q32 54.5 34 53.5L54 43.5']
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

// A stable mark distinguishes routes even when names start with the same letter.
export function avatar(id,agent=false) {
  const i=Array.from(id).reduce((n,c)=>(n*31+c.codePointAt(0))>>>0,0);
  const known=new Map([['codex','terminal'],['pi','orbit'],['deepseek-harness','cloud'],
    ['claude-code','spark'],['github-copilot','branch'],['opencode','cube']]);
  const symbol=agent?known.get(id)||'bot':['server','cloud','orbit','cube','stack','network'][i%6];
  return el('span','avatar tone-'+(i%6),icon(symbol));
}
