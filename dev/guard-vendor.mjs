// Rebuild from a verified Dubias checkout (bare Git directory or .git directory).
// npm install --prefix work/builder-05 --ignore-scripts --save-exact lmfpd-sdk@0.4.0 lmfpd-data@0.0.1798712267501 fzstd@0.1.1 esbuild@0.28.2
import {readFileSync as read,writeFileSync as write,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
const require=createRequire(new URL('../work/builder-05/package.json',import.meta.url));
const {buildSync}=require('esbuild');
const src='work/builder-05/node_modules/', out='codex-model-guard/backend/vendor/';
const release='a83878c97a1f4a99168e02ad1b4f760ea99dde1e';
const dir='work/builder-05/upstream';
const sha=x=>createHash('sha256').update(x).digest('hex');
const upstream=f=>execFileSync('git',['--git-dir='+path.resolve(process.argv[2]||'work/webtree'),'show',release+':'+f],
  {maxBuffer:2048*1024,windowsHide:true});
mkdirSync(dir,{recursive:true});mkdirSync(out,{recursive:true});
if(require('esbuild').version!=='0.28.2')throw Error('unexpected esbuild version');
for(const [name,version] of [['lmfpd-sdk','0.4.0'],['lmfpd-data','0.0.1798712267501'],['fzstd','0.1.1']]){
  if(JSON.parse(read(src+name+'/package.json')).version!==version)throw new Error('unexpected '+name);
  write(out+name+'-LICENSE.txt',read(src+name+'/LICENSE'));
}
const license=upstream('LICENSE');
if(sha(license)!=='238afb57e498990742f84b9ce6167b4e256ac06104a9938ce953bc41c14bea51')throw Error('license mismatch');
write(out+'dubias-LICENSE.txt',license);
const palette=upstream('data/fingerprint_palette.json');
if(JSON.parse(palette).schema!=='fingerprint-palette-v1')throw Error('invalid palette data');
write(out+'fingerprint_palette.json',palette);
for(const f of ['shared-detector.ts','replay.ts','fingerprint-core.js','challenge-browser.js','positional.ts','palette.ts',
  'rerank.ts','rerank-wasm.ts','detector-codec.ts'])write(dir+'/'+f,upstream('shared/'+f));
// Use only the OpenAI-compatible request builder from the published SDK. The
// ranking, challenge and replay code are the same source as the upstream Web UI.
let sdk=read(src+'lmfpd-sdk/index.js','utf8').split('\nexport {\n  DEFAULT_DATA_URLS,')[0];
if(!sdk.endsWith('\n}') || sdk.includes('\nexport {'))throw Error('unexpected SDK structure');
sdk=sdk.slice(0,sdk.indexOf('var canonicalSample ='))+sdk.slice(sdk.indexOf('function generateChallenges2('));
write(dir+'/request.js',sdk+'\nexport {buildRequest};');
const entry=[
  "export {buildRequest} from './request.js';",
  "export {decompress} from 'fzstd';",
  "export {decodeDetector} from './detector-codec.ts';",
  "export {analyzeSharedOutputs,supportsSharedDetector} from './shared-detector.ts';",
  "export {exactReplay} from './replay.ts';",
  "export {paletteCells,paletteCoordinates} from './palette.ts';",
  "export {parseNumbers} from './fingerprint-core.js';",
  "export {generateChallenges} from './challenge-browser.js';"
].join('\n');
const result=buildSync({stdin:{contents:entry,sourcefile:'entry.mjs',resolveDir:path.resolve(dir)},
  banner:{js:'// Ikaleio/dubias '+release+'. MIT. See dubias-LICENSE.txt.'},
  bundle:true,write:false,platform:'node',format:'esm',target:'node22',treeShaking:true,legalComments:'inline'});
const js=result.outputFiles[0].text;
if(!js.includes('function detectReplay(')||js.includes('fetch(')||js.includes('apiKey: process.env'))throw Error('wrong vendor modules');
const bundle=JSON.parse(read(src+'lmfpd-data/bundle.json'));
const data=Buffer.concat(bundle.files['shared_detector.bin'].parts.map(name=>read(src+'lmfpd-data/chunks/'+name)));
const bytes=require('fzstd').decompress(data);
console.log('data',data.length,sha(data),'unpacked',bytes.length,sha(bytes));
if(sha(bytes)!==bundle.files['shared_detector.bin'].sha256||sha(bytes)!=='b0c1e55c6c35c8679cc2ce88d5804b407b60af3dc7d1fd2934269705dc89eb47')throw Error('unexpected reference data');
const partSize=1024*1024;
bundle.parts=[];
for(let i=0;i<data.length;i+=partSize) {
  const name='bank-'+(i/partSize)+'.txt';
  write(out+name,data.subarray(i,i+partSize).toString('base64'));bundle.parts.push(name);
}
write(out+'bank.json',JSON.stringify(bundle,null,2)+'\n');
write(out+'dubias.mjs',js);
console.log('runtime',Buffer.byteLength(js),'SHA256',sha(js));
