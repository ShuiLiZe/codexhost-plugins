import test from 'node:test';
import assert from 'node:assert/strict';
import {lab} from './providers-fixture.mjs';
import {agentPaths} from '../codex-api-providers/backend/adapters.mjs';

const access=(l,id)=>l.settings().modelAccess.find(e=>e.id===id);
const selected=(l,id)=>access(l,id).allowed.map(m=>m.id);
const shown=async(l,id)=>(await l.agent(id)).visibility.models.map(m=>m.id);

test('Undo of the first DSH change restores native menu items even against a cached mixed catalog',async t=>{
  const l=await lab(t),id='deepseek-harness';
  const [file]=await agentPaths(id,l.env);
  await l.write(file,'- id: llm-pi-ai\n  config:\n    providers:\n      local:\n        models: [{id: a}, {id: b}]\n');
  await l.save();
  const view=await l.call('getDshModels');
  const extra=view.items.find(m=>m.provider==='lab').id;
  l.catalogs[id]=['local/a','local/b',extra];
  const unbound=await l.agent(id);
  assert.deepEqual(JSON.parse(JSON.stringify(unbound)),unbound);
  const plan=await l.call('previewDshModels',{revision:view.revision,keepIds:['local/a',extra]});
  await l.call('applyDshModels',{token:plan.token});
  assert.deepEqual(await shown(l,id),['local/a',extra]);
  assert.deepEqual(selected(l,id),['local/a',extra]);
  await l.call('restoreDshModels',{time:(await l.call('getDshModels')).backup});
  assert.deepEqual(selected(l,id),['local/a','local/b']);
  assert.deepEqual(access(l,id).removed.map(m=>m.id),[extra]);
  await l.restart();
  assert.deepEqual(await shown(l,id),['local/a','local/b']);
});

test('A catalog-only Agent binding cannot strand a default later selected outside the plugin',async t=>{
  const l=await lab(t),id='pi';
  await l.save();
  await l.apply(l.plan(id,{use:'catalog'}));
  const {refs}=await l.route(id);
  l.catalogs.pi=['one',...refs];
  const prefs=await l.obj(l.prefs);
  prefs.scopes.external.newThread.byHarness.pi.model={id:refs[1]};
  prefs.revision++;
  await l.write(l.prefs,prefs);
  const old=await l.agent(id);
  await assert.rejects(l.call('restoreAgent',{id,time:old.backup}),/更换/);
  assert.deepEqual((await l.agent(id)).defaults,old.defaults);
  const plan=await l.plan(id,{use:'catalog',models:['alpha']});
  assert(plan.diff.some(row=>row.includes('新会话')&&row.includes('跟随 Agent')));
  await l.apply(plan);
  assert.deepEqual(await shown(l,id),['one',refs[0]]);
  assert.deepEqual((await l.obj(l.prefs)).scopes.external.newThread.byHarness.pi,{permissionModeId:'ask'});
  await l.apply(l.plan(id,{mode:'detach'}));
  assert.deepEqual(await shown(l,id),['one']);
  assert.deepEqual(selected(l,id),[]);
  await l.call('restoreAgent',{id,time:(await l.agent(id)).backup});
  assert.deepEqual(await shown(l,id),['one',refs[0]]);
});

