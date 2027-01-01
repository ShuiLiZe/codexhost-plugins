"""Run the real picker entries against offline menu fixtures with Chrome and Python Playwright.

Usage: python dev/providers-picker-test.py [web|desktop]
No Host installation, running service or network access is required.
"""
import sys
from base64 import b64encode
from pathlib import Path
from tempfile import mkdtemp

from playwright.sync_api import sync_playwright


DEV = Path(__file__).resolve().parent
PICKER = DEV.parent / "codex-api-providers" / "picker"
HTML = """<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  button,input {font:16px sans-serif;padding:8px}
  body>div {margin-bottom:5px}
  button[data-highlighted] {background:gold}
  div[popover] {width:280px}
  #composer-A-model-submenu {right:340px}
  #composer-B-model-submenu {left:340px}
  .panel-header {display:flex;width:256px;font-size:13px;align-items:center}
  .panel-header button:last-of-type {margin-inline-start:auto}
  .panel-header span+span {margin-inline-start:6px}
</style>"""


def managed(page, check, snapshot):
    run = page.evaluate
    mobile = run("platform") == "web"
    run("send(access)")
    check("visible(a.menu)", ["One", "Three"])
    # Beta keeps unrelated native models. On the Web both shared labels are
    # ambiguous. Desktop can tell the approved ID apart from the rejected ID.
    check("visible(b.menu)", ["One", "Three", "Four", "Shared"] + (["Shared"] if mobile else []))
    run("clickRow(a.menu, 'Two')")
    run("clickRow(b.menu, 'Two fast')")
    check("events", [])
    run("clickRow(a.menu, 'One')")
    check("events.splice(0).map(e=>e.slice(1))", [["m1"], ["favorite", "m1"]])
    run("""send({...access,modelVisibility:[{id:'alpha',name:'Alpha',hidden:[{id:'m1',label:'One'}]}]})""")
    check("visible(a.menu)", ["Three"])
    run("only({id:'m2',label:'Two',labels:['Two fast'],ids:['m2-fast']})")
    check("visible(a.menu)", ["Two", "Two fast"] + ([] if mobile else ["Two UL"]))
    run("only()")
    check("visible(a.menu)", [])
    check('a.menu.querySelector("[role=status]").textContent.includes("没有可选")', True)
    snapshot("empty")
    run("send(access)")
    if mobile:
        badge = 'a.header.querySelector(".cap-picker-count")'
        run("""a.draw([...catalog,...Array.from({length:21},(_,i)=>['Old '+i,'old-'+i])])""")
        check("a.count.textContent", "(28)")
        check("a.count.offsetWidth", 0)
        check(badge + ".textContent", "(2)")
        check('a.header.innerText.includes("已隐藏") || a.header.innerText.includes("28")', False)
        check("document.documentElement.scrollWidth<=innerWidth", True)
        snapshot("managed")
        search = page.locator("#_r_18_-menu input")
        for query, matches in [("One", 1), ("Old", 0), ("no-match", 0), ("t", 1)]:
            search.fill(query)
            check(badge + ".textContent", f"({matches} / 2)")
            check("a.header.scrollWidth <= a.header.clientWidth", True)
            if matches == 0:
                search.press("Enter")
                search.press("Tab")
                check("events", [])
        snapshot("managed-search")
        run("only({id:'m1',label:'One'})")
        check(badge + ".textContent", "(0 / 1)")
        search.press("Enter")
        check("events", [])
        search.fill("")
        run("a.draw(catalog)")
    else:
        snapshot("managed")
        run("a.icon.dataset.agent = 'beta'")
        check("visible(a.menu)", ["One", "Three", "Four", "Shared"])
        run("a.icon.dataset.agent = 'alpha'")
    run("send()")


def roles(page, check, snapshot):
    run = page.evaluate
    mobile = run("platform") == "web"
    run("() => {window.editor = roleEditor()}")
    model = page.locator("#role-model")
    activate = model.tap if mobile else model.click
    activate()
    expected = ["默认", "One", "Three", "Shared", "Shared"]
    check("editor.visible()", expected)
    check("editor.trigger.title", "Two")  # An existing hidden value stays selected.
    check("editor.menu.scrollWidth <= editor.menu.clientWidth", True)
    snapshot("role-models")
    run("send(access)")
    check("editor.visible()", ["默认", "One", "Three"])
    run("""[...editor.menu.querySelectorAll('button')].find(b=>b.textContent==='Two').click()""")
    check("events", [])
    run('editor.agent.title="Beta"')
    check("editor.visible()", ["默认", "One", "Three", "Four", "Shared", "Shared"])
    run('editor.agent.title="Alpha"')
    run("only()")
    check("editor.visible()", ["默认"])
    run("send()")
    for key, name in [("ArrowDown", "默认"), ("ArrowDown", "One"), ("ArrowDown", "Three"),
                      ("ArrowUp", "One"), ("End", "Shared"), ("ArrowDown", "默认"), ("ArrowUp", "Shared"),
                      ("Home", "默认"), ("ArrowDown", "One")]:
        page.keyboard.press(key)
        check("editor.active()", name)
    page.keyboard.press("Enter")
    check("events.pop()", ["role-model", "m1"])
    check("editor.menu.querySelectorAll('[' + prefix + 'picker-hidden]').length", 0)
    run("editor.other.click()")
    check("editor.visible().length", 8)
    run("editor.close()")
    run("editor.trigger.parentElement.previousElementSibling.textContent = 'Modell'")
    activate()
    check("editor.visible()", expected)
    run('editor.draw([...catalog, ["Four", "unrelated"]])')
    check('editor.visible().filter(x => x === "Four").length', 2)
    run("editor.draw()")
    run('editor.agent.title = "Beta"')
    check("editor.visible()", ["默认", "Two", "Two fast", "Three", "Four", "Shared", "Shared"])
    run('editor.agent.title = "Unknown"')
    check("editor.visible().length", 8)
    run('editor.agent.title = "Alpha"')
    check("editor.visible()", expected)
    run('send({modelVisibility: [...settings.modelVisibility, {...settings.modelVisibility[0], id: "same-title"}]})')
    check("editor.visible().length", 8)
    run("send({})")
    check("editor.visible().length", 8)
    run("send()")
    check("editor.visible()", expected)
    # No aria-controls on SelectField. A different selected label is an unmatched portal.
    run('editor.trigger.title = "Unrelated"')
    check("editor.visible().length", 8)
    run('editor.trigger.title = "Two"')
    check("editor.visible()", expected)
    if mobile:
        page.locator(".role-menu button").filter(has_text="Three").tap()
        check("events.pop()", ["role-model", "m3"])
        activate()
    # A new role starts on Default. Keep one native model and one relay, then
    # add a second relay with a distinct prefix and the same upstream name.
    run("""() => {
        editor.trigger.parentElement.previousElementSibling.textContent = '模型';
        editor.trigger.title = editor.trigger.firstElementChild.textContent = '默认';
        const hidden = Array.from({length:26}, (_, i) => ['Old ' + i, 'o' + i]);
        window.roleCatalog = [['Native', 'base'], ['A · Model', 'a'], ...hidden];
        editor.draw(roleCatalog);
        window.hideOld = (count) => send({modelVisibility:[{
            id:'alpha', name:'Alpha', hidden:hidden.slice(0, count).map(([label, id]) => ({label, id}))
        }]});
        hideOld(12);
    }""")
    if mobile:
        box = page.locator(".role-menu").bounding_box()
        session = page.context.new_cdp_session(page)
        for kind, y in [("touchStart", 0.85), ("touchMove", 0.5), ("touchMove", 0.2), ("touchEnd", None)]:
            points = [] if y is None else [{"x": box["x"] + 45, "y": box["y"] + box["height"] * y}]
            session.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": points})
        page.wait_for_function("editor.menu.scrollTop > 0")
        session.detach()
    run("hideOld(26)")
    check("editor.visible()", ["默认", "Native", "A · Model"])
    run("editor.draw([...roleCatalog, ['B · Model', 'b']])")
    check("editor.visible()", ["默认", "Native", "A · Model", "B · Model"])
    snapshot("role-default")
    page.keyboard.press("End")
    page.keyboard.press("Enter")
    check("events.pop()", ["role-model", "b"])
    run("send()")
    activate()
    run("editor.destroy()")
    check("editor.menu.querySelectorAll('[' + prefix + 'picker-hidden]').length", 0)
    run("() => {window.editor = roleEditor(); editor.trigger.click()}")
    check("editor.visible()", expected)


def web(page, check, snapshot):
    run = page.evaluate
    source = b64encode((PICKER / "web.mjs").read_bytes()).decode()
    run("async url => {window.stopPicker = (await import(url)).activate(api)}",
        "data:text/javascript;base64," + source)
    run("() => {window.a = web('_r_18_', 'Alpha'); window.b = web('_r_19_', 'Beta')}")
    check("visible(a.menu)", ["One", "Three", "Shared", "Shared"])
    check("visible(b.menu)", ["Two", "Two fast", "Three", "Four", "Shared", "Shared"])
    # A pre-filter highlight far below the remaining rows must not add blank scroll space.
    run("""() => {
        a.menu.style.cssText = 'position:relative;overflow:auto;height:180px';
        const indicator = document.createElement('span');
        indicator.setAttribute('aria-hidden', 'true');
        indicator.style.cssText = 'position:absolute;top:0;height:34px;transform:translateY(880px)';
        a.menu.prepend(indicator);
        a.menu.scrollTop = 700;
    }""")
    check("a.menu.scrollHeight === a.menu.clientHeight && a.menu.scrollTop === 0", True)
    run("a.menu.firstElementChild.remove(); a.menu.removeAttribute('style')")
    badge = 'a.header.querySelector(".cap-picker-count")'
    check(badge + ".textContent", "(4)")
    check('b.header.querySelector(".cap-picker-count").textContent', "(6)")
    check("a.header.scrollWidth <= a.header.clientWidth", True)
    check(badge + '.getBoundingClientRect().right <= a.header.querySelector("button[title]").getBoundingClientRect().left', True)
    run('a.count.textContent = "其他统计"')
    check(badge + " === null", True)
    check("a.count.offsetWidth > 0", True)
    run('a.count.textContent = "(7)"')
    check(badge + ".textContent", "(4)")
    run('a.draw([...catalog, ["Alias-only", "m5-other"]])')
    check(badge + ".textContent", "(4)")
    check('visible(a.menu).includes("Alias-only")', False)
    run("a.draw(catalog)")

    page.locator('#_r_18_-models [title="Three"]').tap()
    check("events.pop()", ["_r_18_", "m3"])
    run("a.highlight(0)")
    search = page.locator("#_r_18_-menu input")
    search.focus()
    search.press("ArrowDown")
    check('a.menu.querySelector("[data-highlighted]").title', "Three")
    search.press("Enter")
    check("events.pop()", ["_r_18_", "m3"])
    search.press("ArrowUp")
    search.press("Tab")
    check("events.pop()", ["_r_18_", "m1"])
    search.fill("tw")
    check("visible(a.menu)", [])
    check('a.menu.querySelector("[role=status]").textContent.includes("没有匹配")', True)
    check(badge + ".textContent", "(0 / 4)")
    check("a.header.scrollWidth <= a.header.clientWidth", True)
    search.press("Enter")
    search.press("Tab")
    check("events", [])
    snapshot("no-results")
    search.fill("t")
    check("visible(a.menu)", ["Three"])
    check('a.menu.querySelector("[role=status]") === null', True)
    check(badge + ".textContent", "(1 / 4)")
    for key in ["Enter", "Tab"]:
        search.press(key)
        check("events.pop()", ["_r_18_", "m3"])
    search.fill("")
    managed(page, check, snapshot)

    # Reordering and role names must not cause rules to leak between composers.
    run("a.draw([...catalog].reverse())")
    check("visible(a.menu)", ["Shared", "Shared", "Three", "One"])
    run('a.agent.title = "Beta"')
    check("visible(a.menu)", ["Shared", "Shared", "Four", "Three", "Two fast", "Two"])
    run('a.agent.title = "Unknown"')
    check("visible(a.menu).length", 7)
    check(badge + " === null", True)
    run("""() => {
        a.agent.title = 'Alpha · Beta';
        const role = document.createElement('span');
        role.textContent = 'Alpha';
        a.agent.append(role);
    }""")
    check("visible(a.menu)", ["Shared", "Shared", "Four", "Three", "Two fast", "Two"])
    run('a.agent.title = "Alpha · Alpha"')
    check("visible(a.menu)", ["Shared", "Shared", "Three", "One"])
    run('a.draw([...catalog, ["Two", "other"]])')
    check('visible(a.menu).filter(x => x === "Two").length', 2)
    run("a.draw(catalog)")
    run('send({modelVisibility: [...settings.modelVisibility, {...settings.modelVisibility[0], id: "same-title"}]})')
    check("visible(a.menu).length", 7)
    run("send({})")
    check("visible(b.menu).length", 7)
    check('document.querySelectorAll("[data-cx-ext-codex-api-providers-picker-hidden]").length', 0)
    run("send()")
    check("visible(b.menu).length", 6)
    run("b.host.remove()")
    check('b.menu.querySelectorAll("[data-cx-ext-codex-api-providers-picker-hidden]").length', 0)
    # The small menu has no search field.
    run("web('tiny', 'Alpha', catalog.slice(0, 4))")
    page.locator("#tiny-model-0").focus()
    page.keyboard.press("ArrowDown")
    check("document.activeElement.title", "Three")
    page.keyboard.press("ArrowUp")
    check("document.activeElement.title", "One")
    before = run("measure().writes")
    run("""() => {
        const chat = document.createElement('section');
        document.body.append(chat);
        for (let i = 0; i < 500; i++) chat.append(document.createElement('p'));
    }""")
    check("measure().writes", before)
    snapshot("filtered")
    roles(page, check, snapshot)
    run("stopPicker()")
    check("editor.visible().length", 8)
    check("visible(a.menu).length", 7)
    check("a.count.offsetWidth > 0", True)
    check('document.querySelectorAll("[data-cx-ext-codex-api-providers-picker-refresh]").length', 0)


def desktop(page, check, snapshot):
    run = page.evaluate
    run("() => {window.define = spec => {window.stopPicker = spec.activate(api)}}")
    page.add_script_tag(path=PICKER / "desktop.js")
    run(r"() => {window.a = desktop('composer-A', 'alpha', [...catalog, ['Two UL', 'm2\u001fultrafast']])}")
    check("visible(a.menu)", ["One", "Three", "Shared"])
    search = page.locator("#composer-A-model-submenu input")
    search.focus()
    search.press("ArrowDown")
    check("document.activeElement.title", "One")
    page.keyboard.press("ArrowDown")
    check("document.activeElement.title", "Three")
    page.keyboard.press("Enter")
    check("events.pop()", ["composer-A", "m3"])
    search.fill("tw")
    check("visible(a.menu)", [])
    check('a.menu.querySelector("[role=status]").textContent.includes("没有匹配")', True)
    snapshot("no-results")
    search.fill("t")
    check("visible(a.menu)", ["Three"])
    check('a.menu.querySelector("[role=status]") === null', True)
    search.fill("not-there")
    check('a.menu.querySelector("[role=status]") === null', True)
    search.fill("")
    run("a.icon.dataset.agent = JSON.stringify(['beta', 'role', 'icon'])")
    check("visible(a.menu)", ["Two", "Two fast", "Three", "Four", "Shared", "Shared", "Two UL"])
    run('a.icon.dataset.agent = "alpha"')
    run("() => {window.b = desktop('composer-B', 'beta')}")
    check("visible(a.menu)", ["One", "Three", "Shared"])
    check("visible(b.menu).length", 6)
    check("a.menu.getBoundingClientRect().right < b.menu.getBoundingClientRect().left", True)
    managed(page, check, snapshot)
    run("b.menu.hidePopover()")
    check('b.menu.querySelectorAll("[data-cx-codex-api-providers-picker-hidden]").length', 0)
    run("a.menu.hidePopover()")
    run("a.menu.showPopover()")
    check("visible(a.menu)", ["One", "Three", "Shared"])
    run("send({})")
    check("visible(a.menu).length", 8)
    run("send()")
    check("visible(a.menu)", ["One", "Three", "Shared"])
    snapshot("filtered")
    run("a.menu.hidePopover()")
    roles(page, check, snapshot)
    run("a.menu.showPopover()")
    run("stopPicker()")
    check("editor.visible().length", 8)
    check("visible(a.menu).length", 8)


def test(browser, platform, screenshots):
    mobile = platform == "web"
    viewport = {"width": 320, "height": 740} if mobile else {"width": 1280, "height": 800}
    context = browser.new_context(locale="zh-CN", viewport=viewport, is_mobile=mobile, has_touch=mobile, offline=True)
    page = context.new_page()
    page.set_default_timeout(3500)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def check(js, expected):
        actual = page.evaluate(js)
        assert not errors, errors
        assert actual == expected, (js, actual, expected)

    def snapshot(name):
        page.screenshot(path=screenshots / f"{platform}-{name}.png")

    try:
        page.set_content(HTML)
        page.add_style_tag(path=PICKER / "style.css")
        page.evaluate("value => window.platform = value", platform)
        page.add_script_tag(path=DEV / "providers-picker-fixture.js")
        (web if mobile else desktop)(page, check, snapshot)
        check("measure().reads", 1)
        check("measure().listeners", 0)
        check("measure().mounted", 0)
        print(platform, "PASS", page.evaluate("measure()"))
    except Exception:
        snapshot("failed")
        raise
    finally:
        context.close()


if __name__ == "__main__":
    marker = "// End shared picker helpers."
    shared, end, _ = (PICKER / "web.mjs").read_text("utf8").partition(marker)
    assert end and (PICKER / "desktop.js").read_text("utf8").startswith(shared + end)
    platforms = sys.argv[1:] or ["web", "desktop"]
    if any(name not in ("web", "desktop") for name in platforms):
        raise SystemExit(__doc__)
    screenshots = Path(mkdtemp(prefix="providers-picker-"))
    print("Screenshots:", screenshots)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        try:
            for name in platforms:
                test(browser, name, screenshots)
        finally:
            browser.close()
