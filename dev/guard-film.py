"""Capture the plugin's offline demo in an isolated Chrome context. No provider calls."""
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
target=root/'outputs'/'codex-model-guard-0.0.5-demo.mp4'

with sync_playwright() as pw,tempfile.TemporaryDirectory(dir=lab.LAB) as work:
    browser,ctx,page,errors=lab.session(pw,'light',True,False,ratio=2)
    page.set_viewport_size({'width':430,'height':920})
    app=page.locator('.mg')
    dlg=app.locator('dialog[open]')
    wait=page.wait_for_timeout
    app.get_by_role('button',name='体验演示',exact=True).click()
    dlg.locator('.demoPanel .rank').first.wait_for()
    wait(1600)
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
    def drag(a,b):
        box=dlg.get_by_label('演示可信度下限',exact=True).bounding_box()
        position=lambda v:box['x']+8+(box['width']-16)*(v-1)/99
        y=box['y']+box['height']/2
        page.mouse.move(position(a),y)
        page.mouse.down()
        for i in range(1,31):
            page.mouse.move(position(a+(b-a)*i/30),y)
            wait(24)
        page.mouse.up()
    record.send('Page.startScreencast',{'format':'png','maxWidth':860,'maxHeight':1840,'everyNthFrame':1})
    wait(1200)
    click('重播动效')
    wait(5000)
    drag(50,75)
    wait(1050)
    drag(75,50)
    wait(850)
    click('错配')
    wait(2600)
    click('样本 2')
    wait(450)
    dlg.locator('.sampleReview').scroll_into_view_if_needed()
    wait(1700)
    click('样本 2')
    wait(400)
    dlg.locator('.rankRows').scroll_into_view_if_needed()
    wait(1700)
    dlg.locator('.demoModes').scroll_into_view_if_needed()
    wait(350)
    click('吻合')
    wait(2400)
    click('重放')
    wait(2400)
    record.send('Page.stopScreencast')
    ctx.close()
    browser.close()
    assert not errors and len(frames)>50,(len(frames),len(errors))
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

