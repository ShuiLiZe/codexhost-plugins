"""Package the checked-in runtime. Run python dev/guard-build.py from this workspace."""
import base64
import hashlib
import json
import pathlib
import re
import subprocess
import zipfile
root=pathlib.Path(__file__).resolve().parents[1]
src=root/'codex-model-guard'
m=json.loads((src/'manifest.json').read_text('utf-8'))
assert m['manifestVersion']==2 and m['id']==src.name
assert all(m[k][lang].strip() for k in ('details','name','description') for lang in ('en','zh-CN'))
assert m['categories']==['tools','integrations','workflow']
assert not set(m).intersection(['web','desktop','widget'])
assert m['page']['apiVersion']==1 and m['backend']['apiVersion']==1
assert len(m['screenshots']) in range(1,5)
files=['manifest.json','README.md',m['icon'],*m['screenshots'],m['page']['style']]
for i,asset in enumerate([m['icon'],*m['screenshots']]):
    data=(src/asset).read_bytes()
    assert data.startswith(b'\x89PNG\r\n\x1a\n') and len(data)<=(512 if i else 128)*1024
css=(src/m['page']['style']).read_text('utf-8')
referenced=set(re.findall(r'var\((--[\w-]+)',css))
defined=set(re.findall(r'(--[\w-]+)\s*:',css))
assert not any(name.startswith('--cx-page-') for name in defined)
assert referenced-defined=={'--cx-page-'+s for s in ('bg','surface','text','text-muted','border','accent','danger','radius')}
lib=src/'backend/vendor'
files+=['backend/vendor/fingerprint_palette.json','backend/vendor/toml-LICENSE.txt']
assert json.loads((lib/'fingerprint_palette.json').read_text('utf-8'))['schema']=='fingerprint-palette-v1'
bank=json.loads((lib/'bank.json').read_text('utf-8'))
packed=b''.join(base64.b64decode((lib/f).read_bytes(),validate=True) for f in bank['parts'])
assert len(bank['models'])==90 and hashlib.sha256(packed).hexdigest()=='3a8864b30f459d09150ea91e56675de155b5aef7862c2a32e26fba02b7aba053'
files+=['backend/vendor/'+name for name in [*bank['parts'],'bank.json','examples.json','lmfpd-sdk-LICENSE.txt','lmfpd-data-LICENSE.txt','dubias-LICENSE.txt','lobehub-LICENSE.txt','fzstd-LICENSE.txt']]
for sub in ('backend','page','shared'):
    for f in sorted((src/sub).rglob('*.mjs')):
        subprocess.run(['node','--check',str(f)],check=True)
        code=f.read_text('utf-8')
        assert not re.search(r'\beval\s*\(|new\s+Function\b|localStorage|console\.log',code)
        files.append(f.relative_to(src).as_posix())
assert set(files)=={p.relative_to(src).as_posix() for p in src.rglob('*') if p.is_file()}
out=root/'outputs'
out.mkdir(exist_ok=True)
dest=out/(m['id']+'-'+m['version']+'.zip')
tmp=dest.with_suffix('.tmp')
with zipfile.ZipFile(tmp,'w') as z:
    for f in files:
        assert (src/f).resolve().is_relative_to(src)
        content=(src/f).read_bytes()
        assert len(content)<=2*1024*1024
        assert b'test-only-model-key' not in content
        info=zipfile.ZipInfo(f,(2026,12,31,0,0,0))
        info.create_system=3
        info.external_attr=0o100644<<16
        z.writestr(info,content,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
with zipfile.ZipFile(tmp) as z:
    assert z.namelist()[0]=='manifest.json' and z.testzip() is None
    assert all(z.read(f)==(src/f).read_bytes() for f in files)
assert tmp.stat().st_size<64*1024*1024
tmp.replace(dest)
print(dest.name,len(files),'files,',dest.stat().st_size,'bytes')
print('SHA256',hashlib.sha256(dest.read_bytes()).hexdigest())
