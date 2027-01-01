// Offline check for every slider step. holdout-scores.json only contains
// scores of the public Dubias a83878c holdout, see dev/guard-evaluate.mjs.
// For a fresh run, pass that script's output JSON as the first argument.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { evaluate, advance, simulate } from '../codex-model-guard/shared/rules.mjs';
import { validation } from '../codex-model-guard/shared/validation.mjs';

const { results, summary } = JSON.parse(readFileSync(process.argv[2] || new URL('./holdout-scores.json',import.meta.url)));
assert.equal(results.detectorVersion, validation.version);
assert.equal(summary.length, validation.total);
assert.equal(summary.filter(r=>r.scored).length, validation.usable);
assert.equal(new Set(summary.filter(r=>r.scored).map(r=>r.model)).size, validation.models);
const presets = new Set([1, 500, 700, 750, 900, 950, 1000]);
let comparisons = 0, sequences = 0;
for (const rule of ['expected', 'top']) {
  const key = rule === 'expected' ? 'expectedProbability' : 'confidence';
  for (let tenths=1; tenths<=1000; tenths++) {
    const fraction = tenths / 1000;
    const floor = tenths / 10;
    const task = {
      id:'offline', model:'lab-gpt-6.3-astra', expected:'gpt-6.3-astra',
      rule, floor, threshold:95, required:1, native:true, agent:'codex',
      scheduled:true, interval:360, strikes:0, autoBlock:true, blocked:false
    };
    let hits=0;
    for (const r of summary) {
      const p=evaluate({...task,expected:r.model},r);
      const shouldHit=!!r.scored && r[key]<fraction;
      assert.equal(p.hit,shouldHit);
      hits+=Number(p.hit);
      comparisons++;
    }
    const preview=(validation[rule].findLast(([min])=>min<=tenths) || [0,0])[1];
    assert.equal(hits,preview,'Incorrect guide count at '+floor+'%');
    if (presets.has(tenths)) console.log(rule, floor+'%', hits+'/'+validation.usable);
    const equal={scored:true,status:'match',confidence:fraction,expectedProbability:fraction};
    const under={...equal,[key]:fraction-Number.EPSILON};
    const over={...equal,[key]:Math.min(1,fraction+Number.EPSILON)};
    assert.equal(advance(task,equal,100,true).blocked,false);
    assert.equal(advance(task,over,100,true).blocked,false);
    assert.equal(advance(task,under,100,true).blocked,true);
    assert.equal(advance(task,under,100,false).blocked,false);
    assert.equal(advance({...task,autoBlock:false},under,100,true).blocked,false);
    for (let required=1;required<=5;required++) {
      const plan={...task,required};
      let current=plan,first=null;
      const events=[];
      const low=Array(required-1).fill(under);
      const probes=[...low,equal,...low,{status:'error'},...low,{...under,replay:{exact:true}},...low,under];
      for (const [idx,x] of probes.entries()) {
        const time=1_000_000+idx*300_000;
        const e={...x,type:'probe',eventId:String(idx),time,id:task.id,model:task.model,expected:task.expected};
        events.unshift(e);
        current=advance(current,e,time,true);
        if (current.blocked && first===null) first=idx;
      }
      assert.equal(first,probes.length-1);
      assert.equal(current.nextAt,0);
      const preview=simulate(plan,events);
      assert.equal(preview.first.eventId,String(first));
      assert.equal(preview.rounds.at(-1).streak,required);
      sequences++;
    }
  }
}
console.log('Verified',comparisons,'public single-round decisions and',sequences,'synthetic history sequences.');
