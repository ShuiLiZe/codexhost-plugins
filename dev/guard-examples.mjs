// Generate a small local demo from the public MIT holdout. Do not ship request metadata.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {parseNumbers} from '../codex-model-guard/backend/vendor/dubias.mjs';
import {score} from '../codex-model-guard/backend/engine.mjs';
const raw=readFileSync(process.argv[2]||'work/dubias-20261231/holdout.jsonl');
assert.equal(createHash('sha256').update(raw).digest('hex'),'0fa2d267919ba02e133805244aa25657be4203838ee2a744ae1b8915a2e464af');
const records=raw.toString().trim().split('\n').map(l=>JSON.parse(l));
const examples={source:'Ikaleio/dubias a83878c · holdout/samples.jsonl · MIT © 2026 xqy2006',models:{}};
for(const [model,group] of [['gpt-6.3-astra','group-2'],['gemini-4-argon','group-2'],['gpt-5.5','group-1']]) {
  const matches=records.filter(x=>x.model===model&&x.group_id===group&&x.status==='accepted');
  const samples=[1,2,3].map(i=>{
    const row=matches.find(x=>x.challenge_id.startsWith('probe-'+i+'-'));
    return {expected_count:row.expected_count,prompt:row.prompt,text:parseNumbers(row.text).join(' ')};
  });
  const result=score(samples,model);
  assert(result.scored);
  console.log(model,group,result.status,result.candidate,result.confidence,result.expectedProbability);
  examples.models[model]={group,samples};
}
writeFileSync('codex-model-guard/backend/vendor/examples.json',JSON.stringify(examples,null,2)+'\n');
