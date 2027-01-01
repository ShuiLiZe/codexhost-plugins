"""Exercise native touch scrolling with the real page and local fixture backend."""
import json
from pathlib import Path
from subprocess import PIPE, Popen

from playwright.sync_api import expect, sync_playwright


def swipe(page, cdp, y, distance):
    x = page.viewport_size["width"] // 2

    def touch(event, pos):
        points = [] if event == "touchEnd" else [{"x": x, "y": pos, "id": 1}]
        cdp.send("Input.dispatchTouchEvent", {"type": event, "touchPoints": points})

    touch("touchStart", y)
    for step in range(1, 11):
        touch("touchMove", y - round(distance * step / 10))
        page.wait_for_timeout(18)
    # Pause before release so that the next tap is not consumed by inertia.
    page.wait_for_timeout(140)
    touch("touchEnd", 0)
    page.wait_for_timeout(140)


def check(browser, fixture, width, height, outer):
    page = browser.new_page(viewport={"width": width, "height": height}, has_touch=True, is_mobile=True)
    cdp = page.context.new_cdp_session(page)
    page.goto(fixture["origin"])
    if outer:
        # Host Web uses a scrollable flex stage around a content-sized mount.
        page.evaluate("""() => {
            const stage = document.createElement('div');
            stage.id = 'stage';
            document.body.append(stage);
            stage.append(document.querySelector('#root'));
        }""")
        page.add_style_tag(content="""
            #stage { display:flex; flex-direction:column; padding:12px; box-sizing:border-box;
                   overflow:auto; margin-top:160px; height:calc(100% - 172px) }
            #root { flex:1 0 0; height:auto; min-height:min-content; min-width:0 }
        """)
    stage = page.locator("#stage" if outer else ".cap")
    page.get_by_role("button", name="新增供应商", exact=True).first.tap()
    ident = f"touch-{width}-{height}"
    for field, value in [("供应商名称", ident), ("供应商 ID", ident),
                         ("Base URL", fixture["mockUrl"]), ("API Key", "fixture-key-only")]:
        page.get_by_label(field, exact=True).fill(value)

    def position():
        return stage.evaluate("el => el.scrollTop")

    before = position()
    swipe(page, cdp, height - 105, height // 3)
    after = position()
    print(width, height, "host" if outer else "embedded", before, "→", after)
    assert after > before, "A swipe inside the form did not scroll the active container"

    save = page.get_by_role("button", name="保存供应商", exact=True)
    for _ in range(8):
        box = save.bounding_box()
        if box["y"] + box["height"] < height - 12:
            break
        swipe(page, cdp, height - 105, height // 3)
    expect(save).to_be_in_viewport(ratio=1)
    # A locator tap would automatically scroll to the target and mask the bug.
    box = save.bounding_box()
    page.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator(".toast")).to_contain_text("已保存")
    page.reload()
    page.get_by_label("切换供应商", exact=True).select_option(ident)
    expect(page.get_by_label("供应商名称", exact=True)).to_have_value(ident)
    page.close()


if __name__ == "__main__":
    with Popen(["node", str(Path(__file__).with_name("providers-server.mjs"))],
               stdin=PIPE, stdout=PIPE, text=True, encoding="utf8") as server:
        try:
            fixture = json.loads(server.stdout.readline())
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel="chrome", headless=True)
                check(browser, fixture, 390, 844, True)
                check(browser, fixture, 320, 435, True)
                check(browser, fixture, 375, 667, False)
                browser.close()
        finally:
            if server.poll() is None:
                server.stdin.write("stop\n")
                server.stdin.flush()
