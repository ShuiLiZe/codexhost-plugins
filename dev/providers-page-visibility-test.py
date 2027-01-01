"""Verify per-Agent model selection, recovery and provider shortcuts with local fixtures."""
import json
import re
from tempfile import mkdtemp
from pathlib import Path
from subprocess import PIPE, Popen

from playwright.sync_api import expect, sync_playwright


def exercise(page, screenshots, width, mock_url):
    mobile = width < 700
    dialog = page.locator("dialog[open]")
    panel = page.locator(".agent-panel")
    count = panel.locator(".selected-count")
    rows = panel.locator(".keep-row")

    def snapshot(name):
        assert page.evaluate("""() => [...document.querySelectorAll(
            '.cap,.agent-panel,.keep-row,.keep-footer,dialog[open],.dialog-content,.diff'
        )].every(el => el.scrollWidth <= el.clientWidth + 1)"""), "horizontal overflow"
        page.screenshot(path=screenshots / f"{width}-{name}.png")

    def field(name):
        return page.get_by_label(name, exact=True)

    def click(name):
        button = page.get_by_role("button", name=name, exact=True)
        button.tap() if mobile else button.click()

    def choose(agent, title):
        if mobile:
            field("切换 Agent").select_option(agent)
        else:
            click(title)
        expect(page.locator(".agent-panel h2")).to_have_text(title)

    def apply():
        click("应用更改")
        click("确认应用")
        expect(dialog).to_have_count(0)

    def restore():
        click("恢复上一版")
        dialog.get_by_role("button", name="恢复上一版").click()
        expect(page.locator(".success")).to_contain_text("已恢复")

    # The status dialog is read-only, keyboard accessible, and leaves edits alone.
    page.emulate_media(color_scheme="dark", reduced_motion="reduce")
    status = page.get_by_role("button", name="中转状态", exact=True)
    status.focus()
    status.press("Enter")
    expect(dialog.locator(".health-metrics")).to_contain_text("常驻内存")
    expect(dialog.locator("meter")).to_have_attribute("max", "50331648")
    assert dialog.evaluate("d => getComputedStyle(d).transitionDuration === '0s'")
    click("刷新状态")
    expect(dialog.get_by_role("button", name="刷新状态")).not_to_have_attribute("aria-busy", "true")
    snapshot("health-dark")
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(status).to_be_focused()
    page.emulate_media(color_scheme="light", reduced_motion="no-preference")

    # Seed one pre-upgrade menu preference. The new page must only clear it.
    page.evaluate("""async () => {
        async function call(method, params) {
            const response = await fetch('/invoke', {method:'POST',body:JSON.stringify({method,params})});
            const {result,error}=await response.json();
            if (error) throw Error(error);
            return result;
        }
        const {visibility}=await call('getAgent',{id:'pi'});
        await call('saveModelVisibility',{id:'pi',visibilityRevision:visibility.revision,
                                           hiddenIds:[visibility.models[0].id]});
    }""")
    click("用于 Agent")
    expect(page.locator(".agent-source")).to_contain_text("北辰智能")
    expect(field("切换 Agent").locator("option[value=claude-code]")).to_have_count(0)
    choose("pi", "Pi")
    expect(field("中转供应商")).to_have_value("north")
    for removed in ["新会话模型", "委派模型", "只看已隐藏"]:
        expect(field(removed)).to_have_count(0)
    expect(panel.locator(".native")).to_contain_text("3 个，只读")
    expect(panel.locator(".native-models button, .native-models input")).to_have_count(0)
    expect(panel).to_contain_text("旧版筛选仍在影响菜单。清除后按现有模型清单显示。")
    if mobile:
        panel.evaluate("el => el.scrollIntoView()")
    snapshot("legacy")
    click("清除旧筛选")
    expect(page.locator(".success")).to_contain_text("已清除 Pi")
    expect(panel.get_by_role("button", name="清除旧筛选")).to_have_count(0)
    choose("opencode", "OpenCode")
    expect(field("中转供应商")).to_have_value("north")
    expect(panel.locator(".native")).to_contain_text("2 个，只读")
    expect(page.locator(".success")).to_have_count(0)

    page.reload()
    click("Agent")
    choose("deepseek-harness", "DeepSeek Harness")
    expect(count).to_have_text("已选 2 个")
    expect(rows).to_have_count(2)
    expect(field("保留 local/native-a")).to_be_checked()
    expect(field("保留 local/native-b")).to_be_checked()
    expect(panel).to_contain_text("适用于 CodexHost 中的 DSH")
    snapshot("dsh")
    click("添加模型")
    field("模型来源").select_option("relay:north")
    expect(rows).to_have_count(2)
    click("全选结果")
    field("搜索模型").fill("mini")
    click("取消全选")
    expect(count).to_have_text("已选 3 个")
    field("模型来源").select_option("relay:harbor")
    field("搜索模型").fill("deepseek")
    expect(rows).to_have_count(1)
    rows.get_by_role("checkbox").check()
    expect(count).to_have_text("已选 4 个")
    click("只看已选")
    expect(rows).to_have_count(4)
    expect(panel).to_contain_text("北辰 · Nova Pro")
    expect(panel).to_contain_text("DeepSeek V4 Pro")
    click("删除 local/native-a")
    expect(field("替代模型")).to_have_value("")
    expect(page.get_by_role("button", name="应用更改")).to_be_disabled()
    field("替代模型").select_option("local/native-b")
    click("应用更改")
    expect(dialog.locator(".selection-changes").last).to_contain_text("DSH 默认模型 local/native-a → local/native-b")
    expect(dialog).not_to_contain_text("北辰智能 · 北辰智能")
    expect(dialog).not_to_contain_text(re.compile(r"fixture-only|[0-9a-f-]{72}"))
    expect(page.get_by_role("button", name="确认应用")).to_be_in_viewport(ratio=1)
    snapshot("dsh-preview")
    click("取消")
    expect(page.get_by_role("button", name="恢复上一版")).to_have_count(0)
    apply()
    expect(page.locator(".success")).to_contain_text("已更新 DeepSeek Harness")
    expect(count).to_have_text("已选 3 个")
    expect(panel).to_contain_text("待重载")
    page.reload()
    click("Agent")
    choose("deepseek-harness", "DeepSeek Harness")
    expect(rows).to_have_count(3)
    expect(field("保留 local/native-a")).to_have_count(0)
    expect(field("保留 local/native-b")).to_be_checked()
    expect(panel).to_contain_text("北辰 · Nova Pro")
    expect(panel).to_contain_text("DeepSeek V4 Pro")
    snapshot("dsh-active")
    if mobile:
        panel.locator(".checklist").evaluate("el => el.scrollIntoView()")
        snapshot("dsh-selected")
    rows.filter(has_text="DeepSeek V4 Pro").get_by_role("button").click()
    expect(field("替代模型")).to_be_hidden()
    apply()
    expect(count).to_have_text("已选 2 个")
    expect(panel).not_to_contain_text("DeepSeek V4 Pro")
    click("添加模型")
    expect(rows.filter(has_text="DeepSeek V4 Pro").get_by_role("checkbox")).not_to_be_checked()
    restore()
    expect(count).to_have_text("已选 3 个")
    expect(panel).to_contain_text("DeepSeek V4 Pro")
    click("供应商")
    click("用于 Agent")
    expect(field("切换 Agent").locator("option[value=deepseek-harness]")).to_contain_text("已接入")
    expect(page.locator(".agent-side .count")).to_have_text("1 个已接入")
    expect(field("模型来源")).to_have_value("relay:north")
    expect(field("搜索模型")).to_be_visible()
    snapshot("dsh-source")
    click("返回供应商")
    expect(field("测试协议")).to_have_count(0)
    field("Base URL").fill(mock_url)
    field("API Key").fill("fixture-only")
    field("其他协议 Chat Completions").check()
    field("其他协议 Anthropic Messages").check()
    click("保存供应商")
    expect(field("测试协议")).to_have_value("responses")
    field("测试协议").select_option("chat")
    field("发送最小请求").check()
    click("测试连接")
    expect(page.locator(".test-result")).to_contain_text("Chat Completions · 模型列表与最小推理请求均成功")
    click("用于 Agent")
    choose("pi", "Pi")
    expect(field("中转协议 北辰智能")).to_have_value("responses")
    field("中转协议 北辰智能").select_option("chat")
    expect(count).to_have_text("已选 0 个")
    click("全选结果")
    field("搜索模型").fill("mini")
    click("取消全选")
    field("搜索模型").clear()
    expect(count).to_have_text("已选 1 个")
    click("应用更改")
    dialog.locator("summary").click()
    expect(dialog.locator(".diff")).to_contain_text("北辰智能 · Chat Completions")
    click("确认应用")
    expect(panel).to_contain_text("当前中转 · 北辰智能")
    expect(field("中转协议 北辰智能")).to_have_value("chat")
    expect(field("保留 nova-pro")).to_be_checked()
    expect(rows).to_have_count(1)
    snapshot("pi")
    choose("claude-code", "Claude Code")
    expect(field("中转协议 北辰智能")).to_have_count(0)
    click("添加 nova-mini")
    click("应用更改")
    dialog.locator("summary").click()
    expect(dialog.locator(".diff")).to_contain_text("北辰智能 · Anthropic Messages")
    click("确认应用")
    expect(panel).to_contain_text("当前中转 · 北辰智能")
    expect(field("保留 nova-mini")).to_be_checked()
    expect(field("保留 nova-pro")).to_have_count(0)
    choose("pi", "Pi")
    expect(field("中转协议 北辰智能")).to_have_value("chat")
    expect(field("保留 nova-pro")).to_be_checked()
    click("删除 nova-pro")
    expect(panel).to_contain_text("将解除这条中转")
    apply()
    expect(page.get_by_role("button", name="解除接入")).to_have_count(0)
    restore()
    expect(field("保留 nova-pro")).to_be_checked()
    expect(field("中转协议 北辰智能")).to_have_value("chat")
    click("返回供应商")
    field("其他协议 Anthropic Messages").uncheck()
    expect(page.locator(".editor .warning")).to_contain_text("claude-code")
    expect(page.locator(".editor .warning")).not_to_contain_text("pi")
    field("接口协议").select_option("chat")
    expect(page.locator(".editor .warning")).to_contain_text("pi")
    click("用于 Agent")
    click("取消")
    expect(field("接口协议")).to_have_value("chat")
    page.reload()
    click("新增供应商")
    field("供应商名称").fill("星河中转")
    field("供应商 ID").fill("stars")
    field("Base URL").fill("https://stars.example/v1")
    click("手动添加")
    field("模型 ID").fill("star-1")
    click("添加")
    click("用于 Agent")
    click("保存并继续")
    expect(page.locator(".agent-source")).to_contain_text("星河中转")
    choose("pi", "Pi")
    expect(field("中转供应商")).to_have_value("stars")
    expect(panel).to_contain_text("当前中转 · 北辰智能")


def run(browser, screenshots, width, height):
    with Popen(["node", str(Path(__file__).with_name("providers-server.mjs")), "--dsh"],
               stdin=PIPE, stdout=PIPE, text=True, encoding="utf8") as server:
        page = browser.new_page(is_mobile=width < 700, has_touch=width < 700,
                                viewport={"width": width, "height": height})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(5500)
        try:
            fixture = json.loads(server.stdout.readline())
            page.goto(fixture["origin"])
            exercise(page, screenshots, width, fixture["mockUrl"])
            assert not errors, errors
            print(width, "agents PASS", flush=True)
        except Exception:
            page.screenshot(path=screenshots / f"{width}-failed.png")
            raise
        finally:
            page.close()
            if server.poll() is None:
                server.stdin.write("stop\n")
                server.stdin.flush()


if __name__ == "__main__":
    screenshots = Path(mkdtemp(prefix="providers-agents-"))
    print("Screenshots", screenshots, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        for size in [(320, 540), (390, 844), (1285, 802)]:
            run(browser, screenshots, *size)
        browser.close()
