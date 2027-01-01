"""Record onboarding in the dedicated lab06. Only test hooks are touched."""
from pathlib import Path
import subprocess
import base64
import tempfile
import json
from playwright.sync_api import sync_playwright
from importlib.machinery import SourceFileLoader
from importlib.util import spec_from_loader,module_from_spec
loader=SourceFileLoader('lab',str(Path(__file__).with_name('guard-browser.py')))
lab=module_from_spec(spec_from_loader(loader.name,loader))
loader.exec_module(lab)
root=lab.BASE
target=root/'outputs'/'codex-model-guard-0.0.6-setup.mp4'

home=lab.LAB/'codex-home'
data=lab.LAB/'host'/'host-extension-data'/'codex-model-guard'
assert lab.LAB.name=='lab06' and lab.LAB.resolve()==lab.LAB.absolute()
assert not (home/'hooks.json').exists()
db=lambda:json.loads((data/'guard.json').read_text('utf8'))
assert not db().get('hook') and db()['tasks'] and all(t.get('native') and t['provider']=='lab' and not t['scheduled'] for t in db()['tasks'])
assert db()['tasks'][0]['required']==2 and db()['tasks'][0]['floor']==30
assert (home/'config.toml').read_bytes()==(lab.LAB/'before-review.toml').read_bytes()
with sync_playwright() as pw,tempfile.TemporaryDirectory(dir=lab.LAB) as work:
    browser,ctx,page,errors=lab.session(pw,'light',True,False,ratio=2)
    page.set_viewport_size({'width':430,'height':920})
    app=page.locator('.mg')
    dlg=app.locator('dialog[open]')
    wait=page.wait_for_timeout
    app.get_by_role('button',name='监测任务',exact=True).click()
    app.get_by_label('切换检测任务',exact=True).select_option(db()['tasks'][0]['id'])
    wait(1250)
    app.locator('.guardBar').scroll_into_view_if_needed()
    wait(500)
    record=ctx.new_cdp_session(page)
    frames=[]
    def snap(event):
        idx=len(frames)
        record.send('Page.screencastFrameAck',{'sessionId':event['sessionId']})
        path='f%04d.png'%idx
        (Path(work)/path).write_bytes(base64.b64decode(event['data']))
        frames.append((path,event['metadata']['timestamp']))
    record.on('Page.screencastFrame',snap)
    def click(name):
        dlg.get_by_role('button',name=name,exact=True).click()
    record.send('Page.startScreencast',{'format':'png','maxWidth':860,'maxHeight':1840,'everyNthFrame':1})
    wait(1550)
    app.get_by_role('button',name='禁用规则',exact=True).tap()
    box=dlg.get_by_role('checkbox',name='触发时自动禁用',exact=True)
    assert box.is_enabled() and not box.is_checked()
    wait(1200)
    dlg.locator('.whyHook summary').tap()
    wait(3200)
    dlg.locator('.whyHook summary').tap()
    wait(650)
    box.tap()
    wait(1500)
    assert 'lab06' in dlg.locator('.reviewCommand').first.inner_text()
    assert not (home/'hooks.json').exists()
    page.screenshot(path=str(lab.LAB/'install06.png'))
    wait(900)
    click('确认接入')
    dlg.get_by_role('button',name='仅信任此命令',exact=True).wait_for(timeout=12500)
    assert 'lab06' in dlg.locator('.reviewCommand').first.inner_text()
    assert (home/'config.toml').read_bytes()==(lab.LAB/'before-review.toml').read_bytes()
    wait(2500)
    page.screenshot(path=str(lab.LAB/'trust06.png'))
    click('仅信任此命令')
    dlg.locator('.hookControls[data-mode="ready"][aria-busy="false"]').wait_for(timeout=14000)
    assert not db()['tasks'][0]['autoBlock']
    wait(1850)
    page.screenshot(path=str(lab.LAB/'rules06.png'))
    click('保存规则')
    dlg.wait_for(state='detached',timeout=12000)
    assert db()['tasks'][0]['autoBlock']
    wait(2400)
    page.screenshot(path=str(lab.LAB/'active06.png'))
    record.send('Page.stopScreencast')
    ctx.close()
    browser.close()
    assert not errors and len(frames)>12,(len(frames),len(errors))
    chunks=[]
    for i,(path,t) in enumerate(frames):
        dt=(frames[i+1][1]-t) if i+1<len(frames) else 1.4
        chunks.append("file '"+path+"'\nduration "+str(max(.008,dt))+"\n")
    chunks.append("file '"+frames[-1][0]+"'\n")
    (Path(work)/'frames.txt').write_text(''.join(chunks),encoding='ascii')
    rendered=Path(work)/'demo.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','concat','-safe','1','-i','frames.txt','-an','-vf','fps=30,scale=860:1840',
        '-c:v','libx264','-preset','medium','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(rendered)],
        cwd=work,check=True)
    details=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(rendered)]))
    assert len(details['streams'])==1 and details['streams'][0]['codec_type']=='video'
    print('verified video',len(frames),'source frames',details['format']['duration'],'seconds',rendered.stat().st_size,'bytes')
    rendered.replace(target)

