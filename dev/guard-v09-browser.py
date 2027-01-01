"""Read only the lab09 fixture. Exercise desktop and touch UIs without live keys."""
from pathlib import Path
import json, runpy, sys
from playwright.sync_api import sync_playwright, expect
base=runpy.run_path(str(Path(__file__).with_name('guard-browser.py')),init_globals={'TEST_WORK_V09':True})
lab=base['LAB']
assert lab.name=='lab09' and lab.parent.name=='work'
assert json.loads((lab/'host/host-extension-data/codex-model-guard/guard.json').read_text('utf8'))['tasks'][0]['provider']=='lab'
assert base['ADDRESS'].port!=4400

def test(pw,mobile):
    browser,ctx,page,errors=base['session'](pw,'light' if mobile else 'dark',mobile,True,2 if mobile else 1)
    app=page.locator('.mg')
    dialog=app.locator('dialog[open]')
    tag='phone' if mobile else 'desktop'
    wait=page.wait_for_timeout
    def button(name,c=app):return c.get_by_role('button',name=name,exact=True)
    def click(name,c=app):
        b=button(name,c)
        if mobile:b.tap()
        else:b.click()
    def resize(w,h):
        page.set_viewport_size({'width':w,'height':h})
        wait(150)
    def verify(where):
        info=app.evaluate(base['MEASURE'])
        assert not info['overflow'] and info['dialog'] and (not mobile or not info['small']),(where,info)
    def sizes(where):
        for w,h in ([(320,670),(390,844),(430,900)] if mobile else [(1030,780),(1280,920),(1550,1060)]):
            resize(w,h)
            verify(where)
    def capture(name):
        if 'capture' not in sys.argv:return
        resize(390 if mobile else 1480,906 if mobile else 1040)
        if not dialog.count():
            focus=app.locator('.workCard' if mobile and name=='home' else '.header')
            if not mobile:focus=app
            focus.evaluate("(el,center)=>el.scrollIntoView({block:center?'center':'start'})",mobile and name=='home')
        wait(380)
        target=lab/(name+'-'+tag+'.png')
        if mobile:
            page.screenshot(path=str(target))
        else:
            # Capture the actual extension pane without Host sidebar or machine name.
            rect=app.bounding_box()
            page.screenshot(path=str(target),clip={'x':rect['x']-22,'y':65,'width':rect['width']+44,'height':962})
    try:
        click('监测任务')
        expect(app.locator('.workCard')).to_be_visible(timeout=15000)
        sizes('protection')
        capture('home')
        click('工作保护设置')
        expect(dialog).to_be_visible()
        picker=dialog.get_by_label('采样方式',exact=True)
        assert picker.input_value()=='serial'
        picker.select_option('parallel')
        expect(dialog.get_by_text('同时发出 3 组请求',exact=False)).to_be_visible()
        sizes('parallel setting')
        picker.select_option('serial')
        expect(dialog.get_by_text('每次只请求一组',exact=False)).to_be_visible()
        sizes('settings')
        capture('settings')
        box=dialog.get_by_label('停止异常会话并自动继续',exact=True)
        assert box.is_checked()
        box.uncheck()
        expect(dialog.get_by_text('关闭后保留自动禁用',exact=False)).to_be_visible()
        box.check()
        dialog.get_by_label('自动继续有效期',exact=True).select_option('6')
        recovery=dialog.get_by_label('恢复线（%）',exact=True)
        recovery.fill('29')
        click('保存工作保护',dialog)
        expect(dialog.locator('.alert')).to_be_visible()
        sizes('invalid recovery')
        recovery.fill('80')
        click('取消',dialog)
        if button('取消自动继续').count():
            click('取消自动继续')
            sizes('cancel')
            click('取消',dialog)
        click('禁用规则')
        expect(dialog.locator('.policy')).to_be_visible()
        sizes('policy')
        click('取消',dialog)
        click('编辑任务')
        sizes('task edit')
        dialog.get_by_label('任务名称',exact=True).fill('窄屏布局测试'*9)
        sizes('long name')
        click('取消',dialog)
        click('历史')
        sizes('history')
        capture('history')
        click('选择对比')
        app.locator('.recordOpen').nth(0).click()
        app.locator('.recordOpen').nth(2).click()
        click('查看对比')
        expect(dialog.locator('.compareEntry')).to_have_count(2)
        sizes('compare')
        capture('compare')
        click('完成',dialog)
        click('取消对比')
        click('快速检测')
        expect(app.locator('.modelChoice').first).to_be_visible(timeout=45000)
        sizes('picker')
        capture('picker')
        click('下一页')
        expect(app.locator('.modelChoice')).to_have_count(1)
        app.locator('.modelChoice').first.click()
        sizes('long model')
        click('清空选择')
        assert not errors,errors
        print(tag,'OK, 3 sizes, no overflow or JS/CSP errors',flush=True)
    finally:
        ctx.close()
        browser.close()

if __name__=='__main__':
    try:
        with sync_playwright() as pw:
            for mobile in [True,False]:test(pw,mobile)
    except Exception as exc:
        tb=exc.__traceback__
        while tb:
            if Path(tb.tb_frame.f_code.co_filename)==Path(__file__):print('line',tb.tb_lineno,flush=True)
            tb=tb.tb_next
        print(base['safe_error'](exc))
        sys.exit(1)
