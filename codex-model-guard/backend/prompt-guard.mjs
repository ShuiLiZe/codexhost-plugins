// Codex UserPromptSubmit hook. No network, transcript reads or diagnostic output.
// Only a full model ID on the local deny list may block this submission.
import {readFileSync} from 'node:fs';
try {
  const denied=JSON.parse(readFileSync(new URL('./blocked-models.json',import.meta.url),'utf8'));
  let input='';
  process.stdin.setEncoding('utf8');
  for await(const part of process.stdin)input+=part;
  const {model,hook_event_name:event}=JSON.parse(input);
  if(event==='UserPromptSubmit'&&typeof model==='string'&&Array.isArray(denied)&&denied.includes(model))
    process.stdout.write(JSON.stringify({decision:'block',reason:'模型指纹守卫已禁用此模型。请切换模型或在监测任务中复查并恢复。'}));
} catch {
  // Missing or invalid state must never block unrelated work.
}
