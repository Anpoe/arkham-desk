"""Headless production layout check, synthetic library only."""

import json
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
out = Path(tempfile.gettempdir())
build = json.loads(
    subprocess.check_output(
        ["node", "scripts/host-probe.mjs"], cwd=root, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)
    )
)


def respond(route):
    req = route.request
    if req.resource_type == "document":
        return route.fulfill(
            content_type="text/html", body='<!doctype html><html lang="zh"><body></body></html>'
        )
    if req.url.endswith("/table/library"):
        if req.method == "PUT":
            return route.fulfill(json={"revision": 2})
        actors = [
            dict(id=str(i), name=name, stats=dict(HP=10, MP=5), items=[])
            for i, name in enumerate(["安娜", "艾琳", "艾琳", "Professor Oliver Buckingham " * 3])
        ]
        actors[1]["location"] = "深水城 · 亡者之城西门外旧水道第一道铁门"
        actors[2]["location"] = "Waterdeep · TheOldAqueductOutsideTheCityOfTheDead"
        game = dict(
            id="s",
            moduleId="m",
            title="教堂",
            mode="solo",
            state=dict(actors=actors, scene="教堂", known=[], time="", goals=[]),
            turns=[dict(role="assistant", text="你看见了祭坛。")],
        )
        return route.fulfill(
            json=dict(
                sessions=[game],
                modules=[
                    dict(
                        id="m",
                        title="钟楼",
                        system="coc",
                        entries=[dict(id="k", kind="场景", name="教堂", text="祭坛")],
                    )
                ],
                settings={},
                revision=1,
            )
        )
    return route.abort()


with sync_playwright() as api:
    browser = api.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
    for version in ("before", "after"):
        old = os.getenv("ARKHAM_TEAM_BASELINE")
        if version == "before" and not old:
            continue
        bundle = json.loads(Path(old).read_bytes()) if version == "before" else build
        for w in [1280, 390, 320]:
            page = browser.new_page(
                viewport={"width": w, "height": 800},
                has_touch=w < 500,
                reduced_motion="reduce" if w < 500 else "no-preference",
            )
            page.set_default_timeout(3000)
            page.on("pageerror", lambda e: print(str(e)[:200]))
            page.route("**/*", respond)
            page.goto("http://127.0.0.1/play?session=s")
            page.add_style_tag(content=bundle["css"])
            page.add_style_tag(content="body{display:flex;flex-direction:column;height:100dvh}")
            page.add_script_tag(content=bundle["js"])
            page.locator(".pt-game").wait_for()

            def shot(kind):
                page.wait_for_timeout(260)
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                page.screenshot(path=out / f"team-{version}-{w}-{kind}.png")
                print(
                    version,
                    w,
                    kind,
                    page.evaluate("document.documentElement.scrollWidth"),
                    page.get_by_label("输入", exact=True).bounding_box(),
                )

            shot("game")
            if version == "after":
                page.get_by_label("交互方式").select_option("2")
                assert "艾琳 · 2" in page.get_by_role("status").filter(has_text="仅私聊").inner_text()
                shot("address")
                page.get_by_label("交互方式").select_option("行动")
            if w < 500:
                page.get_by_role("button", name="队伍", exact=True).last.tap()
            if version == "after":
                button = page.get_by_role("button", name="队友设置", exact=False).last
                if w < 500:
                    button.tap()
                else:
                    button.focus()
                    page.keyboard.press("Enter")
                assert button.get_attribute("aria-expanded") == "true"
                page.keyboard.press("Tab")
                assert page.locator("select:focus").count() == 1
            shot("team")
            if version == "after":
                button.tap() if w < 500 else button.click()
                page.wait_for_timeout(200)
            card = page.locator(".team-card:visible").nth(1)
            card.scroll_into_view_if_needed()
            shot("place")
            if version == "after":
                locations = page.locator(".team-location:visible")
                assert locations.count() == 3
                for i, loc in enumerate(locations.all()):
                    loc.scroll_into_view_if_needed()
                    assert loc.evaluate(
                        "el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight+1"
                    )
                    assert loc.locator("svg").count() == 1
                    assert loc.locator("span").evaluate("el=>getComputedStyle(el).whiteSpace==='nowrap'")
                    tip = page.locator(".team-location-tip:not([inert])")
                    if w >= 500:
                        loc.hover()
                        loc.focus()
                        assert not tip.count()
                    top = loc.bounding_box()["y"]
                    if w < 500:
                        loc.tap()
                    elif i == 0:
                        loc.click()
                    else:
                        loc.press("Enter")
                    tip.wait_for()
                    assert tip.inner_text() == loc.inner_text()
                    assert abs(top - loc.bounding_box()["y"]) < 1
                    if i < 2:
                        shot("location" + str(i))
                    if i == 0:
                        page.keyboard.press("Escape")
                    elif i == 1:
                        loc.tap() if w < 500 else loc.click()
                    else:
                        page.locator(".pt-game header strong").click()
                    tip.wait_for(state="hidden")
                    page.wait_for_timeout(180)
            page.close()
    browser.close()
