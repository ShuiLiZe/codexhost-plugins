"""Exercise Codex relay modes with the real page and isolated fixture backend."""
import json
import re
from pathlib import Path
from subprocess import PIPE, Popen
from tempfile import mkdtemp

from playwright.sync_api import expect, sync_playwright


def exercise(page, screenshots, width, multi):
    mobile = width < 700
    dialog = page.locator("dialog[open]")
    route = page.locator(".routing")
    panel = page.locator(".agent-panel")
    rows = panel.locator(".keep-row")
    count = panel.locator(".selected-count")

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def click(name):
        control = button(name)
        control.tap() if mobile else control.click()

    def field(name):
        return page.get_by_label(name, exact=True)

    def snapshot(name):
        assert page.evaluate("""() => [...document.querySelectorAll(
            '.cap,.routing,.agent-panel,.keep-row,.keep-footer,dialog[open],.dialog-content,.diff'
        )].every(el => el.scrollWidth <= el.clientWidth + 1)"""), "horizontal overflow"
        page.screenshot(path=screenshots / f"{width}-{name}.png")

    if not multi:
        click("用于 Agent")
        expect(panel.locator(".warning")).to_contain_text("无法限制调用")
        expect(panel.get_by_role("button", name=re.compile("^删除 "))).to_have_count(0)
        click("配置 Codex 中转")
        expect(route.locator(".warning")).to_contain_text("本机")
        expect(button("多中转 · 按模型选择")).to_have_count(0)
        expect(field("默认供应商")).to_have_value("north")
        expect(field("同时更新 Host 新会话和委派")).not_to_be_checked()
        field("同时更新 Host 新会话和委派").check()
        click("预览配置差异")
        click("备份并写入")
        expect(page.locator(".success")).to_contain_text("已备份并写入")
        click("管理 Codex 模型")
        expect(field("保留 nova-pro")).to_be_checked()
        expect(field("保留 nova-mini")).to_be_checked()
        click("删除 nova-pro")
        expect(button("应用更改")).to_be_disabled()
        field("替代模型").select_option("nova-mini")
        click("应用更改")
        for usage in ["Codex 默认模型", "新会话", "委派"]:
            expect(dialog.locator(".selection-changes").last).to_contain_text(usage)
        click("确认应用")
        expect(count).to_have_text("已选 1 个")
        expect(field("保留 nova-pro")).to_have_count(0)
        expect(field("保留 nova-mini")).to_be_checked()
        snapshot("single")
        return

    click("Agent")
    expect(count).to_have_text("已选 6 个")
    expect(rows).to_have_count(6)
    expect(panel).to_contain_text("example/long-model-id")
    expect(field("保留 north-nova-pro")).to_be_checked()
    expect(field("保留 ch-relay-harbor--nova-pro")).to_have_count(0)
    if not mobile:
        expect(button("Codex")).to_contain_text("6 个模型")
    snapshot("catalog")
    click("添加模型")
    field("搜索模型").fill("nova-pro")
    expect(rows).to_have_count(3)
    for label in ["北辰 · Nova Pro", "港湾 · Nova Pro", "原网关"]:
        expect(panel).to_contain_text(label)
    click("添加 ch-relay-harbor--nova-pro")
    expect(count).to_have_text("已选 7 个")
    click("Codex 配置")
    expect(dialog).to_contain_text("放弃未保存")
    click("取消")
    expect(field("保留 ch-relay-harbor--nova-pro")).to_be_checked()
    click("只看已选")
    click("取消全选")
    expect(button("应用更改")).to_be_disabled()
    click("撤销 north-nova-pro")
    expect(field("替代模型")).to_have_value("")
    expect(button("应用更改")).to_be_disabled()
    field("替代模型").select_option("north-nova-pro")
    click("应用更改")
    expect(dialog).to_contain_text("Codex 默认模型")
    expect(dialog).to_contain_text("新会话")
    expect(dialog.locator(".selection-changes").last).to_contain_text("gpt-5.5 → north-nova-pro")
    snapshot("replacement")
    click("取消")
    click("全选结果")
    click("添加模型")
    click("添加 ch-relay-harbor--nova-pro")
    expect(count).to_have_text("已选 7 个")
    expect(field("替代模型")).to_be_hidden()
    click("应用更改")
    expect(dialog).to_contain_text("新会话按模型分流")
    dialog.locator("summary").click()
    expect(dialog).to_contain_text("ch-relay-harbor--nova-pro")
    expect(dialog).to_contain_text("north-nova-pro")
    expect(dialog).not_to_contain_text(re.compile(r"x-codex-relay|[0-9a-f-]{72}"))
    if mobile:
        # Swipe the actual preview without automatic locator scrolling.
        content = dialog.locator(".dialog-content")
        box = content.bounding_box()
        session = page.context.new_cdp_session(page)
        for event, y in [("touchStart", .8), ("touchMove", .5), ("touchMove", .2), ("touchEnd", None)]:
            if y is None:
                page.wait_for_timeout(150)  # Release without starting a fling.
            points = [] if y is None else [{"x": width / 2, "y": box["y"] + box["height"] * y}]
            session.send("Input.dispatchTouchEvent", {"type": event, "touchPoints": points})
        page.wait_for_function("document.querySelector('dialog[open] .dialog-content').scrollTop > 0")
        session.detach()
        expect(button("确认应用")).to_be_in_viewport(ratio=1)
    snapshot("preview")
    click("取消")
    expect(dialog).to_have_count(0)
    expect(button("恢复上一版")).to_have_count(0)
    click("应用更改")
    click("确认应用")
    expect(page.locator(".success")).to_contain_text("已更新 Codex")
    expect(count).to_have_text("已选 7 个")
    expect(rows).to_have_count(7)
    expect(field("保留 ch-relay-harbor--nova-pro")).to_be_checked()
    expect(panel).to_contain_text("待重载")
    snapshot("agent")
    click("配置 Codex 中转")
    expect(field("Codex Home")).to_be_disabled()
    expect(field("默认供应商")).to_have_count(0)
    expect(field("同时更新 Host 新会话和委派")).to_have_count(0)
    expect(page.locator(".catalog-list")).to_have_count(0)
    expect(button("单一默认线路")).to_have_count(0)
    expect(route).to_contain_text("north-gateway / nova-pro")
    expect(route).to_contain_text("新会话 · gpt-5.5")
    snapshot("active")
    click("管理 Codex 模型")
    expect(count).to_have_text("已选 7 个")
    click("供应商")
    click("用于 Agent")
    expect(field("切换 Agent").locator("option[value=codex]")).to_contain_text("已接入")
    expect(page.locator(".agent-side .count")).to_have_text("1 个已接入")
    expect(field("模型来源")).to_have_value("relay:north")
    snapshot("source")
    click("返回供应商")
    click("编辑 nova-pro")
    field("前缀").fill("北辰二号 · ")
    click("完成编辑")
    click("保存供应商")
    expect(page.locator(".agent-source")).to_contain_text("待同步")
    page.reload()
    click("管理 Codex 模型")
    expect(panel).to_contain_text("待同步")
    expect(panel).to_contain_text("北辰二号 · Nova Pro")
    click("应用更改")
    dialog.locator("summary").click()
    expect(dialog).to_contain_text("北辰二号 · Nova Pro")
    click("确认应用")
    expect(page.locator(".success")).to_contain_text("已更新 Codex")
    expect(panel).not_to_contain_text("待同步")
    click("删除 ch-relay-harbor--nova-pro")
    click("应用更改")
    expect(dialog.locator(".selection-changes")).to_contain_text("港湾 · Nova Pro")
    click("确认应用")
    expect(count).to_have_text("已选 6 个")
    page.reload()
    click("Agent")
    expect(rows).to_have_count(6)
    expect(field("保留 north-nova-pro")).to_be_checked()
    expect(field("保留 ch-relay-harbor--nova-pro")).to_have_count(0)
    click("添加模型")
    expect(field("保留 ch-relay-harbor--nova-pro")).not_to_be_checked()
    click("恢复上一版")
    dialog.get_by_role("button", name="恢复上一版").click()
    expect(page.locator(".success")).to_contain_text("已恢复 Codex")
    expect(count).to_have_text("已选 7 个")
    expect(field("保留 ch-relay-harbor--nova-pro")).to_be_checked()
    click("配置 Codex 中转")
    click("退出多中转")
    expect(dialog).to_contain_text("恢复原网关")
    click("退出并恢复原网关")
    expect(page.locator(".success")).to_contain_text("已退出多中转")
    expect(field("默认供应商")).to_have_value("keep")
    expect(field("Codex Home")).to_be_enabled()
    # Switching the editor alone must leave the actual gateway and backup intact.
    click("多中转 · 按模型选择")
    expect(button("管理 Codex 模型")).to_be_visible()
    expect(page.locator(".catalog-list")).to_have_count(0)
    expect(button("退出多中转")).to_have_count(0)
    click("单一默认线路")
    expect(field("默认供应商")).to_have_value("keep")
    expect(field("同时更新 Host 新会话和委派")).not_to_be_checked()
    click("恢复上一版")
    dialog.get_by_role("button", name="恢复上一版").click()
    expect(page.locator(".success")).to_contain_text("已恢复")
    expect(button("退出多中转")).to_be_visible()


def run(browser, screenshots, width, height, multi=True):
    args = ["node", str(Path(__file__).with_name("providers-server.mjs"))]
    if multi:
        args.append("--multi")
    with Popen(args, stdin=PIPE, stdout=PIPE, text=True, encoding="utf8") as server:
        page = browser.new_page(viewport={"width": width, "height": height}, has_touch=width < 700, is_mobile=width < 700)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(5500)
        try:
            page.goto(json.loads(server.stdout.readline())["origin"])
            exercise(page, screenshots, width, multi)
            assert not errors, errors
            print(width, "multi" if multi else "single", "PASS", flush=True)
        except Exception:
            page.screenshot(path=screenshots / f"{width}-failed.png")
            raise
        finally:
            page.close()
            if server.poll() is None:
                server.stdin.write("stop\n")
                server.stdin.flush()


if __name__ == "__main__":
    screenshots = Path(mkdtemp(prefix="providers-multi-"))
    print("Screenshots", screenshots, flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        for size in [(320, 540), (390, 844), (1320, 850)]:
            run(browser, screenshots, *size)
        run(browser, screenshots, 390, 844, multi=False)
        browser.close()
