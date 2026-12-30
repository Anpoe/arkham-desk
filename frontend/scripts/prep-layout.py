"""Offline Playwright check of the real preparation panel, using synthetic owner data."""

from pathlib import Path
import json
import subprocess
import sys
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
out = root / "output" / "playwright"
out.mkdir(parents=True, exist_ok=True)
builder = (root / "scripts/review-layout.mjs").read_text(encoding="utf-8")
source = (
    builder[: builder.index("      import Panel")]
    + """
      import AutoPrep from '../src/views/table/AutoPrep'
      import api from '../src/api/client'
      import ReviewDialog from '../src/views/table/ReviewDialog'
      import '../src/views/table/notes.css'
      import '../src/views/table/records.css'
      import {Outlet, Routes, Route} from 'react-router-dom'
      import '../src/index.css'
      import '../src/views/table/folio.css'
      import '../src/views/table/archiveEditor.css'
      import '../src/views/table/prep.css'
      const result={id:'task',visual:{checked:12,total:12,used:2},spec:{module:'m',automatic:true,max_requests:20},stage:'delivered',audit:{cards:19},
          used:8,state:'completed',offset:8,size:8,created:1798588800,version:'v',card:{blockers:[],warnings:[],minimum:1,rules:'CoC 7',materials:'文字'}}
      const report={coverage:[{index:0,page:1,cards:3,reading:'调查钟楼。',review:'已核对手册与引文。'}],issues:[],plan:{overview:'旧港的钟声再度响起。调查员需要核对管家的口供和地下室的脚印，判断失踪者的去向。',
        timeline:['第一夜，港口关闭。','翌日清晨，钟楼传来脚步声。'],tools:{地图:'原作未提供可核对的建筑平面图。',日程:'核对第二夜钟声的触发条件。'}},
        rehearsal:{opening:'从港口开始。',failure:'没有听清时保留值班簿路线。'},
        audit:{simulation:{checks:3,untested:1,blockers:[],risks:[]},toolResults:{资料:19,地图:false,日程:1,展示:2,遭遇:0,随机表:0}}}
      const sheet=document.createElement('canvas')
      sheet.width=320;sheet.height=230
      const ctx=sheet.getContext('2d')
      ctx.fillStyle='#deceb0';ctx.fillRect(0,0,320,230)
      ctx.fillStyle='#726654';ctx.fillRect(35,16,115,166)
      ctx.fillStyle='#a89777';ctx.fillRect(47,30,91,135)
      ctx.fillStyle='#716350';ctx.font='18px serif';ctx.fillText('Harbour   1924',80,210)
      for(let i=0;i<9;i++) ctx.fillRect(166,32+i*16,123-(i%3)*14,3)
      const thumb=sheet.toDataURL('image/jpeg').split(',')[1]
      const mapSheet={id:'s',title:'雾港医院 · 一层与接待台 Harbour Hospital',variant:'主持原图',page:12,kind:'PDF',status:'待核',mode:'探索',issues:['核对入口与通道'],scenes:[],exits:[],battle:'待定位',width:320,height:230}
      const rooms=[{id:'a',name:'接待台',floor:1,points:[[2,2],[12,2],[12,14],[2,14]],source:'第 12 页'},{id:'b',name:'档案室',floor:1,points:[[12,2],[28,2],[28,15],[12,15]]}]
      const plan={rooms,start:'a',grid:'free',links:[{id:'p',kind:'door',a:'a',b:'b',source:'第 12 页'}],offset:[0,0],pixels:10,walls:[],lights:[],portals:[]}
      const trial={checks:['入口玩家投影'],player:{rooms:[{...rooms[0],visible:true,name:'所在区域'}],links:[],focus:'a',current:'a',grid:'free',tokens:[]}}
      let proposal
      const before={id:'a',version:1,title:'威廉医生的旧照片',box:[0.1,0.2,0.5,0.7],rotation:0,category:'线索',trigger:'找到档案袋'}
      api.post = async (url,body)=>url.endsWith('/map_list')?{sheets:[mapSheet],editable:true,version:'v',scenes:[],extra:0}:url.endsWith('/map_inspect')?{sheet:mapSheet,plan,trial,image:thumb}:url.endsWith('/propose')?(proposal={before,after:{...before,...body.region,version:2}}):url.endsWith('/reject')?(proposal=undefined):url.endsWith('/preview')?{data:thumb}:url.endsWith('/images/task/shelf')?{proposal,can_edit:true,can_share:true,total:1,visual:{checked:12,total:12,issues:0,used:2,hits:1},coverage:body.section==='逐页'?[[12,{finding:'人物与地图'}]]:[],assets:body.section!=='素材'?[]:[{thumb,rotation:0,id:'a',version:1,page:12,title:'威廉医生的旧照片',category:'线索',box:[0.1,0.2,0.5,0.7],state:'接受',evidence:'附录中的黑白照片',trigger:'找到档案袋'}]}:url.endsWith('/list')?[{id:'p',instruction:'只调整镇医的披露条件',mode:'edit',state:'pending',
            diff:[{id:'npc',name:'威廉医生',before:{disclosure:'[直接]见面→说明情况'},after:{disclosure:'[直接]出示女儿的照片→愿意谈地下室'}}]}]:url.endsWith('/provider')?{service:'test',model:'test',endpoint:'local'}:
          url.endsWith('/report')?report:window.running?[{...result,stage:'archive',state:'running',audit:null,card:null,offset:5,used:5}]:window.hasTask?[result]:[]
      i18n.use(initReactI18next).init({lng:document.documentElement.lang,
        resources:{en:{translation:en},zh:{translation:zh}}}).then(()=>{
          createRoot(document.body).render(<MemoryRouter><Routes>
          <Route element={<Outlet context={{sessions:[],savedRevision:async()=>1}}/>}>
          <Route path="/" element={window.review?<ReviewDialog m={{id:'m',prepEdition:'t',title:'雾港',system:'coc',entries:[{kind:'人物',name:'威廉医生',id:'npc',text:'镇医'}]}} settings={{}} close={()=>{}}/>:<AutoPrep m={{title:'雾港 · The Harbour',id:'m',system:'coc',entries:[],source:'原文'}}/>}/>
          </Route></Routes></MemoryRouter>)
        })
"""
    + builder[builder.index("    `\n      },") :]
)
bundle = json.loads(
    subprocess.check_output(["node", "--input-type=module"], input=source.encode(), cwd=root)
)
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    for width in (390, 1280, 320):
        page = browser.new_page(
            viewport={"width": width, "height": 800},
            has_touch=width < 500,
            reduced_motion="reduce" if width == 320 else "no-preference",
        )
        page.on("pageerror", lambda e: print(e))
        page.set_content(
            '<html lang="' + ("en" if width == 320 else "zh") + '"><body></body></html>'
        )
        page.add_style_tag(content=bundle["css"])
        page.add_script_tag(content=bundle["js"])
        trigger = page.get_by_role("button", name="自主备团")
        if width == 390:
            trigger.tap(timeout=4000)
        elif width == 320:
            trigger.press("Enter", timeout=4000)
        else:
            trigger.click(timeout=4000)
        page.get_by_text("授权并开始").wait_for(timeout=4000)
        page.wait_for_timeout(350)
        page.screenshot(path=str(out / f"prep-{sys.argv[1]}-{width}.png"))
        assert page.locator(".auto-prep").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
        page.keyboard.press("Escape")
        page.locator(".auto-prep").wait_for(state="hidden", timeout=2000)
        page.evaluate("window.running=true")
        trigger.click()
        page.get_by_role("progressbar").wait_for(timeout=3000)
        page.wait_for_timeout(300)
        page.screenshot(path=str(out / f"prep-progress-{width}.png"))
        page.keyboard.press("Escape")
        page.locator(".auto-prep").wait_for(state="hidden", timeout=2000)
        page.evaluate("window.running=false;window.hasTask=true")
        trigger.click()
        maps = page.get_by_role("button", name="地图准备", exact=False)
        page.wait_for_timeout(300)
        maps.click(timeout=3000)
        page.get_by_text("雾港医院", exact=False).click(timeout=3000)
        for option in ["原图", "探索", "战斗", "玩家", "复核"]:
            tab = page.get_by_role("button", name=option, exact=True)
            if width == 390:
                tab.tap(timeout=3000)
            else:
                tab.press("Enter", timeout=3000)
            page.wait_for_timeout(240)
            assert tab.get_attribute("aria-pressed") == "true"
            assert page.locator(".auto-prep").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
            page.screenshot(path=str(out / f"prep-map-{option}-{width}.png"))
        for option in ["入口", "校准", "跨图", "资料"]:
            page.get_by_role("button", name=option, exact=True).click(timeout=3000)
            page.wait_for_timeout(160)
            assert page.locator(".auto-prep").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
        maps.click(timeout=3000)
        page.wait_for_timeout(350)
        images = page.get_by_role("button", name="主持图片", exact=False)
        if width == 390:
            images.tap(timeout=3000)
        elif width == 320:
            images.press("Enter", timeout=3000)
        else:
            images.click(timeout=3000)
        page.get_by_text("威廉医生的旧照片", exact=False).wait_for(timeout=3000)
        page.wait_for_timeout(220)
        assert page.locator(".auto-prep").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
        page.screenshot(path=str(out / f"prep-images-{width}.png"))
        page.get_by_text("威廉医生的旧照片", exact=False).click()
        page.wait_for_timeout(230)
        page.screenshot(path=str(out / f"prep-detail-{width}.png"))
        page.get_by_role("button", name="微调").click(timeout=3000)
        page.locator(".prep-crop-frame").wait_for(timeout=3000)
        page.wait_for_timeout(200)
        assert page.locator(".auto-prep").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
        frame = page.locator(".prep-crop-frame")
        rect = frame.bounding_box()
        frame.press("ArrowRight")
        assert frame.bounding_box()["x"] > rect["x"]
        page.mouse.move(rect["x"] + 20, rect["y"] + 14)
        page.mouse.down()
        page.mouse.move(rect["x"] + 10, rect["y"] + 10)
        page.mouse.up()
        assert frame.bounding_box()["x"] < rect["x"]
        page.screenshot(path=str(out / f"prep-crop-{width}.png"))
        left = frame.evaluate("e=>e.style.left")
        page.get_by_role("button", name="资料与关联").click()
        page.get_by_label("名称", exact=True).fill("新名称")
        page.get_by_role("button", name="裁剪", exact=True).click()
        assert frame.evaluate("e=>e.style.left") == left
        page.get_by_role("button", name="取消", exact=True).click()
        page.get_by_role("button", name="素材", exact=True).click()
        page.get_by_text("威廉医生的旧照片", exact=False).click()
        page.get_by_role("button", name="微调").click()
        page.get_by_role("button", name="资料与关联").click()
        page.get_by_label("名称", exact=True).fill("医生的旧照")
        page.get_by_role("button", name="生成修改预览").click()
        for option in ["修改前", "修改后"]:
            page.get_by_role("button", name=option, exact=True).click(timeout=3000)
            page.get_by_alt_text(option, exact=True).wait_for(timeout=3000)
        page.wait_for_timeout(200)
        page.screenshot(path=str(out / f"prep-change-{width}.png"))
        page.get_by_role("button", name="拒绝", exact=True).click()
        page.get_by_role("button", name="逐页", exact=True).click()
        page.get_by_text("人物与地图", exact=False).wait_for(timeout=3000)
        images.click()
        page.locator(".prep-delivery").wait_for(state="hidden", timeout=2000)
        page.get_by_text("查看主持报告", exact=False).click(timeout=4000)
        for title in ["故事", "工具", "试跑", "复核"]:
            button = page.get_by_role("button", name=title, exact=True)
            if width == 390:
                button.tap(timeout=3000)
            else:
                button.press("Enter", timeout=3000)
            page.wait_for_timeout(200)
            assert button.get_attribute("aria-pressed") == "true"
            assert page.locator(".auto-prep").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
            page.screenshot(path=str(out / f"prep-{title}-{width}.png"))
        page.get_by_text("收起主持报告", exact=False).click(timeout=2000)
        page.locator(".prep-delivery").wait_for(state="hidden", timeout=2000)
        page.close()
        review = browser.new_page(viewport={"width": width, "height": 800}, has_touch=width < 500)
        review.set_content('<html lang="zh"><body></body></html>')
        review.evaluate("window.review=true")
        review.add_style_tag(content=bundle["css"])
        review.add_script_tag(content=bundle["js"])
        review.get_by_text("查看 MCP 修改").click(timeout=4000)
        review.get_by_text("确认并保存本次修改").wait_for(timeout=3000)
        review.wait_for_timeout(250)
        review.screenshot(path=str(out / f"prep-edit-{width}.png"))
        assert review.locator(".prep-delivery").evaluate("(e)=>e.scrollWidth<=e.clientWidth+1")
        review.close()
        print(width, "OK")
    browser.close()
