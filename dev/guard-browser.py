"""Exercise the local ZIP or localDir install in a disposable Host, without using personal browser data.
Requires a loopback work/lab06 fixture with two completed test tasks. No upstream inference is started."""
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

BASE=Path(__file__).resolve().parents[1]
LAB=BASE/'work'/('lab10' if globals().get('TEST_WORK_V10') else 'lab09' if globals().get('TEST_WORK_V09') else 'lab08' if globals().get('TEST_WORK_V08') else 'lab07' if globals().get('TEST_PICKER_V07') else 'lab06')
READY=json.loads((LAB/'host'/'web-service-ready.json').read_text('utf-8-sig'))
URL=READY['loginUrl']
ADDRESS=urlsplit(URL)
assert ADDRESS.hostname=='127.0.0.1' and ADDRESS.scheme=='http' and ADDRESS.port!=4400
cfg=(LAB/'codex-home'/'config.toml').read_text('utf-8')
assert 'model_provider = "lab"' in cfg and 'base_url = "http://127.0.0.1:' in cfg
assert (LAB/'host'/'host-extensions'/'codex-model-guard'/'active.json').is_file()
def safe_error(err):
    return re.sub(r'https?://[^\s\"]+', '[url]',str(err))[:900]

def session(pw,colour='light',mobile=True,reduced=False,ratio=1):
    browser=pw.chromium.launch(channel='chrome',headless=True)
    ctx=browser.new_context(locale='zh-CN',color_scheme=colour,reduced_motion='reduce' if reduced else 'no-preference',
        viewport=dict(width=390 if mobile else 1440,height=844 if mobile else 1020),is_mobile=mobile,has_touch=mobile,device_scale_factor=ratio)
    page=ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda e: errors.append(safe_error(e)))
    page.on('console',lambda m:errors.append(safe_error(m.text)) if m.type=='error' and 'Content Security Policy' in m.text else None)
    page.on('response',lambda r: errors.append('RPC status '+str(r.status)) if r.status>=400 and r.url.endswith('/api/ch/v1/rpc') else None)
    page.goto(URL,wait_until='domcontentloaded')
    wait=page.wait_for_timeout
    announcement=page.locator('[data-codexhost-release-announcement-dialog] button').filter(has_text='我知道了')
    try:announcement.first.wait_for(state='visible',timeout=5500)
    except Exception:pass
    for name in ['我知道了','稍后再看']:
        el=page.get_by_role('button',name=name,exact=True)
        if el.count():
            el.first.click()
            wait(650)
    if not page.get_by_text('模型指纹守卫',exact=True).count():
        sidebar=page.locator('button[aria-label="打开侧边栏"]')
        if sidebar.count() and sidebar.first.is_visible():
            sidebar.first.click()
            wait(400)
        page.locator('button[aria-label="插件"]').first.click()
    if not page.locator('.mg').count():
        page.get_by_text('模型指纹守卫',exact=True).first.click()
    try:
        page.locator('.mg .nav .tab').first.wait_for(state='visible',timeout=13000)
    except Exception:
        page.screenshot(path=str(LAB/'page-init-failure.png'))
        print('page errors',errors[:4])
        raise
    wait(750)
    return browser,ctx,page,errors

MEASURE="""shell=>{
const d=shell.querySelector('.popup[open]');
const exclude='input,textarea,select,.printArt,.wave,.laser,.ridge,.coarse,.numbers,.rail .navCount';
const nodes=[shell,...shell.querySelectorAll('*')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+2&&!e.matches(exclude));
const {backgroundColor:background}=getComputedStyle(shell);
const visible=shell.querySelectorAll('input,select,textarea');
const smaller=[...visible].filter(e=>!e.hidden&&e.offsetWidth&&e.type!=='checkbox'&&parseFloat(getComputedStyle(e).fontSize)<16);
return {width:innerWidth,root:shell.clientWidth,bg:background,overflow:nodes.map(e=>[e.tagName,e.className,e.clientWidth,e.scrollWidth]).slice(0,6),
 small:smaller.map(e=>e.getAttribute('aria-label')),dialog:!d||d.getBoundingClientRect().bottom<=innerHeight+1};
}"""

def run(pw,theme,mobile,reduced):
    browser,ctx,page,errors=session(pw,theme,mobile,reduced)
    app=page.locator('.mg')
    dlg=app.locator('dialog[open]')
    wait=page.wait_for_timeout
    def btn(name,c=app):
        return c.get_by_role('button',name=name,exact=True)
    def click(name,c=app):
        btn(name,c).click()
    def resize(w,h):
        page.set_viewport_size({'width':w,'height':h})
        wait(130)
    def verify(context):
        result=app.evaluate(MEASURE)
        if context=='start':print(theme,'reduced',reduced,result['width'],'px',result['bg'])
        assert not result['overflow'] and result['dialog'],(context,result)
        if result['width']<=430:assert not result['small'],(context,result)
    def all_sizes(context):
        for width,height in ([(320,670),(390,844),(430,900)] if mobile else [(1030,780),(1280,920),(1480,1060)]):
            resize(width,height)
            verify(context)
    def save(name):
        page.screenshot(path=str(LAB/(name+'.png')))
    verify('start')
    print('initial buttons',app.locator('.nav .tab').all_inner_texts())
    all_sizes('initial')
    click('快速检测')
    app.locator('.modelChoice').first.wait_for()
    assert app.locator('.modelChoice').count()==6
    click('查找 Agent')
    dlg.locator('input[type=search]').fill('codex')
    assert dlg.locator('.lookupItem').count()>=1
    dlg.locator('.lookupItem[aria-pressed=true]').click()
    click('下一页')
    assert app.locator('.modelChoice').count()==1
    app.locator('.modelChoice').first.click()
    all_sizes('long label')
    click('上一页')
    click('全选本页')
    assert '7 / 12' in app.locator('.chosenCount').inner_text()
    click('清空选择')
    assert app.locator('.quickControls button.primary').is_disabled()
    search=app.get_by_label('搜索当前 Agent 的模型',exact=True)
    search.fill('nyoya-gpt')
    assert app.locator('.modelChoice').count()==3
    app.locator('.modelChoice').first.click()
    assert btn('开始检测').is_enabled()
    all_sizes('quick selection')
    click('清空选择')
    search.fill('')
    click('体验演示')
    for text in ['接近','错配','吻合','重放']:
        if text!='接近':click(text,dlg)
        dlg.locator('.ranking').wait_for()
        wait(260)
        assert dlg.locator('.rank').count()==8
        if text=='错配':
            assert 'gpt-5.5' in dlg.locator('.winner').inner_text()
            assert '会禁用' in dlg.locator('.simRows').inner_text()
            assert '会放行' in dlg.locator('.simRows').inner_text()
        if text=='重放':
            assert not dlg.locator('canvas.swatch').count()
            assert '仅排名' in dlg.locator('.heroPct').inner_text()
            assert dlg.locator('.simRows').inner_text().count('不判定')==2
        else:assert dlg.locator('canvas.swatch').count()==1
        if reduced:assert dlg.evaluate('d=>d.getAnimations({subtree:true}).length')==0
        verify(text)
    click('接近',dlg)
    dlg.locator('canvas.swatch').wait_for()
    wait(1700)
    click('重播动效',dlg)
    if not reduced:
        dlg.locator('.scanStudio').wait_for()
        click('直接看结果',dlg)
    dlg.locator('.ranking').wait_for()
    wait(1550)
    save('review-'+theme+'-demo')
    click('样本 1',dlg)
    click('样本 2',dlg)
    assert dlg.locator('.sampleBtn[aria-expanded=true]').count()==1
    all_sizes('sample detail')
    click('展开全部候选',dlg)
    assert dlg.locator('.rank').count()==90
    click('收起排名',dlg)
    assert dlg.locator('.rank').count()==8
    click('完成',dlg)
    click('历史')
    assert app.locator('.recordOpen').count()>=3
    click('操作记录')
    assert app.locator('.reportScore').count()==0
    click('检测报告')
    app.get_by_label('按状态筛选',exact=True).select_option('blocked')
    assert app.locator('.recordOpen').count()>=1
    click('清除筛选')
    click('选择对比')
    app.locator('.recordOpen').nth(0).click()
    app.locator('.recordOpen').nth(1).click()
    click('查看对比')
    assert dlg.locator('.compareEntry').count()==2
    all_sizes('compare')
    click('完成',dlg)
    click('取消对比')
    app.get_by_label('按状态筛选',exact=True).select_option('blocked')
    app.locator('.recordOpen').first.click()
    dlg.locator('.rankRows').wait_for()
    wait(1500)
    save('review-'+theme+'-report')
    with page.expect_download() as download:
        click('导出 JSON',dlg)
    report=json.loads(download.value.path().read_bytes())
    assert 'access' not in report['event'] and 'apiKey' not in json.dumps(report)
    click('返回列表',dlg)
    click('离线')
    app.locator('input[type=file]').set_input_files({'name':'round.json','mimeType':'application/json','buffer':json.dumps(report).encode()})
    wait(160)
    click('本机评分')
    app.locator('.offlineResult .winner').wait_for()
    assert report['event']['candidate'] in app.locator('.offlineResult .winner').inner_text()
    all_sizes('offline')
    click('监测任务')
    app.locator('.trend').first.wait_for()
    click('禁用规则')
    wait(500)
    click('95%',dlg)
    assert dlg.get_by_label('可信度下限（%）',exact=True).input_value()=='95'
    dlg.locator('.calibration summary').click()
    assert '21 / 128' in dlg.locator('.calibration').inner_text()
    click('首位候选',dlg)
    assert '20 / 128' in dlg.locator('.calibration').inner_text()
    click('严重不符',dlg)
    assert not dlg.locator('.floorControls').is_visible()
    click('预期型号',dlg)
    click('接入 Codex 防护',dlg)
    assert dlg.locator('.hookPreview').inner_text().find('lab06')>=0
    all_sizes('hook path')
    click('取消操作',dlg)
    click('取消',dlg)
    click('编辑任务')
    dlg.get_by_label('任务名称',exact=True).fill('长名称'+'abcde'*11)
    all_sizes('form')
    click('取消',dlg)
    click('快速检测')
    click('其他接口与已关联供应商')
    dlg.get_by_label('请求模型 ID',exact=True).fill('model-'+'id'*60)
    dlg.get_by_label('Base URL',exact=True).fill('https://example.invalid/'+'path'*36)
    all_sizes('manual form')
    click('取消',dlg)
    print(theme,'OK',len(errors),'errors, report export and local replay',report['event']['candidate'])
    assert not errors,errors
    ctx.close()
    browser.close()

if __name__=='__main__':
    try:
        with sync_playwright() as pw:
            for mode in sys.argv[1:] or ['phone','desktop']:
                run(pw,'light' if mode=='phone' else 'dark',mode=='phone',mode!='phone')
    except Exception as err:
        trace=err.__traceback__
        while trace:
            if Path(trace.tb_frame.f_code.co_filename)==Path(__file__):
                print('test line',trace.tb_lineno)
            trace=trace.tb_next
        print(safe_error(err))
        sys.exit(1)

