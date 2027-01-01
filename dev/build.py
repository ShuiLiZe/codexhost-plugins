"""Build a reproducible, manifest-at-root ZIP without including local settings or test state."""
from pathlib import Path
import hashlib
import json
import re
import subprocess
import zipfile

root = Path(__file__).resolve().parents[1]
src = root / "codex-api-providers"
out = root / "outputs"
out.mkdir(exist_ok=True)
manifest = json.loads((src / "manifest.json").read_text("utf8"))
assert manifest["manifestVersion"] == 2 and manifest["id"] == src.name
assert manifest["categories"] == ["tools", "integrations", "workflow"]
assert all(manifest[k][lang].strip() for k in ["name","description","details"] for lang in ["en","zh-CN"])
assert all(manifest[target]["apiVersion"] == 1 for target in ("page","backend","web","desktop"))
assert manifest["web"]["style"] == manifest["desktop"]["style"] == "picker/style.css"
assert 0 < len(manifest["screenshots"]) <= 4
for index, asset in enumerate([manifest["icon"], *manifest["screenshots"]]):
    data = (src / asset).read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    assert len(data) <= (128 if index == 0 else 512) * 1024
files = ["manifest.json","README.md",manifest["icon"],*manifest["screenshots"],manifest["page"]["style"],manifest["web"]["style"],
         "backend/vendor/LICENSE.txt","backend/vendor/yaml-LICENSE.txt","backend/vendor/jsonc-parser-LICENSE.txt"]
for folder in ["page","shared","backend","picker"]:
    for entry in sorted((src / folder).rglob("*.mjs")) + sorted((src / folder).rglob("*.js")):
        subprocess.run(["node","--check",str(entry)],check=True)
        files.append(entry.relative_to(src).as_posix())
        contents = entry.read_text("utf8")
        assert not re.search(r"\beval\s*\(|new\s+Function\b|localStorage|console\.log", contents)
        for relative in re.findall(r"from\s+['\"](\..+?\.mjs)['\"]",contents):
            dep=(entry.parent / relative).resolve()
            assert dep.is_relative_to(src) and dep.is_file()
assert all(manifest[target]["entry"] in files for target in ("page","backend","web"))
assert manifest["desktop"]["script"] in files and manifest["desktop"]["script"].endswith(".js")
assert len(files) == len(set(files))
assert set(files)=={p.relative_to(src).as_posix() for p in src.rglob('*') if p.is_file()}
css = (src / manifest["page"]["style"]).read_text("utf8")
referenced = set(re.findall(r"var\((--[\w-]+)",css))
defined = set(re.findall(r"(--[\w-]+)\s*:",css))
assert not any(name.startswith("--cx-page-") for name in defined)
assert referenced - defined == {
    "--cx-page-"+s for s in ("bg","surface","text","text-muted","border","accent","danger","radius")
}
name = src.name+"-"+manifest["version"]+".zip"
dest = out / name
tmp = out / (name+".tmp")
with zipfile.ZipFile(tmp,"w",compression=zipfile.ZIP_DEFLATED) as z:
    for relative in files:
        f=src / relative
        assert f.is_file() and f.resolve().is_relative_to(src)
        content=f.read_bytes()
        assert b"demo-local-only" not in content
        assert len(content) < 2*1024*1024
        info=zipfile.ZipInfo(relative,(2026,1,1,0,0,0))
        info.create_system=3
        info.external_attr=0o100644<<16
        z.writestr(info,content,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
with zipfile.ZipFile(tmp) as z:
    assert z.testzip() is None and z.namelist()==files
    assert all(z.read(n)==(src/n).read_bytes() for n in files)
    assert json.loads(z.read("manifest.json")) == manifest
assert tmp.stat().st_size <= 64*1024**2
tmp.replace(dest)
print(name, len(files), "files,",dest.stat().st_size,"bytes")
print("SHA256", hashlib.sha256(dest.read_bytes()).hexdigest())

