// Isolated, non-billable consent tests. No user profile or real model is used.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile,writeFile,appendFile,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {start} from '../codex-model-guard/backend/index.mjs';
import {native,locate} from '../codex-model-guard/backend/native.mjs';
import {agents} from '../codex-model-guard/backend/agents.mjs';
import {approvalReceipt,isOnlyApproval,withdrawApproval} from '../codex-model-guard/backend/approval.mjs';
import {transactions,hash} from '../codex-model-guard/backend/files.mjs';
import {fixture} from './fixture.mjs';

const get=f=>readFile(f,'utf8');
const setup=async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'guard reviewed-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const home=path.join(root,'home'),dir=path.join(root,'data');
  await mkdir(home);await mkdir(dir);
  return {root,home,dir,config:path.join(home,'config.toml'),script:path.join(dir,'prompt-guard.mjs'),
    hook:path.join(home,'hooks.json'),auth:path.join(home,'auth.json')};
};
async function launch(t,dir,client) {
  const m={};
  const stop=await start({dataDir:dir,handle:(k,f)=>m[k]=f},{client});
  t.after(stop);
  const set=async install=>m.hookApply({install,digest:(await m.hookPreview()).digest,consent:true});
  const trust=(p,extra={})=>m.hookAuthorize({consent:true,reviewId:p.review?.id,command:p.command,action:'trust-this-command',...extra});
  return {m,set,trust,stop};
}
const sha='sha256:'+'7'.repeat(64);
const json=JSON.stringify;
const addition=(key)=>'[hooks.state]\n\n[hooks.state.'+json(key)+']\ntrusted_hash = '+json(sha)+'\n';
const initial='model = "test-id" # keep\n[projects.keep]\ntrust_level = "trusted"\n';
async function fake(t) {
  const dirs=await setup(t);
  const {dir,home,config,hook}=dirs;
  await writeFile(config,initial);
  const flags={ready:false,ok:true,enabled:true,hash:sha,writes:0,source:'user'};
  const hkey=hook+':user_prompt_submit:0:0';
  const client={
    home:async()=>home,close(){},
    hooks:async()=>[{
      eventName:'userPromptSubmit',handlerType:'command',source:flags.source,sourcePath:hook,async:false,timeoutSec:4,
      key:hkey,currentHash:flags.hash,enabled:flags.enabled,trustStatus:flags.ready?'trusted':'untrusted',
      command:JSON.parse(await get(hook)).hooks.UserPromptSubmit[0].hooks[0].command
    }],
    approveHook:async(file,h,verify)=>{
      assert.equal(file,config);assert.equal(h.key,hkey);
      await verify();flags.writes++;
      await appendFile(file,addition(h.key));
      flags.ready=flags.ok;
    }
  };
  const api=await launch(t,dir,client);await api.set(true);
  return {...api,...dirs,flags,hkey};
}
test('The page can review only its own exact live Codex command with a fresh, single-use confirmation',async t=>{
  const {m,flags,config,trust,set,script}=await fake(t);
  const p=await m.hookPreview();
  assert.equal(p.state,'review');assert(p.review.id);
  assert(!JSON.stringify(p).includes('projects.keep'));assert(!JSON.stringify(await m.status()).includes(p.review.id));
  await assert.rejects(trust(p,{consent:false}),/审核/);
  await assert.rejects(trust(p,{action:'other'}),/审核/);
  await assert.rejects(trust(p,{command:'other'}),/改变/);
  await assert.rejects(trust(p),/过期/);
  const q=await m.hookPreview();flags.hash='sha256:'+'a'.repeat(64);
  await assert.rejects(trust(q),/改变/);
  flags.hash=sha;flags.enabled=false;
  assert(!(await m.hookPreview()).review);
  flags.enabled=true;flags.source='project';
  assert(!(await m.hookPreview()).review);
  flags.source='user';
  const r=await m.hookPreview();
  await appendFile(config,'# somebody edited\n');
  await assert.rejects(trust(r),/改变/);
  const before=await get(config);
  const s=await m.hookPreview(),program=await get(script);
  await appendFile(script,'\n');
  await assert.rejects(trust(s),/变动/);
  await writeFile(script,program);
  assert.equal(flags.writes,0);
  await trust(await m.hookPreview());
  assert.equal(flags.writes,1);assert.equal((await m.status()).hook.ready,true);
  assert(!(await m.hookPreview()).review);
  await set(false);
  assert.equal(await get(config),before);
});
test('An unconfirmed native grant is rolled back with the plugin record, without trusting any other entry',async t=>{
  const {m,flags,config,trust,dir}=await fake(t);flags.ok=false;
  const before=await get(path.join(dir,'guard.json'));
  await assert.rejects(trust(await m.hookPreview()),/未确认信任/);
  assert.equal(flags.writes,1);
  assert.equal(await get(config),initial);
  assert.equal(await get(path.join(dir,'guard.json')),before);
  assert(!(await m.hookPreview()).ready);
});
test('One reviewed entry can be removed after subsequent unrelated TOML or hook edits',async t=>{
  const {m,config,trust,set,hook}=await fake(t);
  await trust(await m.hookPreview());
  await appendFile(config,'\n[other]\nkeep = true # preserve\n');
  const other={hooks:[{type:'command',command:'keep-other-hook'}]};
  const value=JSON.parse(await get(hook));value.hooks.UserPromptSubmit.push(other);
  await writeFile(hook,json(value));
  await set(false);
  const text=await get(config);
  assert(text.includes(initial));assert(text.includes('[other]\nkeep = true # preserve'));
  assert(!text.includes('trusted_hash'));assert(!text.includes('hooks.state'));
  assert.deepEqual(JSON.parse(await get(hook)).hooks.UserPromptSubmit,[other]);
});
test('A pending approval journal recovers only its own edit; entries and unrelated configurations are guarded',async t=>{
  const {config,dir}=await setup(t),key='test-home:user_prompt_submit:1:0';
  const receipt=approvalReceipt(initial,{key,currentHash:sha});
  const edited=initial+addition(key);
  assert(isOnlyApproval(initial,edited,receipt));
  assert(!isOnlyApproval(initial,edited+'extra=1\n',receipt));
  assert(!isOnlyApproval(initial,edited+'[other]\nkey=true\n',receipt));
  assert.throws(()=>approvalReceipt(edited,{key,currentHash:sha}));
  assert.throws(()=>withdrawApproval(edited.replace(sha,'changed'),receipt));
  const folder=path.join(dir,'history','12345-abcd');
  await mkdir(folder,{recursive:true});
  await writeFile(path.join(folder,'0.bak'),initial);
  await writeFile(path.join(folder,'record.json'),json({scope:'hook-approval',time:12345,
    items:[{file:config,before:hash(initial),approval:receipt}]}));
  await writeFile(config,edited);
  await transactions(dir);
  assert.equal(await get(config),initial);
  assert((await readdir(folder)).includes('cancelled'));
});
test('Real Codex /hooks review from the plugin affects only this hook, preserves previous approvals and survives reload',{timeout:65000},async t=>{
  const {home,dir,config,hook,auth}=await setup(t);
  let binary;
  try{binary=(await locate(dir)).binary;}catch{t.skip('Codex CLI not installed');return;}
  const f=await fixture(home);t.after(f.close);
  const sentinel='other-hook-approval';
  await appendFile(config,'\n# unrelated setting\n[hooks.state."other"]\ntrusted_hash = "'+sentinel+'"\n');
  const existing={hooks:{UserPromptSubmit:[{hooks:[{type:'command',command:'unrelated-command',timeout:4}]}]}};
  await writeFile(hook,json(existing));await writeFile(auth,'{}');
  const before=await get(config);
  const create=()=>agents({dataDir:dir},{codex:native(dir,async()=>({home,binary}))});
  const first=await launch(t,dir,create());
  const p=await first.m.hookPreview();
  assert.equal(p.state,'disconnected');assert(!p.review);
  await first.set(true);
  const view=await first.m.hookPreview();
  assert.equal(view.state,'review');assert(view.review);assert(!json(view).includes('unrelated-command'));
  assert(!json(view).includes(sentinel));assert.equal(await get(config),before);
  await first.trust(view);
  const after=await get(config);assert(after.includes(sentinel));
  assert.equal((await first.m.hookPreview()).ready,true);
  await first.stop();
  const client=create();
  const rows=await client.hooks();
  assert.equal(rows.find(h=>h.command==='unrelated-command').trustStatus,'untrusted');
  assert.equal(rows.find(h=>h.command===view.command).trustStatus,'trusted');
  const next=await launch(t,dir,client);
  assert((await next.m.hookPreview()).ready);
  await next.set(false);
  assert.equal(await get(hook),json(existing));
  assert.equal(await get(config),before);
  assert.equal(await get(auth),'{}');assert.equal(f.requests.length,0);
});
