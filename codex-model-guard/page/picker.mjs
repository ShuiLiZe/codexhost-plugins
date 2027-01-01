import {el,input,note,icon} from './ui.mjs';

// Searching filters the Host's order. Never enumerate a second Agent's model
// catalogue merely to populate this picker.
export function findItem({label,button,popup,items,select,current}) {
  const search=input(label,'','输入名称或 ID','search');
  const results=el('div','lookupResults');
  const count=note();
  count.setAttribute('role','status');
  function draw(){
    const terms=search.value.toLowerCase().trim().split(/\s+/);
    const rows=items.filter(it=>terms.every(k=>[it.title,it.extra,it.id,it.keywords].join(' ').toLowerCase().includes(k)));
    count.textContent='找到 '+rows.length+' 项';
    results.replaceChildren();
    let group='';
    for(const row of rows){
      if(row.group&&row.group!==group){
        group=row.group;results.append(el('div','taskGroup',el('small','',group)));
      }
      const chosen=row.id===current;
      const b=button(row.title,null,()=>{
        results.closest('dialog')?.close();
        return select(row.id);
      },'lookupItem'+(chosen?' chosen':''));
      b.setAttribute('aria-pressed',String(chosen));
      b.replaceChildren(el('div','',el('b','',row.title),note(row.extra)),icon(chosen?'save':'chevron'));
      results.append(b);
    }
    if(!rows.length)results.append(note('请换个关键词，或清空搜索查看全部。'));
    results.scrollTop=0;
  }
  search.oninput=draw;
  search.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){
      e.preventDefault();
      results.querySelector('button')?.click();
    }
  };
  draw();
  popup(label,el('div','form',el('div','searchBar',icon('search'),search),count,results),null,null,'primary',null,'search');
  if(!globalThis.matchMedia?.('(pointer: coarse)').matches)search.focus({preventScroll:true});
}
