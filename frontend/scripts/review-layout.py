"""Offline layout and input smoke test. No requests leave the headless browser."""
import json
from pathlib import Path
import subprocess
import sys

from playwright.sync_api import sync_playwright, expect


def run(browser, bundle, lang, width, height, theme, reduced, output):
    page = browser.new_page(viewport={"width": width,"height":height},has_touch=width<=844,
                            reduced_motion="reduce" if reduced else "no-preference")
    page.set_default_timeout(3500)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    title = "周六团 · 雾港来信" if lang=="zh" else "Saturday · Letters from the Harbour"
    draft = dict(action="cast", revision=4, request_id="draft-123456", target="scene-212345",
                 body="",label="",plan="", selections=[{},{}])
    item = dict(draft=draft,connection="demo",can_apply=True,refs=[],names=["闸门" if lang=="zh" else "Sluice"],
                proof="example",changes={},impacts=[
                    dict(origin="local",effect="reuse",label="阿洛" if lang=="zh" else "Arlo",purpose="巡逻" if lang=="zh" else "Keep watch"),
                    dict(origin="original",effect="new",label="艾拉" if lang=="zh" else "Ayla",purpose="")])
    text="艾拉走进店铺，订购衣服" if lang=="zh" else "Ayla entered the shop and ordered clothes"
    entry=dict(id="ev",kind="fact",index=0,text=text,quote=text,source="external:"+"x"*72,
               session_number=8,names=["Ayla"],known_names=[],affected=[],place_name=title,scene_name="Gate")
    recap=dict(item,draft=dict(draft,action="recap",request_id="recap-id",memories=[entry],selections=[]),
               changes=dict(events=[entry]),impacts=[])
    blocked=dict(recap,draft=dict(recap["draft"],request_id="blocked-id"),can_apply=False,reason="laterTransfer",
                 changes=dict(holders=[dict(id="person",name="诺克",quantity=1)],latest="newer-123456"))
    panel = dict(actor="owner",generation="fixture",name=title,enabled=True,drafts=[item,recap,blocked],keys=[],results=[])
    posted=[]
    def respond(route):
        if route.request.url=="https://fixture.invalid/":
            route.fulfill(content_type="text/html",body=f'<!doctype html><html lang="{lang}" data-theme="{theme}"><body></body></html>')
        elif route.request.url.endswith("/connections"):
            route.fulfill(json=panel)
        elif route.request.url.endswith("/episodes"):
            route.fulfill(json={"actor":"owner","generation":"fixture","branches":[
                dict(id=k,title=title*4) for k in ("branch-111111","branch-222222")]})
        elif route.request.url.endswith("/decision"):
            posted.append(route.request.post_data_json)
            panel.update(drafts=[],results=[dict(action="recap",request_id="recap-id",status="applied")])
            route.fulfill(json="applied")
        else:
            route.abort()
    page.route("**/*",respond)
    page.goto("https://fixture.invalid/")
    page.add_style_tag(content=bundle["css"])
    page.add_script_tag(content=bundle["js"])
    trigger=page.locator("button.stage-link")
    trigger.tap() if width<=844 else trigger.click()
    dialog=page.get_by_role("dialog")
    expect(dialog).to_contain_text(title)
    page.wait_for_timeout(250)
    assert dialog.evaluate("(el)=>el.scrollWidth<=el.clientWidth+1 && [...el.querySelectorAll('section')].every(s=>s.scrollWidth<=s.clientWidth+1)")
    if output and width in (320,390,1440):
        dest=Path(output)
        dest.mkdir(exist_ok=True,parents=True)
        page.screenshot(path=dest/f"{lang}-{width}-{theme}.png")
    choices=dialog.locator("section").first.get_by_role("checkbox")
    if choices.count():
        first=choices.first
        if width<=844:
            first.tap()
        else:
            first.focus()
            page.keyboard.press("Space")
        expect(first).not_to_be_checked()
    toggle=dialog.locator(".connection-toggle").last
    toggle.click()
    expect(toggle).to_have_attribute("aria-expanded","true")
    page.wait_for_timeout(200)
    assert dialog.evaluate("(el)=>el.scrollWidth<=el.clientWidth+1")
    grants=dialog.locator(".review-grants")
    grants.get_by_role("checkbox").last.check()
    selects=dialog.locator("select")
    selects.nth(1).select_option("branch-111111")
    selects.nth(2).select_option("branch-222222")
    assert selects.nth(2).locator("option").count()==2
    expect(dialog).to_contain_text("诺克 × 1")
    assert not dialog.evaluate("el=>el.innerText.includes('hostConnection.')")
    event=dialog.locator(".review-event")
    check=event.get_by_role("checkbox")
    check.uncheck()
    approve=dialog.locator("section").nth(1).locator(".connection-controls button").last
    expect(approve).to_be_disabled()
    check.check()
    event.get_by_role("button").click()
    event.locator("textarea").fill(text+"!")
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    trigger.click()
    expect(event.locator("textarea")).to_have_value(text+"!")
    expect(choices.first).not_to_be_checked()
    if width in (1440,390):
        # Simulate an owner update between the local edit and server refresh.
        panel.update(revision=5)
        recap.update(can_apply=False,reason="changed")
        dialog.get_by_role("button",name="刷新" if lang=="zh" else "Refresh").click()
        expect(dialog).to_contain_text("4 → 5")
        expect(dialog).to_contain_text(text+"!")
        expect(dialog.locator("section").nth(1).locator(".connection-controls button")).to_have_count(1)
        panel.update(revision=4)
        recap.update(can_apply=True,reason=None)
        dialog.get_by_role("button",name="刷新" if lang=="zh" else "Refresh").click()
        expect(event.locator("textarea")).to_have_value(text+"!")
    assert dialog.evaluate("(el)=>el.scrollWidth<=el.clientWidth+1 && [...el.querySelectorAll('section')].every(s=>s.scrollWidth<=s.clientWidth+1)")
    approve.tap() if width<=844 else approve.click()
    expect(event).to_have_count(0)
    assert posted[0]["revisions"]==[dict(index=0,text=text+"!")] and posted[0]["selected"]==[0]
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(trigger).to_be_focused()
    history=page.locator(".campaign-history")
    history.get_by_role("button").click()
    expect(history.locator("article")).to_have_count(2)
    history.get_by_role("searchbox").fill("Ayla")
    expect(history.locator("article")).to_have_count(1)
    expect(history).to_contain_text("Gate")
    history.get_by_role("searchbox").fill("")
    history.get_by_role("checkbox").check()
    expect(history.locator("article")).to_have_count(1)
    assert not history.evaluate("el=>el.innerText.includes('hostConnection.')")
    history.get_by_role("button").click()
    expect(history.get_by_role("searchbox")).to_have_count(0)
    assert history.locator("input[type=search]").evaluate("el=>{el.focus();return document.activeElement!==el}")
    assert not errors,errors
    page.close()
    print(lang,width,height,theme,reduced,"passed")


def main():
    bundle=json.loads(subprocess.check_output(["node","scripts/review-layout.mjs"],
                      cwd=Path(__file__).resolve().parents[1],
                      creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0)))
    with sync_playwright() as api:
        browser=api.chromium.launch(headless=True,channel="chrome",args=["--disable-background-networking"])
        for lang in ("zh","en"):
            for w,h in [(1440,900),(390,844),(320,640),(844,390),(767,760),(768,760),(640,760),(641,760)]:
                run(browser,bundle,lang,w,h,"light" if w in (390,641,767) else "dark",
                    w in (320,640,768),sys.argv[1] if len(sys.argv)>1 else "")
        browser.close()


if __name__=="__main__":
    main()
