// Keep only the geometry of brand marks, rendered with Host theme colors.
// No remote SVG, HTML, stylesheet, gradient ID or opaque markup is embedded.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const git=process.argv[2]||'work/webtree';
const revision='a83878c97a1f4a99168e02ad1b4f760ea99dde1e';
const license=readFileSync(process.argv[3]||'work/lobehub-lic-05.txt');
assert.equal(createHash('sha256').update(license).digest('hex'),'add9d7531d1b21646317a8958e38fc727506fa39d24bdecb44154d943c82753a');
const text=execFileSync('git',['--git-dir='+git,'show',revision+':web/src/lib/brand-logos.ts'],{encoding:'utf8',windowsHide:true});
const names=['claude','deepseek','gemini','glm','gpt','grok','hunyuan','kimi','mimo','muse','qwen','step'];
const found={};
for(const [,name,svg] of text.matchAll(/^\s{2}(\w+): '(.+)',?$/gm)){
  const paths=[...new Set([...svg.matchAll(/<path d="([^"]+)"/g)].map(x=>x[1]))];
  assert(names.includes(name)&&paths.length&&paths.every(p=>/^[MLHVQCSTAZ0-9e .,\-]+$/i.test(p)));
  found[name]=paths;
}
assert.deepEqual(Object.keys(found).sort(),names);
writeFileSync('codex-model-guard/backend/vendor/lobehub-LICENSE.txt',license);
writeFileSync('codex-model-guard/page/marks.mjs','// Monochrome path data from LobeHub and Dubias. See backend/vendor/*-LICENSE.txt.\nexport const marks='+JSON.stringify(found,null,2)+';\n');
console.log(names.length,'local model marks');

