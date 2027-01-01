"""Test only a loopback lab07 Host and the development fixture, never a daily Host."""
import json,sys,runpy
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

base=runpy.run_path(str(Path(__file__).with_name('guard-browser.py')),init_globals={'TEST_PICKER_V07':True})
lab=base['LAB']
assert lab.name=='lab07' and lab.parent.name=='work'
assert json.loads((lab/'host/host-extension-data/codex-model-guard/guard.json').read_text('utf8'))['tasks'][0]['provider']=='lab'
address=base['ADDRESS']
origin=f'http://127.0.0.1:{address.port}'
assert address.port!=4400 and address.hostname=='127.0.0.1'
def test(pw,mobile,change):
    b,ctx,page,errors=base['session'](pw,'light' if mobile else 'dark',mobile,True,2 if mobile else 1)
    app=page.locator('.mg')
    dialog=app.locator('dialog[open]')
    select=app.get_by_label('选择 Agent',exact=True)
    names=lambda:select.locator('option').evaluate_all('options=>options.map(o=>o.value)')
    button=lambda label:app.get_by_role('button',name=label,exact=True)
    def rpc(method,params={}):
        r=ctx.request.post(origin+'/api/ch/v1/rpc',headers={'origin':origin},data={'method':'codexhost/harness/'+method,'params':params})
        assert r.ok and not r.json().get('error'),(method,r.status)
        return r.json().get('result',r.json())
    def toggle(enabled):
        assert change and lab.name=='lab07'
        result=rpc('enablement/set',{'harnessId':'antigravity','enabled':enabled})
        assert result['enabled']==enabled
    def done():
        expect(app.locator('.modelChoice').first).to_be_visible(timeout=42000)
        expect(select).to_be_enabled(timeout=42000)
        expect(button('重新读取模型')).to_be_enabled(timeout=42000)
        assert names() and len(set(names()))==len(names())
    def refresh():
        button('重新读取模型').click()
        done()
    def sizes(where):
        for w,h in ([(320,670),(390,844),(430,900)] if mobile else [(1024,768),(1280,900),(1630,1160)]):
            page.set_viewport_size({'width':w,'height':h})
            page.wait_for_timeout(150)
            x=app.evaluate(base['MEASURE'])
            assert not x['overflow'] and x['dialog'] and (not mobile or not x['small']),(where,x)
    try:
        button('快速检测').click()
        done()
        if 'antigravity' not in names() or 'deepseek-harness' not in names():refresh()
        print('Picker',mobile,names(),flush=True)
        assert 'codex' in names() and 'antigravity' in names()
        assert not {'codebuddy','command-code','grok-bot','muse-app','qwen-code','copilot'}.intersection(names())
        assert select.input_value()=='codex'
        sizes('picker')
        if not mobile:
            app.screenshot(path=str(lab/'overview.png'),animations='disabled')
        button('查找 Agent').click()
        expect(dialog.locator('.lookupItem')).to_have_count(len(names()))
        assert not dialog.locator('.lookupItem').filter(has_text='codebuddy').count()
        sizes('Agent search')
        if mobile:
            page.wait_for_timeout(450)
            page.screenshot(path=str(lab/'mobile-picker.png'),animations='disabled')
        search=dialog.locator('input[type=search]')
        search.fill('codebuddy')
        expect(dialog.locator('.lookupItem')).to_have_count(0)
        search.fill('antigravity')
        expect(dialog.locator('.lookupItem')).to_have_count(1)
        dialog.locator('.lookupItem').first.click()
        done()
        assert select.input_value()=='antigravity'
        app.locator('.modelChoice').first.click()
        assert '1 / 12' in app.locator('.chosenCount').inner_text()
        select.select_option('codex');done()
        button('下一页').click()
        app.locator('.modelChoice').first.click()
        sizes('long text')
        assert '2 / 12' in app.locator('.chosenCount').inner_text()
        if change:
            enabled=next(h for h in rpc('enablement/get')['harnesses'] if h['plugin']['id']=='antigravity')['enabled']
            assert enabled
            try:
                toggle(False)
                refresh()
                assert 'antigravity' not in names()
                assert '1 / 12' in app.locator('.chosenCount').inner_text()
                assert 'Antigravity' not in app.locator('.selectedModels').inner_text()
                print('Turned off in test Host',names(),'queue kept only Codex',flush=True)
            finally:
                toggle(True)
            refresh()
            if 'antigravity' not in names():refresh()
            assert 'antigravity' in names() and '1 / 12' in app.locator('.chosenCount').inner_text()
            print('Enabled again',names(),flush=True)
        button('清空选择').click()
        expect(app.locator('.quickControls button.primary')).to_be_disabled()
        button('监测任务').click()
        expect(app.locator('.detail .endpoint').first).to_be_visible()
        expect(app.locator('.detail .endpoint').first).to_contain_text('Codex')
        assert not errors,errors
        print('PASS',('mobile' if mobile else 'desktop'),'layout, dialog, search, selection, tasks',flush=True)
    finally:
        ctx.close()
        b.close()
if __name__=='__main__':
    try:
        with sync_playwright() as pw:
            for mode in sys.argv[1:] or ['mobile','desktop']:
                test(pw,mode=='mobile',mode=='desktop')
    except Exception as err:
        trace=err.__traceback__
        while trace:
            if Path(trace.tb_frame.f_code.co_filename).name==Path(__file__).name:
                print('line',trace.tb_lineno)
            trace=trace.tb_next
        print(type(err).__name__,base['safe_error'](err))
        sys.exit(1)
