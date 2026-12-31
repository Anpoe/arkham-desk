# 从原文备团到接手主持

桌面工作台可以在同一连接中备团和接手原分支。玩家分别决定资料范围、是否开团、是否交给 AI 主持。只配对了备团的客户端在手册完成时交回玩家，仅配对主持的客户端从领取行动开始。

## 完整备团与二次整理

在工作台进入「自主备团」，默认选择「完整备团 · 条目与手册」。确认原文范围、服务、次数与时限后开始。需要保留原来的短流程时可选仅整理手册。已交付的内容从备团副本进入「AI 二次整理」。重新备团会再次消耗请求额度。

### 原书直解析与核验

以下流程用于桌面 MCP 的直接解析功能。自主备团生成的统一副本继续使用原有二次整理流程。

1. 先读 schema、locate、templates。按 review_plan 返回的 next 翻完整本书的物理页清单，核对目录、篇章起止、通用规则及附录。版面、文字异常与引用提示只能辅助定位，仍需查看原页。每个短篇单独 import_book，pages 包括插画、地图、附录，遇空文字层用 allow_empty。按卷内顺序归入同一故事集。import_source 只接收独立原文。
2. 用 review_pages 登记完整 ranges、逐页分类、篇名、引用和目标页。规则版本有依据才填 edition。疑似缺字、双栏、表格、数据块和图片须实际查看原图，再填 seen_image。保留原词及数字，校正记录写明位置。无文字层允许对图逐字转录。禁止改写、翻译、代写剧情。纯图不进正文，混排保留文字。无法判断就留待核对。
3. 使用同一连接 visual_preflight，再以 review_assets 裁取原作素材，区分主持和玩家版，均私有保存。按图登记页码、区域、依据和归属，不确定就不绑定。用 review_check 检查遗漏。图像授权不足时应报告缺图。
4. 按用户选定的解析方式运行 parse，轮询 parse_status。completed 表示已保存。用 review_check 查看当前问题，指定 page 可查看原文、校正及未采用的提取。逐项核对分支、披露、数据块、规则版本和变体。备团报告保留初稿和历次修复，仅供主持人下载。
5. review_fix 每次指定最新 revision、entry、field、page、quote 与 reason。仅按证据局部修复，禁止改写正文。verify 只用于已实际核过的条目，no_disclosure 说明不适用依据。review_restore 加 confirm 回退上一次局部操作。每次重读检查结果，未解决的问题原样交接。程序无法确认看图声明或语义判断是否正确。
6. 已有直接解析模组如需参与核验，经要求用 review_adopt 加 confirm 登记当前快照。此快照只代表接入时状态。保留原有条目，禁止重跑覆盖。

### 先定位再操作

桌面 MCP 使用 `arkham_preparation`，先查 `schema`。以下是传给工具的对象。示例里的雾港、编号和版本仅用于说明，实际使用时必须取当前回执。

```json
{"action":"locate","arguments":{"module":"雾港","system":"coc"}}
```

|state|下一步|
|---|---|
|missing、empty|没有可用原文时停止。已有授权书籍可用 import_book，给出 book_id、first、last、system、revision，连续读取 1 至 500 页。文本用 import_source，给出 title、source、system、revision。导入创建独立来源，同名冲突时先核对，空页需补文字。|
|ambiguous、changed|核对候选编号、规则、原文指纹和工作台版本。不可猜测同名书，也不可套用旧结果。|
|full|有原文还没有条目。检查 minimum_requests，按 workflow.next 创建完整任务。|
|resume、prepared|用已有 task_id 检查进度或领取结果。中断后沿用原断点。旧手册按原交接流程处理。|
|editable|优先打开 edition，否则读取返回的 module。按 KP 指令局部提案，不要自动重备。|

完整任务创建时使用 `unified=true`。外部整理选 `structured=true`，后台模型选 `automatic=true` 并关闭 structured。依回执选择 document 和 extra_documents，另提供新 request_id、实际服务 service、授权分钟 minutes 和 max_requests。原文分成 N 段，最少需要 3N + 2 次，另留失败重试余量。两段至少八次。单任务上限 1000 次，过长请和 KP 约定分章范围。重做已有成果须由 KP 明确要求后使用 rebuild。旧客户端省略 unified 时沿用原流程。

### 一次配对读取原书页图

管理员在显示「读取备团原书页图」的本机工作台允许连接后，客户端可先用 `visual_preflight` 核对书籍、来源、文档与页集。回执中 `session_authorized=true` 表示该次预检可直接用于本连接的外部整理。创建任务时带上返回的 `visual_id`、与 service 相同的 visual_service，以及任务的 visual_limit 和 visual_pixels。成功创建后该次预检权限消耗，重试使用原 request_id。新页集重新预检即可。其他连接不能使用此回执。

仍须通过书库访问检查。旧配对和手动上传的 PDF 可沿用自主备团单独授权。后台调用视觉模型、开团以及改编已有内容沿用各自操作范围。独立测试请用 import_book 产生空来源，创建时设置 original_only，避免带入旧卡片和已有方案。

### 同一套备团步骤

每步用 continue 领取，用 submit 提交 JSON 字符串 draft。以当前回执的 offset、stage、schema 和 context 为准。领取时创建 UUID，提交时复用。需要回查时用 reread，传从零开始的 index 与 reason，回查不推进进度。单任务连接只能使用获准的任务操作，导入和保存由工作台所有者完成。

1. read 逐段提取连续引文、摘要、实体和疑问。读完全部选定原文再做计划。
2. plan 汇总时间线、动机、线索、玩家行动和风险。对资料、地图、遭遇、展示、日程、随机表分别说明用途或不适用理由。
3. archive 按段交付 cards 和 chapter。使用 `{"action":"templates","arguments":{"system":"coc","kind":"人物"}}` 查看本类填写规则，省略 kind 查看全部。用稳定编号连接角色、场景和细节。可在 plans 记录有引文的展示、战斗、探索触发条件。没有实质内容也要写排除理由。
4. review 对照原文复查本段全部卡号。发现问题用 corrected 交回完整修正版，无法确认的列为 blockers。
5. rehearse 推演开场、失败和逆序行动，标明未测范围。跨段修正用 repairs 指明段号、理由和完整替换。不得为补通路线改变结局。
6. report 查看含剧透的故事、工具、试跑、逐段复核及问题。解决阻塞后用 publish 和当前 revision 另存私密副本。同一任务重复保存返回原副本。保存不会开团、投放素材或向玩家披露秘密。

### 怎样区分微调和创作

KP 说“只改钟楼的披露条件”，先用 arkham_scene_library 读副本及单卡，再提交下例。只发送变化字段，列表字段须保留未改的元素。普通 edit 不可新增条目。

```json
{"action":"propose","arguments":{"module":"edition-example","revision":4,"request_id":"8bda904a-ece2-4099-8736-6b614438f054","instruction":"只改钟楼的披露条件","mode":"edit","changes":[{"id":"scene","fields":{"disclosure":"[直接]进门→听见脚步"}}]}}
```

KP 想补一句演出稿或改变设定时，在已交付副本的「AI 二次整理」里选对象、模式和指令并授权。用 proposals 传 module 读取 authorized 记录。propose 携带其编号 consent、原样 instruction、相同 revision、mode 和新的 request_id。授权限 30 分钟，成功提交一次即消耗。performance 只新增私密便签，adaptation 可改授权对象或增加关联卡。新增卡必须用 links 连接授权对象，不能伪造原文出处。

收到 pending 后交回 KP 审看差异。KP 可以应用、拒绝或在版本允许时撤销。应用到尚未开团的交付副本时同步手册并更新版本。过期或冲突时重新读取，不得覆盖他人的修改。普通手工编辑和旧解析流程仍保留各自的保存逻辑。

### 验收范围

- 后端用 `backend/tests/test_unified_prep.py` 覆盖两段示例的完整往返、错误引文、复读、导入、模板、提案授权和撤销。后台模型使用模拟输出。前端用 AutoPrep、PrepDelivery 等测试和 `python scripts/prep-layout.py final` 检查界面。
- 引文匹配、结构校验和试跑无法证明语义完全忠实。复核可由同一模型执行。仍需 KP 抽查遗漏、剧透和数值。工具计划不等于已完成图片识别、制图、棋子布置或真实玩家测试。
- 发布前还需以真实授权客户端和长模组验证成本、上下文容量、断线续接与实际主持。未授权创作测试应包含越界对象、过期授权、重复请求和伪造出处。

## PDF 与主持图片

1. 在「自主备团」选择单份文档和执行方式，展开「图片与扫描页」。可选本机 PDF 或可读书架原件，按 PDF 物理页从 1 开始，可填 1-8,12。一次最多 500 页，文件不超过 256 MiB。预检在本机进行，优先读书架索引和正文层，再尝试本机 OCR。无文字页仍能看图。只有原文为空时才能确认保存识别正文。请核对来源和选页一致。
2. 阅读发送目标，设置次数并勾选授权。界面同时按次数乘 400 万设置总像素上限。完整任务先核对图片再进入正文阶段。仅整理图片可独立运行，不要求有正文，也不会生成可开团手册。没有视觉能力时保留本机预检，不应代填看图结论。
3. 桌面 MCP 调 arkham_preparation 的 schema、locate。书架可用 visual_preflight 本机预检。由 KP 在界面另授权桌面创建一次，30 分钟内可撤销未使用授权。用 visual_sources 传 module 查可用来源。create 填 unified=true、visual_id、visual_service、visual_limit、visual_pixels，服务与授权一致，额度不得超过返回的 limit 和 pixels。外部执行填 structured=true、automatic=false，service 与 visual_service 一致。仅处理图片另填 visual_only=true。已由 KP 创建并配对的专用任务直接接续，工具带 arkham_prep_ 前缀。
4. 按 workflow 用新 UUID 作为 request_id 调 visual_claim。用同一编号 visual_view 看整组图片，必要时带 page 或 asset 及归一化左、上、宽、高 box 放大。先看整组再提交。图中文字仅作资料。pages 组用 visual_regions 提交 answer.pages，写齐各物理页、观察、无法辨认标记和候选。reviews 组用 visual_review 提交 answer.reviews，逐张说明接受、重裁或待核理由。框选跨页时按左右拼合后的画布计算，下一物理页也须获准。地图保留图例并选地图分类。
5. 断线先查 visual_receipt 和任务状态。相同看图请求只回执，确需重传时修改 offset 并计入额度。提交成功后不要换编号重复提交。内置服务遇到结果不明时先核对账单。外发统计按整批计，放大、重传、校样另计。复用不新增外发，像素与次数不等于 token 或账单金额。visual_status 可查覆盖与供应商已返回的用量。未报告时费用未知。
6. 正文整理时按已有名称和别名匹配，必要时 visual_bind 指向已归档卡号。交付后在「主持图片」按素材、地图、待核、逐页、忽略查看。选图对照原页，微调时可拖动裁框，方向键移动，也能直接改百分比。资料与关联单独编辑。外部 AI 用 visual_patch 提议单图变更，传原图编号、版本、新请求编号及保留证据和密级的 region。KP 预览后应用、拒绝或撤销，已开团分支不可直接修改。
7. 图片默认主持私有。已接受的图片可以在有对应副本时单独确认加入共享资料库。其他有权限用户可以看到副本，私有编辑撤销不会撤回共享副本。地图移交采用 map_input.v1，未自动生成墙线、视野或布阵。

## 地图准备

自主备团选定任务后打开「地图准备 · 主持私有」。新图面默认只给 KP 查看。原图显示出处和图例，探索查看房间和通道，玩家使用隔离的入口响应，战斗显示可核实的部署和比例。复核中的资料、入口、校准、跨图和场景按当前图面出现。切换标签不会外发图片。使用已授权的资料时，人工版本、VTT 和 PDF 分列。仅按原作整理时不引入私有人工版。

桌面用 arkham_preparation 的 action 和 task_id。专用执行端工具名加 arkham_prep_ 前缀，只在已授权的图文任务活动期提供查询、局部查看和试跑。写入提案走桌面，批准走本人界面。以 schema 为准。以下操作不替代正文的 workflow，不额外生成一轮全文。

| 动作 | 使用方式 |
|---|---|
| visual_review | 复核地图时在该项 survey 填 purpose、legend、variant、sites、doors、walls、start、doubts。坐标相对旋转后的裁图，左上原点，0 到 1。一个房号一项，门需明确两端，门窗不能根据相邻自动补齐。 |
| map_list | 清单返回 version、sheets、scenes、default、pending、undo 和追加看图次数 extra。不要以第一张图代替全团默认图。 |
| map_inspect | 传 sheet，读取 plan、trial、来源和变更候选。PDF 矢量笔画每组 60 条，用 offset 续取。笔画不是已确认的墙。房间坐标以图面像素减 offset 再除 pixels。文字示意不代表距离。 |
| map_view | 校样完成、原任务仍有效时传 sheet、version、新 request_id、box。只看待核图块，左、上、宽、高归一化。重放同一请求只给回执。重新发送需要新编号和剩余额度。 |
| map_align | 传 sheet、target 和至少三对非共线公共坐标 points。返回相似变换 forward、inverse 和相对误差 relative，最大误差不超过目标点均方根半径的 1% 才标 consistent。不给另一版本自动套墙。 |
| map_trial | 传 sheet、模拟持有的 items 和按序 steps。discover、unlock、open、close、lock、break 的 target 为通道编号，move 的 target 为房号。可带 success、skill、budget。返回每步失败原因和最后的玩家视图。模拟结果不改变存档，也不证明角色已获得钥匙。 |
| map_patch | 交付后传 sheet、version、request_id、evidence。可改 title、group、variant、mode、scenes、entry、door、locked、secret、scale、unit、exits，也可提交有来源的 plan 或 deployment。外部端不能批准启用和公开。选择局部字段优先于重交整图。 |

**例子**　北门 N 上锁，先试 unlock 失败再 move 前往档案室，查看拒绝原因。另一次试跑在 items 中带铜钥匙，依次 unlock N、open N、move 到档案室，验证已知区域。要改门只提交门号和对应属性。若重裁，请先在复核里停用依赖该图的探索，裁剪变化后重新对齐。跨图先核实目标图面，再在出发图选择两端和依据。其他比例、缺失的房号或未确认的门先保留待核。

**精确布阵**　deployment 采用 ScenePlan，id 和 trigger 对应已归档的 battle 方案，media 只允许当前 map:编号。使用稳定条目编号，非玩家单位须有对应条目。图面必须有匹配的库文件和公开授权。底图、墙线和地形的整体公开后果在批准前单独提示。对仅有密图、缺准确比例、未指定站位的场景，保留文字遭遇。启用不会直接展示或开团。

**版本和恢复**　修订使用当前清单摘要，审批以提案编号为准。应用会使旧开团确认失效并更新已保存副本。开团前重新检查已启用图面、原件权限、计划和摘要。发生冲突先读 map_list、map_inspect，再决定是否局改。开团后不覆盖既有分支。图面历史存于配套私有库，缺件请恢复同一份配套备份，不替换成同名文件。

## 一份手册如何交给主持

使用 `arkham_preparation` 创建或检查任务。先读返回的 `workflow.phase`，再看 `next.tool`、`next.arguments`、`next.requires` 和 `next.reason`。沿用回执给出的编号。缺少的玩家确认或授权必须实际取得，不能把这些条件名当成布尔参数直接传回。当 `mustStop` 为真时，先处理停止原因。

|阶段|客户端该做什么|
|---|---|
|创建任务|桌面客户端自行整理 CoC 或 D&D 时，默认生成可试跑的结构化手册，也可显式设 `structured=true`。仅收集草稿用 `structured=false`。使用后台模型须另选 `automatic=true`，会消耗模型额度，两种模式不能同时为真。|
|connect、extract、awaiting_draft|按提示连接任务。每次领取新段落生成新的 request_id，提交该段 draft 时沿用领取编号。按照返回的 schema 提交 JSON 字符串。|
|repair、verify_receipt|修正同一段草稿时沿用原编号。断线后只查原请求回执。无法确认是否已消耗额度时由本人核对，避免二次领取。|
|draft_complete、blocked|前者只收齐草稿，后者有待修复的阻塞。两者都不能直接开团。|
|ready_for_trial|用 `arkham_catalog(character_id=角色编号)` 核对本人角色和 updated_at。首次 launch 携带 version、members，不传 confirmation。|
|awaiting_confirmation|告知玩家 blockers、risks 和未测试范围。仅在玩家确认后，原样带回队伍和 confirmation。有风险时还需明确接受风险。角色、原文或素材变化时按错误提示重新核对。|
|awaiting_host_authorization|此时分支已经建立。取得主持授权后，按回执给出的 branch、prepared_task 和新的 request 调用 `arkham_resume_game`。保留这两个业务编号供重连，避免再次开团。|
|connecting、connected|通过 `arkham_status` 核对登录、分支和连接进度。手动主持接着领取玩家行动。已交由程序自动主持时，外部客户端不要重复接单。|

确认开团的重复请求沿用原参数。换连接时，桌面端可用任务 inspect 找回分支。手册更新后仍使用最初开团的任务编号。分支已被占用、已结束、任务和分支不匹配或授权失效时，先解决对应原因。

## 哪些资料能执行

- **开局事实和人物认知**。有明确日期才提交 start_date、start_quote。facts 用 kind、subject、view、slot 区分记录，每条都需要原文 quote。医生获救属于事实，护士得知医生获救属于护士的认知。只改变前者时，护士仍可按原有认知报警。传话后再记录护士已知的内容和 sender。主持用 `npc_view` 核对该人物的视角。
- **日程**。事件外层 after 表示距离开局的分钟数。条件日程填 after=0，以 requires 或 plan.needs 指定前置条件，以 plan.delay 指定条件满足后的等待分钟。plan.cancel 指定取消条件，plan.effects 只记录发生后的变化，plan.interrupt 控制是否交还玩家决定。需要原文 plan.quote。周期使用 plan.repeat。实跑的 `plan_event` 接口另见[战役进程](world-play.zh-CN.md)。
- **需要判断的事项**。无取消条件时外层 cancel 填“无”。文字写有例外却只安排了无条件定时器时，交由主持核对。资料不完整时保留原文和已知时点。主持看到 prepReview 后用 `prep_review` 核对，到期会暂停。按依据用 `resolve_prep_review` 处理、取消或确认已经转为日程。没有确定时点的文字仍需主持判断。程序能检查引文与结构，无法判断所有自然语言条件是否转写准确。
- **随机表和场景方案**。原文随机表保留骰式、区间和结果。仅用原文时不复制人工方案。允许沿用方案时，按 allow_media 和 allow_map 分别检查公开素材、互动面板与地图、布阵。只有已就绪、设有触发条件且引用与版本有效的方案才能带入。
- **试跑和版本**。试跑使用副本，不提前写入剧情。开团卡和预览的 world 汇总事实、认知、日程、待核对事项和随机表，handoff 汇总方案、素材与待处理数量。主持私下查看 prepAssets.issues，最多列出 24 项。更新资料不得扩大原授权，也不能重新执行已结案的事件。

## 主持一轮与断线恢复

1. 从 `arkham_wait` 读取 turn、instructions、context.workflow 和 output。优先核对 pending 和已经发生的结果。tools 默认只带推荐参数，available 提供当前可用名称。需要其他动作时用同一 turn 和 tool 查单项，或用 `catalog="full"` 查完整目录。推荐依据游戏状态和玩家用语，可能遗漏所需动作。
2. `arkham_action` 的同一请求重试使用相同 turn、request、name 和 arguments。修改参数要用新编号。检定发出后仅可查询，日程中断后仅可核对与收尾。按实际时刻提交，previousStop 用于回顾。达到 40 次请求上限后直接提交。场外询问和回顾不调用游戏动作。
3. 用 `arkham_finish` 提交公开回应。校验失败时按错误修正输出。提交成功后保留 receipt，即原 turn。用 `arkham_wait(receipt=原始turn)` 核对该分支的保存状态。暂时查不到时不要重新掷骰或发奖。

队友的公开提议见 `context.voices` 或本轮 `companion_call` 的回答。下一次公开行动或检定结算后，队伍卡只显示该轮的新提议，旧提议保留在原对话。没有新提议时，回执用 `teamChanges[].task` 的空字符串清除旧建议。私聊、场外询问和回顾不推进这一步。确认要执行的任务用 `companion_plan` 声明，声明、等待和待检定状态优先显示。

|回执|下一步|
|---|---|
|open|本轮尚未交回，沿原回合继续。|
|submitted|程序正在复核，稍后查询。|
|staged|已有暂存回应，等待跑团桌保存。断线后明确恢复原行动，优先回放暂存回应。|
|saved|已写入该分支，可以等待下一行动。|
|unconfirmed|当前存档无法确认该回合。先核对原分支、待回应行动与是否发生回滚。|

专属备团存档在断线后有待回应行动时，须先确认恢复原行动，再通过原分支、开团任务编号和 `recover_pending=true` 续连。没有暂存回应时，重做模型请求可能再次消耗额度。新连接重新校验身份及分支，不能拿其他分支的存档证明本轮已保存。

## 如何复验

自动化回归覆盖[世界与认知](../backend/tests/test_prep_world.py)、[素材和方案](../backend/tests/test_prep_assets.py)、[备团和重连](../backend/tests/test_prep_mcp_flow.py)、[日历和保存回执](../backend/tests/test_host_workflow.py)及[主持权限和重试](../backend/tests/test_host_mcp.py)。重点比较正常失火、提前排险和缺少完整日程的旧提醒。消防队只在失火实际发生后到场。

[独立客户端演练](../backend/tests/mcp_rehearsal.py)使用临时数据库、虚构角色和原文，不启动真实模型。要单独运行，在仓库根目录将环境变量 ARKHAM_MCP_TRIAL 设为新的 6 至 48 位小写字母、数字、下划线或短横线组合，显式用 pytest 运行该文件。将任务目标、测试玩家的授权和通信方法交给独立客户端，不给调用顺序、参考草稿或预期事件时间。

客户端只读取 `.pytest_cache/<演练名>/tools.json` 和回执。依次写入完整的 1.json、2.json 等请求，包含 name 和 arguments，读取对应的 1.reply、2.reply。每次等候不超过 240 秒。模拟桌面负责保存回应并通知断线。两轮均查到 saved 且时间正确后演练通过。metrics.json 记录调用、动作、报错、重复动作编号、回执、耗时和同轮完整目录的大小。字符数按未转义中文的 JSON 计算，与模型 token 和账单分开看。
