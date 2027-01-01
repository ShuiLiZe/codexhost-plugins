const paths={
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
  line.setAttribute('d',paths[key]);svg.append(line);return svg;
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
export const toggle=(txt,node)=>el('label','toggle',node,txt);
export const note=(...content)=>el('p','note',...content);
