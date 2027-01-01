// Offline only. Never invoke a model or use the partial variants to make decisions.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {score,library} from '../codex-model-guard/backend/engine.mjs';
import {parseNumbers} from '../codex-model-guard/backend/vendor/dubias.mjs';
const raw=fs.readFileSync(process.argv[2]||'work/v08/holdout.jsonl');
assert.equal(createHash('sha256').update(raw).digest('hex'),'0fa2d267919ba02e133805244aa25657be4203838ee2a744ae1b8915a2e464af');
const groups=new Map();
for(const row of raw.toString().trim().split('\n').map(s=>JSON.parse(s))){
  if(row.status!=='accepted'||!library.some(x=>x.id===row.model))continue;
  const key=row.model+'/'+row.group_id;
  if(!groups.has(key))groups.set(key,new Map());
  const group=groups.get(key);
  if(!group.has(row.challenge_id)||group.get(row.challenge_id).attempt>row.attempt)group.set(row.challenge_id,row);
}
const totals=[1,2,3].map(n=>({samples:n,groups:0,ranked:0,topMatches:0,valid:0,validMatches:0,weak:0,misleading:0,astra:0}));
for(const map of groups.values()){
  if(map.size!==3)continue;
  const rows=[...map.values()].sort((a,b)=>a.challenge_id.localeCompare(b.challenge_id));
  const model=rows[0].model;
  for(const entry of totals){
    const inputs=rows.map(({text,expected_count},i)=>({text:i<entry.samples?parseNumbers(text).join(' '):'',expected_count}));
    const r=score(inputs,model);
    entry.groups++;
    if(r.candidate)entry.ranked++;
    if(r.candidate===model)entry.topMatches++;
    if(r.scored){
      entry.valid++;
      if(r.candidate===model)entry.validMatches++;
      if(r.expectedProbability<.30)entry.weak++;
      if(r.status==='severe')entry.misleading++;
      if(model==='gpt-6.3-astra')entry.astra++;
    }
  }
}
console.log(JSON.stringify(totals));
assert.equal(totals[2].valid,128);
