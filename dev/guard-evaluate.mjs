// Run the shipped pipeline on public holdout replies only. Never contact a provider.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {score,library,built,detectorVersion} from '../codex-model-guard/backend/engine.mjs';
import {parseNumbers} from '../codex-model-guard/backend/vendor/dubias.mjs';
import {evaluate} from '../codex-model-guard/shared/rules.mjs';

const source='https://github.com/Ikaleio/dubias/blob/a83878c97a1f4a99168e02ad1b4f760ea99dde1e/holdout/samples.jsonl';
const blob=fs.readFileSync(process.argv[2]||'work/dubias-20261231/holdout.jsonl');
assert.equal(createHash('sha256').update(blob).digest('hex'),'0fa2d267919ba02e133805244aa25657be4203838ee2a744ae1b8915a2e464af');
const data=blob.toString().trim().split('\n').map(s=>JSON.parse(s));
const groups=new Map();
for(const row of data){
  if(row.status!=='accepted'||!library.some(x=>x.id===row.model))continue;
  const {model,group_id:group,challenge_id:challenge}=row, key=model+'/'+group;
  if(!groups.has(key))groups.set(key,{model,group,round:new Map()});
  const map=groups.get(key).round;
  if(map.has(challenge)&&map.get(challenge).attempt<=row.attempt)continue;
  map.set(challenge,row);
}
const summary=[];
const start=performance.now();
for(const {model,group,round} of groups.values()){
  if(round.size!==3)continue;
  const samples=[...round.values()].sort((a,b)=>a.challenge_id.localeCompare(b.challenge_id));
  const outputs=samples.map(({text,expected_count})=>({text:parseNumbers(text).join(' '),expected_count}));
  const result=score(outputs,model);
  const {status,scored,confidence,expectedProbability,expectedRank,candidate}=result;
  const hit=rule=>evaluate({rule,expected:model,floor:75,required:1},result).hit;
  summary.push({model,group,status,scored,confidence,expectedProbability,expectedRank,candidate,expectedHit:hit('expected'),topHit:hit('top')});
}
const usable=summary.filter(x=>x.scored);
const results={source,detectorVersion,built,items:data.length,groups:summary.length,models:new Set(summary.map(s=>s.model)).size,
  recognized:usable.length,first:usable.filter(x=>x.expectedRank===1).length,inTop3:usable.filter(x=>x.expectedRank<=3).length,
  warningsAt75:usable.filter(x=>x.expectedHit).length,lowWinnersAt75:usable.filter(x=>x.topHit).length,
  replay:summary.filter(x=>x.status==='replay').length};
console.log(results,Math.round(performance.now()-start)+' ms');
console.log(summary.filter(x=>/^gpt-(6\.[23]-astra|5\.5)$/.test(x.model)).map(e=>[e.model,e.group,e.status,e.candidate,e.confidence?.toFixed(3),e.expectedProbability?.toFixed(3)]));
if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify({results,summary},null,2)+'\n');
assert(usable.length>100);
assert(usable.every(x=>Number.isFinite(x.expectedProbability)&&Number.isFinite(x.confidence)));
assert(summary.filter(x=>!x.scored).every(x=>!x.expectedHit&&!x.topHit));
// Store a cumulative distribution of single rounds. No usernames, prompts,
// model IDs, or per-route timings are included in the UI calibration note.
const cdf=key=>{
  const steps=[];let previous=0;
  for(let f=1;f<=1000;f++){
    const hits=usable.filter(r=>r[key]<f/1000).length;
    if(hits!==previous)steps.push([f,hits]);
    previous=hits;
  }
  return steps;
};
const validation={version:detectorVersion,total:summary.length,usable:usable.length,
  models:new Set(usable.map(x=>x.model)).size,expected:cdf('expectedProbability'),top:cdf('confidence')};
if(process.argv.includes('--publish-baseline')){
  fs.writeFileSync('codex-model-guard/shared/validation.mjs',
    '// Aggregate only. Regenerate with dev/guard-evaluate.mjs from the pinned Dubias holdout.\n'+
    'export const validation='+JSON.stringify(validation)+';\n');
}
