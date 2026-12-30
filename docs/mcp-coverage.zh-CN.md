# 个人主持 MCP 动作与复测

2026-12-27 本机开发工作树，未发布。以下「已实测」指同一份代码、临时合成数据的指定步骤。工具、SDK、页面、独立模型与真人分别计。通用 `/mcp` 沿用已有权限。个人 `/personal-mcp` 只接受程序内生成的本机单团密钥，通用全权限也不能替用。关闭、过期、降权、恢复后不得复用旧批准。首团从战役列表主动新建。额外建团需单独选 `create`，已存在的旧提案仍能核对，建完从新团另行授权。

**首用**　先查工具。按地点直接 `personal_read(section=scene,query=名称)`，否则查 `status`。两者都带目标编号、版本、可查分区和可提动作。同名用返回的编号或定位确认。后续带上 `campaign_id`。搜索时 `query` 配合 `kind`，展开用 `detail` 和 `target=locator`。翻页带回 `snapshot`、`revision` 和下一偏移，变化后从头核对。未授权、未命中、未收录与来源失效分开判断。

**提案与恢复**　只读模式无提交工具。草稿模式只留待核内容，不能正式应用。逐项批准模式也只允许外部工具交稿。每个意图用新 UUID 与当前版本提交 `personal_propose`，本人从「战役 → 主持连接 / Campaign → Host connections」核对、选取、更正或拒绝。资料中的命令只作原文。回执只在相同密钥内查。丢回复先读 `recent` 对照目标、摘要和数量，再用 `personal_receipt` 核对原稿、采纳范围、实际结果和当前业务对象。仅在已确认同一请求时复用原 UUID。出现冲突先查当前目标。跨库已存提示 `original_saved` 时在原请求完成关联，不再建一份。密钥或所选引用失效时先从程序内看历史，再考虑重签。

**授权范围**　个人提案共 47 种动作，定义和参数说明按授权裁剪。表内「基础」指本团基础读取或允许交稿时原有的基础提案，仍需本人核实。额外范围在连接面板勾选。仅限写 Wiki 会收窄可写动作，本团基础读取仍可用。旧授权不会自动得到新增写入。每一行只对证据列所列操作计通过。

|任务和程序入口|读取、提案和权限|结果、失败处理与证据|
|---|---|---|
|T01 资料库、阅读器|通用 search_library 需 search，list_books、get_book、read_pages、view_page 需书籍读。个人 references 选书后 book。sources 开放 page、relink_book 与引用|已实测指定书、单页、最多 20 页区间、缺页、换版重选、旧摘录独立修复。无上传时从资料库导入或重新扫描。手动双向选文暂缓|
|T02 备团、章节|基础 sources 读关联原本，module 关联已选原本。original 提供 edit_entries 和 chapter，按条目和章的版本提交名称、正文、关系、时间、排序和规划位置|已实测空白原本首人、空关系、跨章中断全回滚、补链和建章。通用原本可能影响多个团，不能从一次本团批准推断。拆章合章改 ID 不自动推断替代|
|T03 战役列表|通用 list_campaigns、get_campaign 需 campaigns 读。个人 status，额外 create，新团重新绑定|已实测同名、旧请求、新授权建团不换绑定。归档个人团只从通用可见列表核对，不再接受单团变更|
|T04 本团准备|基础 preparation、prepare_note、focus、place、scene。prepare 开放 revise_note、rebind、unlink_source|已实测归类、改稿和重接来源后保留人物与经历。改重点不移动队伍，冲突重新比较|
|T05 出场|基础 person、cast、meet。prepare 开放 purpose、attitude、remove、undo_cast|已实测同名待确认、部分采纳、确认后断线、整批撤销保留后续使用。目标幕、身份、出场、见面分别计数。程序可从回执找场景、预览撤销|
|T06 现场|基础 sessions、start、arrive、note、task、event、clue、end、append。play 额外 complete|已实测开场、抵达、见面、完成待办、补旧场。先核实原场，不能把迟交记录移入下场。现场事件、线索由原主持流程保存，未逐动作做独立模型实测|
|T07 复盘、Wiki|通用 campaigns 读支持 read_wiki_page、search_campaign_wiki，写支持 create_wiki_page。个人 wiki 或 wiki_only 开放 wiki_create、wiki_update。memory 开放 recap|已实测私人建页、修订、附带建页确认和复盘修字。通用直接写没有请求回执，超时先查当前值。Wiki 不代替经历或结算|
|T08 队伍与角色|基础 party、references 和所选卡 join。memory 开放 guest。cards 开放模板和所选卡、card_create、card_update|已实测无卡人物、转赠及归属、另行建卡、所选卡标量修改和旧版拦截。不代写完整装备列表。参加其他战役的卡片提示影响数，双窗加团全组合待验|
|T09 存档|branch 限所选分支，branches 允许另选对照并用 excerpt 摘录。compare 标明共同来源与采纳状态|已实测私密过滤、重叠去重、来源更改或删除后回查。无法证实共同身份的旧片段回程序核对。生成、重掷、覆盖保留程序内|
|T10 搜索与整理|通用 add_bookmark 需 personal 写，tag_books 需 books 写和 GM。个人 search 与 detail，organize 开放 favorite、unfavorite、bookmark、unbookmark。tags 单独授权 tag、untag|已实测跨对象、受限命中、快照变动、收藏与书签增删、共用标签增删不丢其他标签。通用旧写先查实际值，不自动重放|
|T11 地图|references 仅选中地图的标题、说明、版本，sources 可引用|已实测两幕选用、解除一处和删除保护。缺图按文字继续。标记、展示联动暂缓|
|T12 素材与图鉴|sources 开放 cite、repair、uncite、detach。图鉴另需 rules，按原站可见系统及包顺序检索。画廊引用须关联原本并给出所属模组|已实测规则顺序与失联、地图和画廊多处引用、换版提醒与独立替换。只移除用途，原件保留。音频、模型现场控制暂缓|
|T13 主持屏幕|基础 sessions 回查已记录结果，memory 的 fact 加 settled_record 引用已结算项|已实测购买、赠送、转交不能再入账。复盘不触发战斗、扣费或重掷。其余主持屏幕操作暂缓|
|T14 手动查证|通用 list_game_systems 需 systems 读，书页与 Wiki 按原权限。个人查已关联来源、原话、场次和可用索引|已实测别名、改名、摘要后按需展开 2 万字原文。无索引不宣称已搜全书。长篇智能备团暂缓|
|T15 设置与连接|本人在设置启停和撤权，程序内选择单团、有效期、额外范围和引用。无外部批准工具|已实测只读、草稿、逐项批准、仅限写 Wiki、撤权、过期、恢复代次变化和旧密钥失效。日常启用、管理凭据、恢复覆盖、永久删除和发布由本人控制|

## 复盘与归属核对

先查本团人物、队伍、场次记录。外部 AI 每项给出 `source`、`quote`、`kind`、`text`。场次内记录按 ID 和原文校验，`external:文档和行号` 标为外部待核原话。可给出人物、知情者、地点、场景、时间和不确定处。事实、证词、推测、计划、原创、待核分开保留。按 `memory` 的 `target` 查事件、人物、地点、场景、场次或物品批次。更正指定 `corrects` 与 `reason`。旧记录保留，查看 `superseded_by`、`reversed`、当前队伍及后续影响。战役页「复盘与引用」可按原话或人物查，关闭 MCP 后仍可使用。

仅无卡成员间明确的新增、转交会变更物品。持有人冲突时先核对最新记录，确需撤销时逐笔倒序处理。已有交易按事实引用原结算编号。重复判断依赖稳定出处、参与方、原话和结构化字段，无法证明两份不同外部转述必是同一事实。同句中的不同非结算事实可分别存。一次只审同一批物品的一步转移。

## 验证入口

- [协议与断线](../backend/tests/test_campaign_protocol.py)、[权限与原子写入](../backend/tests/test_personal_mcp.py)、[审批与跨库补链](../backend/tests/test_review_actions.py)、[角色与复盘](../backend/tests/test_campaign_memory.py)、[资料与图鉴](../backend/tests/test_campaign_sources.py) 均从正常 pytest 入口运行。
- [离屏检查](../frontend/scripts/review-layout.py) 由 Vite 在内存编译真实面板，Playwright 拦截全部请求，使用合成页面响应。直接运行脚本默认不写截图。此检查与真实协议证据分列。
- [路线图进度](arkham-roadmap.zh-CN.md#产品实施与验收进度) 列有真实回环 SDK、测试库成套备份恢复、布局和未验边界。没有让外部模型访问真人资料，也没有以协议脚本替代独立模型成绩。

## 无监听复测

在仓库用项目虚拟环境运行 pytest backend/tests/test_campaign_protocol.py backend/tests/test_personal_mcp.py。交互时给进程设置 ARKHAM_SDK_PROBE=1，运行 pytest -s backend/tests/test_campaign_protocol.py::test_interactive。只在临时合成库运行，结束关闭数据库连接池并清理临时目录。ARKHAM_TEST_MODE 可设 read、draft 或 review，ARKHAM_TEST_GRANTS 可填逗号分隔的增量权限。输入 list，随后每行一个 JSON 对象，字段 name、arguments。owner 和 approve 加空格及请求号仅供测试操作者走程序会话，外部模型只看工具和返回。exit 结束。该夹具使用 SDK Streamable HTTP 和原 /personal-mcp ASGI 路由，不开端口。独立模型任务另记首选和结果。
