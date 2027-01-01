"""Render the two page emblems with the same paths and colors as the header."""
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    for plugin, css_class in [("codex-api-providers", "cap"), ("codex-model-guard", "mg")]:
        src = root / plugin
        page = browser.new_page(viewport={"width": 256, "height": 256}, reduced_motion="reduce")
        page.set_content(f'<main class="{css_class}"></main>')
        page.add_style_tag(path=src / "page/style.css")
        page.add_style_tag(content="""
            body {margin:0}
            main.cap,main.mg {width:256px;height:256px;overflow:hidden;background:none;padding:0}
            main .emblem {width:256px!important;height:256px;box-shadow:none!important}
        """)
        page.add_script_tag(type="module", content=(src / "page/ui.mjs").read_text("utf8")
                            + "\ndocument.querySelector('main').append(productMark());")
        page.wait_for_selector(".emblem svg path")
        assert page.locator(".emblem").bounding_box() == dict(x=0, y=0, width=256, height=256)
        out = src / "assets/icon.png"
        page.screenshot(path=out, omit_background=True)
        print(plugin, out.stat().st_size, "bytes")
        page.close()
    browser.close()
