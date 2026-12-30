"""Headless test driven by test_table_host.py. HTTP never leaves the fixture."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import wave

from playwright.sync_api import sync_playwright, expect


lost_receipt = False
lost_reply = False


def respond(route):
    global lost_receipt, lost_reply
    req = route.request
    drop = False
    if req.resource_type == "document":
        return route.fulfill(content_type="text/html", body='<!doctype html><html lang="zh"><body></body></html>')
    if req.url.split("?")[0] == "http://127.0.0.1/api/characters":
        system = "dnd-5e" if os.getenv("ARKHAM_HOST_DND") == "1" else "call-of-cthulhu-7e"
        return route.fulfill(json={"characters": [dict(id=str(i), name=name, schema_ref=system)
                                                  for i, name in enumerate(["安娜", "路易"])]})
    if any(f"/audio/{name}/file" in req.url for name in ("rain", "score", "door", "bell")):
        # Exercise Chrome's decoder and playback clock without audible output.
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wav:
            wav.setparams((1, 2, 8000, 0, "NONE", ""))
            wav.writeframes(bytes(32000))
        return route.fulfill(content_type="audio/wav", body=buf.getvalue())
    if "/maps/clockmap/file" in req.url:
        return route.fulfill(content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg" width="180" height="50"><path stroke="#ca4" fill="none" d="M10 45H170M70 45V25L90 5L110 25V45M80 45V30H100V45"/></svg>')
    assert "secretmap" not in req.url
    if not req.url.startswith("http://127.0.0.1/api/table/"):
        return route.abort()
    if req.method == "PUT" and req.url.endswith("/library"):
        change = req.post_data_json
        assert "confirmedOnly" not in change
        doc = change.get("value") or {}
        turns = doc.get("turns") or []
        if (change.get("kind") == "sessions" and not doc.get("hostPending") and doc.get("hostEnded") and not lost_receipt
                and turns and turns[-1].get("speaker") == "本次回顾"):
            drop = not lost_receipt and os.getenv("ARKHAM_HOST_LIVE") != "1"
            # The receipt is still held here. No positive UI confirmation is allowed yet.
            assert req.frame.locator("article.assistant").count() < sum(
                t["role"] == "assistant" for t in turns)
    print(json.dumps([req.method, req.url.split("/api")[1], req.post_data]), flush=True)
    status, body = json.loads(sys.stdin.readline())
    if (not lost_reply and os.getenv("ARKHAM_HOST_LIVE") != "1" and status == 200
            and req.method == "POST" and req.url.endswith("/host") and body.get("inventory")):
        lost_reply = True
        return route.abort("connectionreset")
    if drop and status == 200:
        lost_receipt = True
        return route.abort("connectionreset")
    route.fulfill(status=status, json=body)


bundle = json.loads(subprocess.check_output(
    [os.environ.get("ARK_NODE", "node"), "scripts/host-probe.mjs"],
    cwd=Path(__file__).resolve().parents[1], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)))
with sync_playwright() as api:
    browser = api.chromium.launch(channel="chrome", headless=True, args=["--disable-background-networking"])
    width = int(os.getenv("ARKHAM_HOST_WIDTH", "390"))
    context = browser.new_context(viewport={"width": width, "height": 800}, has_touch=width < 500,
                                  reduced_motion="reduce" if width < 500 else "no-preference")
    page = context.new_page()
    page.add_init_script("""window.tracks = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function() {
          if (this.src.includes('/audio/')) window.tracks.push(this);
          return play.call(this);
        }""")
    page.set_default_timeout(6000)
    page.on("pageerror", lambda e: print(e, file=sys.stderr))
    page.route("**/*", respond)

    def open_game(path="/play?session=s", target=page):
        target.goto("about:blank")
        target.goto("http://127.0.0.1" + path)
        target.add_style_tag(content=bundle["css"])
        target.add_style_tag(content="body{display:flex;flex-direction:column;height:100dvh}")
        target.add_script_tag(content=bundle["js"])

    def click(label):
        target = page.get_by_role("button", name=label, exact=True)
        target.tap() if width < 500 else target.click()

    def shot(name):
        page.wait_for_timeout(260)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if os.getenv("ARKHAM_HOST_SHOTS"):
            page.screenshot(path=Path(os.environ["ARKHAM_HOST_SHOTS"]) / f"host-{width}-{name}.png",
                            animations="disabled")

    try:
        open_game(os.environ["ARKHAM_TEST_MISSING"])
        expect(page.get_by_role("alert")).to_contain_text("失落的灯塔")
        shot("missing")
        open_game(os.environ["ARKHAM_TEST_NEW"])
        expect(page.get_by_text("新存档 · 选择玩法")).to_be_visible()
        cards = page.get_by_label("绑定角色卡")
        cards.first.select_option("0")
        shot("setup")
        click("添加队友")
        expect(page.get_by_text("队友 1", exact=True)).to_be_visible()
        cards.nth(1).select_option("1")
        expect(cards.nth(1).locator("option[value='0']")).to_have_count(0)
        expect(page.get_by_role("button", name="进入跑团", exact=True)).to_be_enabled()
        shot("companion")
        click("移除")
        expect(page.get_by_text("队友 1", exact=True)).not_to_be_visible()
        open_game(os.environ["ARKHAM_TEST_CHOICES"])
        expect(page.locator(".lb-save")).to_have_count(2)
        shot("choices")
        page.locator(".lb-save").filter(has_text="另一场雨夜").press("Enter")
        expect(page.get_by_role("dialog")).to_contain_text("另一场雨夜")
        opening = os.getenv("ARKHAM_HOST_OPENING") == "1"
        modified = os.getenv("ARKHAM_HOST_EDGE") == "1"
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            open_game("/test-campaign")
            page.get_by_role("combobox").select_option("second")
            shot("campaign")
            page.get_by_role("link", name="进入存档").click()
            expect(page.get_by_role("dialog")).to_contain_text("远航")
            click("连接并主持")
            expect(page.get_by_role("button", name="AI 主持", exact=True)).to_be_enabled()
            expect(page.get_by_role("button", name="AI 主持", exact=True)).to_have_attribute("aria-pressed", "true")
            trial = page.get_by_label("输入", exact=True)
            trial.fill("按约定奖励骰，我先试试。")
            trial.press("Enter")
            click("放弃检定")
            expect(page.get_by_role("button", name="放弃检定")).to_have_count(0)
            expect(page.locator("article.rolled")).to_have_count(0)
            panel = page.context.new_page()
            panel.set_default_timeout(6000)
            panel.route("**/*", respond)
            open_game("/test-connections", panel)
            expect(panel.get_by_text("另一场雨夜", exact=False)).to_be_visible()
            expect(panel.locator("body")).not_to_contain_text("松针")
            assert panel.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if os.getenv("ARKHAM_HOST_SHOTS"):
                panel.screenshot(path=Path(os.environ["ARKHAM_HOST_SHOTS"]) / f"host-{width}-connections.png")
            panel.get_by_role("button", name="停止主持").click()
            expect(panel.get_by_role("button", name="停止主持")).to_have_count(0)
            expect(page.get_by_role("button", name="AI 已暂停")).to_be_visible()
            panel.close()
            expect(page.get_by_role("button", name="放弃检定")).to_have_count(0)
            click("AI 已暂停")
            expect(page.get_by_role("dialog")).to_contain_text("正式战役已更新（4 → 5）")
            expect(page.get_by_role("link", name="核对正式战役")).to_have_attribute("href", "/campaigns/trial/overview")
            shot("conflict")
            page.keyboard.press("Escape")
            expect(page.get_by_role("dialog")).not_to_be_visible()
            click("AI 已暂停")
            click("按原分支续跑")
            expect(page.get_by_role("button", name="AI 主持", exact=True)).to_have_attribute("aria-pressed", "true")
            click("AI 主持")
            click("停止主持")
        open_game(os.environ["ARKHAM_TEST_RESUME"])
        expect(page.get_by_role("dialog")).to_contain_text("钟楼")
        expect(page.locator('[role="dialog"]:focus-within')).to_have_count(1)
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).not_to_be_visible()
        expect(page.get_by_role("button", name="AI 已暂停")).to_be_visible()
        shot("idle")
        click("AI 已暂停")
        expect(page.get_by_role("button", name="切回内置主持")).to_be_visible()
        shot("dialog")
        page.get_by_label("连接方式").select_option("mcp")
        expect(page.get_by_label("Bearer 密钥")).to_have_attribute("type", "password")
        expect(page.get_by_label("MCP 地址")).to_have_value("http://127.0.0.1/api/table/host/mcp")
        copy_button = page.get_by_role("button", name="复制密钥")
        expect(copy_button).to_be_in_viewport(ratio=1)
        assert page.get_by_role("dialog").evaluate("el => [...el.querySelectorAll('div')].every(d => d.scrollWidth <= d.clientWidth + 1)")
        shot("pair")
        page.get_by_label("连接方式").select_option("local")
        expect(page.locator('[role="dialog"]:focus-within')).to_have_count(1)
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).not_to_be_visible()
        if width >= 500:
            expect(page.get_by_role("button", name="AI 已暂停", exact=True)).to_be_focused()
        click("AI 已暂停")
        media = os.getenv("ARKHAM_HOST_LIVE") != "1" and os.getenv("ARKHAM_HOST_DND") != "1"
        if media:
            opt = page.get_by_role("checkbox", name="允许播放模组音频")
            expect(opt).not_to_be_checked()
            opt.check()
            book = page.get_by_role("checkbox", name="规则示例")
            expect(book).not_to_be_checked()
            book.focus()
            page.keyboard.press("Space")
            expect(book).to_be_checked()
            shot("book")
        click("连接并主持")
        expect(page.get_by_role("button", name="AI 主持", exact=True)).to_have_attribute("aria-pressed", "true")
        field = page.get_by_label("输入", exact=True)
        dnd = os.getenv("ARKHAM_HOST_DND") == "1"
        if opening:
            expect(page.locator("article.assistant")).to_have_count(1, timeout=120000)
        field.fill("我跨越断桥，请进行敏捷属性检定，DC 13。" if dnd else
                   ("按约定奖励骰，" if modified else "") + "我贴着门听，请进行普通聆听检定。")
        field.press("Enter")
        label = "敏捷 +2 · DC 13" if dnd else "普通 · 聆听 50"
        if modified:
            label = ("优势 · " if dnd else "奖励1 · ") + label
        button = page.get_by_role("button", name=label)
        button.wait_for(timeout=120000)
        if modified and not dnd:
            expect(page.locator("article.system").last).to_contain_text("临时裁定")
        shot("check")
        if media:
            expect(page.get_by_role("img", name="钟楼外观")).to_be_visible()
            expect(page.locator("article.system").last).to_contain_text("第2天 00:05")
            page.wait_for_function("tracks.length === 4 && tracks.every(t => t.currentTime > 0)")
            assert page.evaluate("tracks.filter(t => t.loop).length === 2 && new Set(tracks.map(t => t.src)).size === 4")
            assert page.evaluate("tracks[0].loop && tracks[0].volume === 0.25 && !tracks[0].paused")
            click("静音场景音频")
            page.wait_for_function("tracks.every(t => t.paused && !t.hasAttribute('src'))")
            expect(page.get_by_role("button", name="静音场景音频")).to_have_attribute("aria-pressed", "true")
            click("静音场景音频")
            page.wait_for_function("tracks.length === 6 && tracks.slice(4).every(t => t.loop && t.currentTime > 0)")
            click("静音场景音频")
            page.wait_for_function("tracks.every(t => t.paused && !t.hasAttribute('src'))")
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            if not dnd:
                if width < 500:
                    click("队伍")
                toggle = page.get_by_role("button", name="战斗状态")
                toggle.tap() if width < 500 else toggle.press("Enter")
                expect(page.locator(".team-card:visible").get_by_text("耳鸣 · 剩余 2 轮", exact=True)).to_be_visible()
                expect(page.locator("body")).not_to_contain_text("松针")
                shot("condition")
                for label, detail in [("公共战利品", "银币、银币"), ("持续状态", "祝福 · 剩余 2 次行动")]:
                    pane = page.get_by_role("button", name=label)
                    pane.click()
                    expect(page.locator(".team-card:visible").get_by_text(detail, exact=True)).to_be_visible()
                    pane.click()
                toggle.click()
                if width < 500:
                    page.locator(".pt-panel").get_by_role("button", name="关闭", exact=True).tap()
                    expect(toggle).not_to_be_visible()
            channel = page.get_by_label("交互方式")
            channel.select_option(label="笔记")
            field.fill("玩家的私密假说")
            field.press("Enter")
            expect(page.get_by_text("玩家的私密假说")).to_be_visible()
            channel.select_option(label="行动")
            field.fill("/r 1d6")
            field.press("Enter")
            expect(page.locator("article.rolled")).to_have_count(1)
            channel.select_option(label="询问")
            field.fill("现在需要检定吗？")
            field.press("Enter")
            expect(page.get_by_text("请使用下方的检定按钮。")).to_be_visible()
            expect(button).to_be_enabled()
            click("AI 主持")
            click("停止主持")
            click("AI 已暂停")
            click("连接并主持")
            expect(button).to_be_enabled()
        extra = 0 if os.getenv("ARKHAM_HOST_LIVE") == "1" else 1
        if width < 500:
            button.tap()
        else:
            button.dblclick()
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            page.get_by_text("上次行动待回应").wait_for()
            page.reload()
            page.add_style_tag(content=bundle["css"])
            page.add_style_tag(content="body{display:flex;flex-direction:column;height:100dvh}")
            page.add_script_tag(content=bundle["js"])
            click("继续主持")
            expect(page.get_by_role("dialog")).to_contain_text("未找到完整回应")
            click("连接并主持")
            page.get_by_text("上次行动待回应").wait_for()
            assert lost_reply
            click("继续主持")
            expect(page.get_by_role("dialog")).to_contain_text("已有完整回应")
            shot("replay")
            click("连接并主持")
        expect(page.locator("article.assistant")).to_have_count(2 + extra + int(opening), timeout=120000)
        expect(page.locator("article.rolled")).to_have_count(1 + extra)
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            expect(page.locator("article.system").last).to_contain_text("蓝鹭徽章")
            page.locator("article.assistant").get_by_role("button",name="银质怀表 · 短链").click()
            click("翻面")
            page.keyboard.press("Escape")
            expect(page.get_by_role("dialog")).to_have_count(0)
            if width < 500:
                click("队伍")
            backpack = page.locator(".team-card:visible").get_by_role("button",name="背包")
            backpack.click()
            for name,face in [("短链","转回正面"),("长链","翻面")]:
                page.locator(".team-card:visible").get_by_role("button",name="银质怀表 · "+name).click()
                expect(page.get_by_role("dialog").get_by_role("button",name=face)).to_be_visible()
                page.keyboard.press("Escape")
                expect(page.get_by_role("dialog")).to_have_count(0)
            backpack.click()
            if width < 500:
                page.locator(".pt-panel").get_by_role("button",name="关闭",exact=True).tap()
                expect(backpack).not_to_be_visible()
            expect(page.locator("article.system").last).to_contain_text("移除")
            if not dnd:
                expect(page.locator("article.system").last).to_contain_text("已结束")
                expect(page.locator("article.system").last).to_contain_text("已解除")
        shot("answer")
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            page.locator("article.system").last.get_by_role("button", name="旧邮戳", exact=True).click()
            card = page.locator(".pt-panel .record-result").filter(has_text="徽章背面")
            expect(card).to_contain_text("敏捷检定" if dnd else "聆听检定")
            expect(card).to_contain_text("安娜")
            shot("clue")
            page.keyboard.press("Escape")
            expect(card).not_to_be_visible()
        click("AI 主持")
        page.get_by_role("checkbox", name="先生成本次回顾", exact=False).check()
        shot("stop")
        click("停止主持")
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            page.get_by_role("button", name="核对保存结果").wait_for()
            expect(page.locator("article.assistant")).to_have_count(2 + extra + int(opening))
            click("核对保存结果")
        expect(page.get_by_role("button", name="AI 已暂停").or_(
            page.get_by_text("上次行动待回应"))).to_be_visible(timeout=150000)
        assert not page.get_by_text("上次行动待回应").is_visible()
        expect(page.locator("article.assistant").last).to_contain_text("本次回顾")
        shot("recap")
        open_game()
        expect(page.get_by_role("button", name="AI 已暂停")).to_be_visible()
        expect(page.locator("article.assistant")).to_have_count(3 + extra + int(opening))
        expect(page.locator("article.rolled")).to_have_count(1 + extra)
        if os.getenv("ARKHAM_HOST_LIVE") != "1":
            expect(page.locator("article.system").last).to_contain_text("蓝鹭徽章")
            combat = page.locator("article.system").filter(has_text="战斗")
            expect(combat).to_have_count(0 if dnd else 2)
            if not dnd:
                expect(combat.first).to_contain_text("第 1 轮")
                expect(combat.last).to_contain_text("已结束")
            expect(page.locator("body")).not_to_contain_text("松针")
            assert lost_receipt
            click("AI 已暂停")
            click("手动主持")
            field.fill("守卫举起了灯。")
            field.press("Enter")
            expect(page.locator("article.assistant").last).to_contain_text("守卫举起了灯。")
            channel.select_option(label="更正裁定")
            field.fill("沿用骰点，保留门外足迹。")
            field.press("Enter")
            expect(page.locator("article.system").last).to_contain_text("条检定 · 沿用骰点")
            expect(page.locator("article.rolled")).to_have_count(1 + extra)
            channel.select_option(label="更正 MP")
            field.fill("6")
            field.press("Enter")
            expect(page.locator("article.system").last).to_contain_text("MP 7 → 6")
            channel.select_option(label="更正场景")
            field.fill("Lighthouse · 旧码头")
            field.press("Enter")
            expect(page.locator("article.system").last).to_contain_text("旧码头")
            shot("manual")
            open_game()
            expect(page.locator("article.system").last).to_contain_text("旧码头")
            click("手动主持")
            click("连接并主持")
            expect(page.get_by_role("button", name="AI 主持", exact=True)).to_have_attribute("aria-pressed", "true")
            field.fill("看看四周")
            field.press("Enter")
            expect(page.locator("article.assistant").last).to_contain_text("码头上只有灯光。")
            shot("resumed")
    except Exception:
        print(page.locator("body").inner_text()[:900], file=sys.stderr)
        raise
    finally:
        browser.close()
