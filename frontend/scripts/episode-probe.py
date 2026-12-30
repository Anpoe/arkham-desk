"""Offline desktop and touch checks for the campaign excerpt dialog."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright, expect


bundle = json.loads(subprocess.check_output([os.getenv("ARK_NODE", "node"), "scripts/review-layout.mjs"],
    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)))
before = os.getenv("ARKHAM_BEFORE")
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel="chrome", headless=True)
    for width, lang in [(320, "zh"), (390, "en"), (1366, "zh")]:
        page = browser.new_page(viewport=dict(width=width, height=800), has_touch=width < 500,
                                reduced_motion="reduce" if width == 320 else "no-preference")
        page.set_default_timeout(4000)
        base = dict(actor="owner", generation="fixture", campaign_id="campaign-012456", revision=4)
        texts = ["守夜人提起灯。", "我以为他会离开。", "他把钥匙留在了钟楼。", "已收录"]
        lines = [dict(index=i, role="user" if i == 2 else "assistant", known=True,
                      text=text, adopted=i == 4) for i, text in enumerate(texts, 1)]
        branch = dict(id="branch123456", title="雨夜 · The house beyond the harbour", module="m",
                      version="test", lines=lines)
        posted = []

        def respond(route):
            req = route.request
            if req.resource_type == "document":
                return route.fulfill(content_type="text/html",
                    body=f'<html lang="{lang}"><body data-episodes="1"></body></html>')
            if req.url.endswith("/episodes"):
                if req.method == "POST":
                    posted.append(req.post_data_json)
                    return route.abort("connectionreset")
                return route.fulfill(json=dict(base, branches=[branch], history=[]))
            if req.url.endswith("/hosting"):
                return route.fulfill(json=dict(base, receipts=[dict(request_id=posted[0]["request_id"],
                    record_id="r", session_id="session")], records=[dict(id="r", session_id="session",
                    body=texts[0]+"\n\n"+texts[2])]))
            return route.abort()

        def shot(label):
            page.wait_for_timeout(230)
            assert dialog.evaluate("d => d.scrollWidth <= d.clientWidth+1")
            page.screenshot(path=Path(tempfile.gettempdir()) / f"episode-{width}-{label}.png")

        page.route("**/*", respond)
        page.goto("https://fixture.invalid/")
        page.add_style_tag(content=bundle["css"])
        page.add_script_tag(content=bundle["js"])
        dialog = page.get_by_role("dialog")
        trigger = page.locator("button.stage-link")
        trigger.tap() if width < 500 else trigger.press("Enter")
        dialog.locator("select").first.select_option(branch["id"])
        rows = dialog.locator(".episode-row")
        expect(rows.last).to_be_disabled()
        rows.first.click()
        rows.nth(2).click()
        dialog.locator("select").last.select_option("session")
        shot("before" if before else "select")
        if not before:
            dialog.get_by_role("button", name="核对片段" if lang == "zh" else "Review excerpt").click()
            toggle = dialog.get_by_role("checkbox").nth(1)
            toggle.tap() if width < 500 else toggle.press("Space")
            expect(toggle).not_to_be_checked()
            shot("review")
            assert not posted
            dialog.get_by_role("button", name="确认追加至" if lang == "zh" else "Append to").click()
            expect(dialog).not_to_be_visible()
            assert len(posted) == 1 and posted[0]["indexes"] == [1, 3]
        page.close()
    browser.close()
