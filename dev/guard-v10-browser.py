"""Real ZIP and host, synthetic loopback provider only. Requires work/lab10."""
import json, runpy, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base=runpy.run_path(str(Path(__file__).with_name('guard-browser.py')),init_globals={'TEST_WORK_V10':True})
lab=base['LAB']
assert lab.name=='lab10' and lab.parent.name=='work' and base['ADDRESS'].port!=4400
root=lab/'host/host-extension-data/codex-model-guard'
def live():return json.loads((root/'guard.json').read_text('utf8'))
def ensure_lab():
    db=live()
    assert len(db['tasks'])==1 and db['tasks'][0]['provider']=='lab'
    assert db['tasks'][0]['model']=='nyoya-gpt-6.3-astra' and not db['tasks'][0]['scheduled']
    assert len(db['archives'])==1 and db['archives'][0]['reason']=='legacy'
    assert not db.get('hook') and not db['defaults']['scheduled']
    return db

def test(pw,mobile):
    initial=ensure_lab()
    browser,ctx,page,errors=base['session'](pw,'light' if mobile else 'dark',mobile,True,2 if mobile else 1)
    page.set_default_timeout(13000)
    app=page.locator('.mg')
    dialog=app.locator('dialog[open]')
    tag='phone' if mobile else 'desktop'
    wait=page.wait_for_timeout
    measures=0
    def button(name,parent=app):return parent.get_by_role('button',name=name,exact=True)
    def target(name,parent=dialog):return parent.get_by_label(name,exact=True)
    def press(node):
        if mobile:node.tap()
        else:node.click()
    def click(name,parent=app):press(button(name,parent))
    def done(name):
        click(name,dialog)
        expect(dialog).to_have_count(0,timeout=13000)
    def resize(w,h):
        page.set_viewport_size({'width':w,'height':h})
        wait(130)
    def verify(where):
        nonlocal measures
        info=app.evaluate(base['MEASURE'])
        assert not info['overflow'] and info['dialog'] and (not mobile or not info['small']),(where,info)
        measures+=1
    def sizes(where):
        for w,h in ([(320,670),(390,844),(430,900)] if mobile else [(1030,780),(1280,920),(1550,1060)]):
            resize(w,h)
            verify(where)
    def shot(name):
        if 'capture' not in sys.argv:return
        resize(390 if mobile else 1480,906 if mobile else 1040)
        if not dialog.count():
            app.evaluate("e=>e.scrollIntoView({block:'start'})")
        if name in ('history','dashboard','quick'):
            expect(app.locator('.toast')).to_be_hidden(timeout=7000)
        if name=='model-edit':
            expect(target('检测 Agent')).to_be_enabled(timeout=45000)
            target('搜索检测模型').blur()
        wait(420)
        output=lab/(name+'-'+tag+'.png')
        if mobile:page.screenshot(path=str(output))
        elif dialog.count():
            rect=dialog.bounding_box()
            page.screenshot(path=str(output),clip={'x':rect['x']-56,'y':rect['y']-28,'width':rect['width']+112,'height':rect['height']+56})
        else:
            rect=app.bounding_box()
            page.screenshot(path=str(output),clip={'x':rect['x'],'y':65,'width':rect['width'],'height':962})
    def edit():
        at=time.monotonic()
        click('编辑任务')
        model=target('检测模型')
        expect(model).to_be_enabled(timeout=35000)
        print(tag,'model menu',round(time.monotonic()-at,2),'s',flush=True)
        return model
    def check_default(interval,cap,timeout,floor,required):
        for k,v in [('间隔（分钟）',interval),('24 小时上限（轮）',cap),('单组超时（秒）',timeout),('默认可信度下限（%）',floor),('默认触发轮次',required)]:
            assert target(k).input_value()==str(v),k
    def fill(label,value):target(label).fill(str(value))
    try:
        click('监测任务')
        sizes('dashboard')
        model=edit()
        assert model.input_value()=='nyoya-gpt-6.3-astra'
        assert model.locator('option').count()==7
        sizes('model list')
        target('搜索检测模型').fill('mobile-test-long')
        assert model.locator('option').count()==2
        model.select_option('mobile-test-long-line-gpt-6.3-astra')
        assert len(target('任务名称').input_value())==60
        sizes('long model')
        model.select_option('relay-v1')
        expect(dialog.get_by_text('自动识别 · 只显示候选排名',exact=False)).to_be_visible()
        assert dialog.locator('[data-mode=top]').get_attribute('aria-pressed')=='true'
        model.select_option('nyoya-gpt-5.5')
        expect(dialog.get_by_text('自动匹配 · gpt-5.5',exact=True)).to_be_visible()
        assert dialog.locator('[data-mode=expected]').get_attribute('aria-pressed')=='true'
        assert not target('触发时自动禁用').is_checked()
        assert target('任务名称').input_value()=='诺亚 · GPT-5.5'
        sizes('retarget edit')
        shot('model-edit')
        click('保存更改',dialog)
        expect(button('确认更换',dialog)).to_be_visible()
        sizes('review change')
        click('返回编辑',dialog)
        assert target('检测模型').input_value()=='nyoya-gpt-5.5'
        done('取消')
        assert live()['tasks']==initial['tasks']
        click('任务默认设置')
        check_default(360,6,120,75,1)
        click('填入当前任务参数',dialog)
        check_default(360,6,120,75,1)
        target('默认判定指标').select_option('severe')
        assert target('默认触发轮次').input_value()=='2'
        fill('默认严重阈值（%）',98)
        sizes('severe rule')
        target('默认判定指标').select_option('expected')
        fill('间隔（分钟）',30)
        fill('24 小时上限（轮）',48)
        fill('单组超时（秒）',180)
        fill('默认可信度下限（%）',100.2)
        click('保存默认设置',dialog)
        expect(dialog.locator('.alert')).to_be_visible()
        sizes('invalid floor')
        fill('默认可信度下限（%）',30.5)
        expect(dialog.locator('.alert')).to_be_hidden()
        press(target('新增任务时预选定时检测'))
        assert target('新增任务时预选定时检测').is_checked()
        sizes('new template')
        shot('template')
        done('保存默认设置')
        assert live()['tasks']==initial['tasks']
        click('快速检测')
        expect(app.locator('.modelChoice').first).to_be_visible(timeout=50000)
        sizes('quick')
        shot('quick')
        click('任务默认设置')
        check_default(30,48,180,30.5,2)
        click('恢复初始值',dialog)
        check_default(360,6,120,75,1)
        done('取消')
        target('搜索当前 Agent 的模型',app).fill('nyoya-gpt-5.5')
        press(app.locator('.modelChoice').first)
        toggle=target('新增时开启定时',app)
        assert toggle.is_checked()
        press(toggle)
        expect(button('仅添加任务')).to_be_visible()
        press(toggle)
        sizes('quick selected')
        click('添加定时任务')
        expect(button('确认添加定时任务',dialog)).to_be_visible()
        sizes('confirm schedule')
        done('确认添加定时任务')
        assert len(live()['tasks'])==2
        b=live()['tasks'][1]
        assert b['model']=='nyoya-gpt-5.5' and b['floor']==30.5 and b['required']==2 and b['interval']==30
        assert b['limit']==48 and b['timeout']==180 and b['scheduled'] and not b['autoBlock'] and b['attempts']==[]
        assert live()['tasks'][0]==initial['tasks'][0]
        sizes('new task')
        # The batch review is reversible. Neither Back nor Escape commits it.
        click('禁用规则')
        fill('可信度下限（%）',67.5)
        press(dialog.get_by_text('同时应用到其他任务',exact=True))
        also='同时修改 '+initial['tasks'][0]['name']
        target(also).check()
        sizes('batch draft')
        for back in ['返回编辑','Escape']:
            click('保存规则',dialog)
            expect(dialog.locator('.review')).to_contain_text('67.5%')
            expect(button('返回编辑',dialog)).to_be_focused()
            sizes('batch review')
            if back=='Escape':page.keyboard.press('Escape')
            else:click(back,dialog)
            expect(target(also)).to_be_checked()
            expect(target('可信度下限（%）')).to_have_value('67.5')
        done('取消')
        assert live()['tasks']==[initial['tasks'][0],b]
        model=edit()
        assert model.input_value()=='nyoya-gpt-5.5'
        fill('任务名称','手机和桌面 · 独立监测')
        model.select_option('claude-sonnet-5')
        assert target('任务名称').input_value()=='手机和桌面 · 独立监测'
        fill('间隔（分钟）',45)
        fill('可信度下限（%）',55)
        click('填入默认参数',dialog)
        assert target('间隔（分钟）').input_value()=='30' and target('可信度下限（%）').input_value()=='30.5'
        assert target('定时检测').is_checked()
        click('保存更改',dialog)
        done('确认更换')
        nxt=live()['tasks'][1]
        assert nxt['id']==b['id'] and nxt['model']=='claude-sonnet-5' and nxt['expected']=='claude-sonnet-5'
        assert nxt['scheduled'] and not nxt['autoBlock'] and not nxt['latest']
        assert live()['archives'][0]['reason']=='switched'
        click('删除任务')
        expect(dialog.get_by_text('保留 1 条现有记录',exact=False)).to_be_visible()
        sizes('delete task')
        done('删除任务')
        assert live()['tasks']==initial['tasks']
        assert live()['archives'][0]['reason']=='removed' and len(live()['archives'])==3
        click('任务默认设置')
        click('恢复初始值',dialog)
        done('保存默认设置')
        click('历史')
        expect(app.locator('.recordOpen')).to_have_count(3)
        sizes('combined history')
        shot('history')
        click('已归档')
        expect(app.locator('.recordOpen')).to_have_count(2)
        sizes('archives')
        click('操作记录')
        for reason in ['removed','switched']:
            entry=next(x for x in live()['archives'] if x['reason']==reason)
            target('按任务筛选',app).select_option(entry['id'])
            expect(app.locator('.recordOpen')).to_have_count(1)
            click('清除这份归档')
            sizes('confirm purge')
            done('取消')
            assert any(x['id']==entry['id'] for x in live()['archives'])
            click('清除这份归档')
            done('确认清除归档')
            assert all(x['id']!=entry['id'] for x in live()['archives'])
            if reason=='removed':
                click('已归档')
                click('操作记录')
        click('已归档')
        expect(app.locator('.recordOpen')).to_have_count(2)
        press(app.locator('.recordOpen').first)
        expect(dialog.get_by_text('样本 1',exact=False).first).to_be_visible()
        sizes('archived detail')
        with page.expect_download() as pending:click('导出 JSON',dialog)
        report=json.loads(Path(pending.value.path()).read_text('utf8'))
        assert len(report['event']['detail']['groups'])==3
        assert report['event']['archiveId']==initial['archives'][0]['id']
        done('返回列表')
        click('当前任务')
        expect(app.locator('.recordOpen')).to_have_count(1)
        click('全部')
        click('选择对比')
        press(app.locator('.recordOpen').first);press(app.locator('.recordOpen').nth(1))
        click('查看对比')
        expect(dialog.locator('.compareEntry')).to_have_count(2)
        sizes('compare archived with live')
        shot('compare')
        done('完成')
        click('取消对比')
        click('监测任务')
        sizes('end')
        shot('dashboard')
        final=ensure_lab()
        assert final['tasks']==initial['tasks'] and final['archives']==initial['archives'] and final['events']==initial['events']
        assert not errors,errors
        print(tag,'OK',measures,'checks; no overflow, CSP issues or JS errors',flush=True)
    except Exception:
        page.screenshot(path=str(lab/('failure-'+tag+'.png')))
        print('issues',errors[:4],flush=True)
        raise
    finally:
        ctx.close();browser.close()

if __name__=='__main__':
    try:
        with sync_playwright() as pw:
            for mobile in [True,False]:
                if mobile and 'desktop' in sys.argv or not mobile and 'phone' in sys.argv:continue
                test(pw,mobile)
    except Exception as exc:
        tb=exc.__traceback__
        while tb:
            if Path(tb.tb_frame.f_code.co_filename)==Path(__file__):print('line',tb.tb_lineno,flush=True)
            tb=tb.tb_next
        print(base['safe_error'](exc))
        sys.exit(1)
