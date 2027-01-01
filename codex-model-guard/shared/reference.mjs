// Compare a full model family/version, optionally behind a vendor prefix.
// Never match a shorter sibling of an unknown "mini", "pro", etc.
function normalized(value) {
  return String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
}
export function referenceFor(library,id,label='') {
  const key=normalized(id);
  if(!key)return '';
  const matches=value=>library.filter(m=>{
    const full=normalized(m.id);
    return value===full||value.endsWith('-'+full);
  });
  const direct=matches(key);
  const display=matches(normalized(label));
  if(direct.length===1){
    if(display.length===1&&display[0].id!==direct[0].id)return '';
    return direct[0].id;
  }
  // A provider may spell a short alias as "GPT-6 (Astra)" in its picker.
  // A completely opaque alias must stay in blind ranking mode.
  if(display.length===1){
    const full=normalized(display[0].id);
    const shorter=full.slice(0,full.lastIndexOf('-'));
    if(/\d/.test(shorter)&&(key===shorter||key.endsWith('-'+shorter)))return display[0].id;
  }
  return '';
}
