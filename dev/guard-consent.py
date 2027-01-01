"""Test the in-page Codex hook review on the isolated mock Host only."""
from pathlib import Path
import runpy
import sys
import json
from playwright.sync_api import sync_playwright,expect
src=runpy.run_path(str(Path(__file__).with_name('guard-browser.py')))
lab=src['LAB']
data=lab/'host'/'host-extension-data'/'codex-model-guard'
home=lab/'codex-home'
original=home/'config.toml'
assert lab.name=='lab06' and not home.is_symlink() and lab.resolve()==lab.absolute()
assert (home/'models.json').is_file() and 'model_provider = "lab"' in original.read_text('utf8')
db=lambda:json.loads((data/'guard.json').read_text('utf8'))
assert all(t.get('native') and t['provider']=='lab' and not t['scheduled'] for t in db()['tasks'])
phase=sys.argv[1] if len(sys.argv)>1 else 'review'
mobile='desktop' not in sys.argv
def run(pw):
    browser,ctx,page,errors=src['session'](pw,'light' if mobile else 'dark',mobile,not mobile,ratio=2 if mobile else 1)
    app=page.locator('.mg')
    dialog=app.locator('dialog[open]')
    box=dialog.get_by_role('checkbox',name='触发时自动禁用',exact=True)
    wait=page.wait_for_timeout
    def btn(name,parent=app):return parent.get_by_role('button',name=name,exact=True)
    def click(name,parent=app):
        b=btn(name,parent)
        if mobile:b.tap()
        else:b.click()
    def check(context):
        result=app.evaluate(src['MEASURE'])
        assert not result['overflow'] and result['dialog'],(context,result)
        if result['width']<=430:assert not result['small'],(context,result)
    def sizes(context):
        for w,h in ([(320,660),(375,810),(390,844),(430,980)] if mobile else [(1100,760),(1440,980)]):
            page.set_viewport_size({'width':w,'height':h})
            wait(105)
            check(context)
    def capture(name):
        wait(250)
        page.screenshot(path=str(lab/(name+('-phone' if mobile else '-desktop')+'.png')))
    def state(name):
        p=dialog.locator('.hookControls')
        expect(p).to_have_attribute('aria-busy','false',timeout=15500)
        expect(p).to_have_attribute('data-mode',name,timeout=10500)
        assert not dialog.locator('.hookError').is_visible()
    click('监测任务')
    wait(250)
    if mobile:
        task=app.get_by_label('切换检测任务',exact=True)
        task.select_option(db()['tasks'][0]['id'])
    else:
        app.locator('button.task').first.click()
    wait(220)
    try:
        if phase in ['review','connect','check']:
            sizes('task')
            capture('setup')
            if phase=='review':
                assert not (home/'hooks.json').exists()
                (lab/'before-review.toml').write_bytes(original.read_bytes())
            click('禁用规则')
            state('disconnected')
            assert box.is_enabled() and not box.is_checked()
            dialog.locator('.whyHook summary').click()
            assert '不保存提问' in dialog.locator('.whyHook').inner_text()
            sizes('explain')
            dialog.locator('.whyHook summary').click()
            box.check()
            expect(dialog.locator('.policyTarget .badge')).to_have_text('待保存')
            expect(btn('确认接入',dialog)).to_be_visible()
            assert not (home/'hooks.json').exists()
            assert 'lab06' in dialog.locator('.reviewCommand').first.inner_text()
            sizes('before install')
            capture('consent')
            dialog.locator('.scriptReview summary').click()
            assert 'blocked-models.json' in dialog.locator('pre').inner_text()
            sizes('script')
            dialog.locator('.scriptReview summary').click()
            click('保存规则',dialog)
            assert dialog.is_visible() and '确认接入' in dialog.locator('.alert').inner_text()
            assert not db()['tasks'][0]['autoBlock']
            box.uncheck()
            expect(dialog.locator('.policyTarget .badge')).to_have_text('仅告警')
            click('取消',dialog)
            click('开启自动禁用')
            state('disconnected')
            assert box.is_checked()
            expect(btn('确认接入',dialog)).to_be_visible()
            if phase=='check':
                click('取消',dialog)
            else:
                click('确认接入',dialog)
                state('review')
                assert original.read_bytes()==(lab/'before-review.toml').read_bytes()
                assert not db()['tasks'][0]['autoBlock']
                assert 'lab06' in dialog.locator('.reviewCommand').first.inner_text()
                sizes('review')
                capture('review')
                click('仅信任此命令',dialog)
                state('ready')
                assert not db()['tasks'][0]['autoBlock']
                sizes('ready')
                capture('approved')
                assert box.is_checked()
                click('保存规则',dialog)
                expect(dialog).to_have_count(0,timeout=12500)
                expect(app.locator('.guardIntro b')).to_have_text('自动禁用')
                assert db()['tasks'][0]['autoBlock']
                capture('enabled')
        elif phase=='detach':
            click('禁用规则')
            state('ready')
            assert box.is_enabled() and box.is_checked()
            box.uncheck()
            click('保存规则',dialog)
            expect(dialog).to_have_count(0)
            click('禁用规则')
            state('ready')
            click('解除接入',dialog)
            sizes('removal')
            click('确认解除',dialog)
            state('disconnected')
            assert not (home/'hooks.json').exists()
            assert not (data/'blocked-models.json').exists()
            assert not (data/'prompt-guard.mjs').exists()
            assert original.read_bytes()==(lab/'before-review.toml').read_bytes()
            click('取消',dialog)
        else: raise ValueError(phase)
        print('OK',phase,'phone' if mobile else 'desktop','console issues',len(errors))
        assert not errors,errors
    except Exception:
        capture('error')
        if dialog.count():
            print('warning',dialog.locator('.alert').inner_text()[:100])
            if dialog.locator('.hookError').count():print('hook',dialog.locator('.hookError').inner_text()[:160])
        raise
    finally:
        ctx.close()
        browser.close()
if __name__=='__main__':
    try:
        with sync_playwright() as p:run(p)
    except Exception as e:
        tb=e.__traceback__
        while tb:
            if Path(tb.tb_frame.f_code.co_filename)==Path(__file__):print('test line',tb.tb_lineno)
            tb=tb.tb_next
        print(src['safe_error'](e))
        sys.exit(1)
