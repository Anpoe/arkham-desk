"""Run with python scripts/prop-probe.py from frontend; network is local to Playwright."""

from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright, expect


def main():
    output = Path("../../../output/prop-check")
    output.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        subprocess.run(["node", "scripts/prop-probe.mjs", tmp], check=True)
        bundle = Path(tmp)
        css = next(bundle.glob("*.css")).name
        browser = pw.chromium.launch(headless=True)
        for width in (320, 390, 1280):
            touch = width < 600
            page = browser.new_page(
                viewport={"width": width, "height": 760},
                has_touch=touch,
                reduced_motion="reduce" if width == 320 else "no-preference",
            )
            page.set_default_timeout(4500)
            page.on("pageerror", lambda err: print(str(err)))
            errors = []
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

            settings = dict(
                enabled=True,
                allowed=False,
                spent=0,
                limit=1,
                scope="off",
                includeWorld=False,
                items=[],
            )

            def route(r):
                url = r.request.url
                if url.endswith("/table/prop-art") and url.startswith("http://localhost/"):
                    payload = r.request.post_data_json
                    if payload.get("action") == "configure":
                        settings.update(
                            scope=payload["scope"], includeWorld=payload["includeWorld"]
                        )
                    return r.fulfill(json=settings)
                if url.startswith("http://localhost/?"):
                    return r.fulfill(
                        content_type="text/html",
                        body=(
                            '<!doctype html><html lang="zh" data-theme="'
                            + ("light" if width == 390 else "dark")
                            + '"><head><meta charset="utf-8"><link rel="stylesheet" href="/'
                            + css
                            + '"></head><body><script type="module" src="/main.js"></script></body></html>'
                        ),
                    )
                path = (bundle / url.removeprefix("http://localhost/")).resolve()
                if (
                    url.startswith("http://localhost/")
                    and path.is_relative_to(bundle.resolve())
                    and path.is_file()
                ):
                    return r.fulfill(
                        path=path,
                        content_type={
                            ".wasm": "application/wasm",
                            ".js": "application/javascript",
                        }.get(path.suffix),
                    )
                errors.append(url)
                return r.abort()

            page.route("**/*", route)

            def click(name):
                button = page.get_by_role("button", name=name)
                if touch:
                    button.tap()
                else:
                    button.click()

            for case in ("before", "watch", "long", "open", "html", "html&timeout", "effect"):
                page.goto("http://localhost/?" + case)
                if case == "effect":
                    expect(page.get_by_text("煤气灯")).to_be_visible()
                    click("跳过")
                    expect(page.get_by_text("煤气灯")).to_have_count(0)
                    continue
                click("背包")
                page.wait_for_timeout(260)
                if case in ("before", "watch"):
                    page.locator("main").screenshot(path=output / f"{width}-{case}.png")
                if case == "before":
                    continue
                click("短链")
                dlg = page.get_by_role("dialog")
                expect(dlg).to_be_visible()
                page.wait_for_timeout(200)
                assert dlg.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                if case == "open":
                    expect(page.locator(".prop-image img")).to_be_visible()
                    expect(page.get_by_role("button", name="打开表盖")).to_have_count(0)
                    page.screenshot(path=output / f"{width}-open.png")
                if case.startswith("html"):
                    assert page.locator("iframe").get_attribute("sandbox") == ""
                    expect(page.frame_locator("iframe").get_by_text("公开信")).to_be_visible()
                    click("启用本次交互")
                    if "timeout" in case:
                        expect(page.get_by_role("alert")).to_be_visible()
                    else:
                        expect(page.get_by_text("拨动0")).to_be_visible()
                        click("操作机关")
                        expect(page.get_by_text("拨动1")).to_be_visible()
                        page.screenshot(path=output / f"{width}-terminal.png")
                        click("填入行动")
                        expect(page.get_by_role("textbox")).to_have_value("拨动1")
                if case == "watch":
                    expect(page.locator(".prop-image img")).to_be_visible()
                    page.screenshot(path=output / f"{width}-front.png")
                    click("翻面")
                    page.wait_for_timeout(220)
                    page.screenshot(path=output / f"{width}-back.png")
                page.keyboard.press("Escape")
                expect(dlg).to_have_count(0)
                if not touch:
                    expect(page.get_by_role("button", name="短链")).to_be_focused()
                if case == "watch":
                    click("短链")
                    click("转回正面")
                    click("仔细观察")
                    expect(dlg).to_have_count(0)
                    assert page.evaluate("window.action") == ["inspect", "仔细观察"]
            page.goto("http://localhost/?prep")
            page.get_by_label("自动生成范围").select_option("both")
            page.get_by_role("checkbox").check()
            click("授权并保存")
            page.wait_for_timeout(600)
            assert settings["scope"] == "both" and settings["includeWorld"]
            page.screenshot(path=output / f"{width}-prep.png")
            assert page.evaluate("document.documentElement.scrollWidth") <= width
            assert not errors, errors
            page.close()
            print(width, "passed")
        browser.close()


if __name__ == "__main__":
    main()
