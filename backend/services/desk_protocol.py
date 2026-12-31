"""Wire contract shared by the isolated desktop stdio adapter and the local service."""
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Catalog(Strict):
    character_id: Name | None = Field(default=None, description="读取自有角色 data、computed、updated_at 和备团试跑成员参数指引。")
    schema_ref: Name | None = None
    field: Name | None = None
    search: str = Field(default="", max_length=100)
    offset: int = Field(default=0, ge=0)


class PlanPanel(Strict):
    schema_version: Literal[1] = Field(default=1, alias="schema")
    kind: Literal["item","document","dialogue","board","shop","terminal","radio","lock","watch","watch_open","html"]
    mode: Literal["dialog","message","full","panel","pinned"] = "dialog"
    text: str = Field(min_length=1, max_length=4000)
    html: str | None = Field(default=None, max_length=16000)
    script: str | None = Field(default=None, max_length=4000)
    channels: dict[str, str] | None = None


class BattleGrid(Strict):
    source: Name
    vtt: bool = False
    mode: Literal["strict", "assist"]
    w: float = Field(ge=1, le=150)
    h: float = Field(ge=1, le=150)
    ox: float = Field(ge=0, lt=1)
    oy: float = Field(ge=0, lt=1)
    scale: float = Field(ge=0.01, le=1000, allow_inf_nan=False)
    unit: Literal["米", "英尺", "格"]
    walls: list[Annotated[list[Annotated[float, Field(ge=-200, le=300)]], Field(min_length=4, max_length=4)]] = Field(max_length=2000)
    blocked: list[int] = Field(max_length=23000)
    rough: list[int] = Field(max_length=23000)
    cover: list[int] = Field(max_length=23000)


class Position(Strict):
    speed: float | None = Field(default=None, ge=0, le=10000)
    reach: float | None = Field(default=None, gt=0, le=10000)
    range: float | None = Field(default=None, gt=0, le=10000)
    spell: float | None = Field(default=None, gt=0, le=10000)
    side: Literal["玩家", "队友", "敌方", "中立"]
    entry: Name | None = None
    token: Name | None = None
    x: float = Field(ge=0, le=100)
    y: float = Field(ge=0, le=100)
    hidden: bool = False


class ScenePlan(Strict):
    grid: BattleGrid | None = None
    ready: bool = False
    publicMap: Name | None = Field(default=None, description="明确允许展示完整底图时填 map:编号，默认遵循场景公开范围。")
    id: Name
    name: Name
    kind: Literal["panel", "battle", "explore", "cue"]
    entries: list[Name]
    media: list[Name] = Field(default_factory=list)
    related: list[Name] = Field(default_factory=list)
    trigger: str = Field(max_length=500)
    stop: str | None = Field(default=None, max_length=500)
    notes: str | None = Field(default=None, max_length=4000)
    panel: PlanPanel | None = None
    units: list[Position] | None = None
    mapVersion: Name | None = None


class Stories(Strict):
    action: Literal["list", "save", "delete"] = "list"
    story_id: Name | None = None
    name: Name | None = None
    modules: list[Name] | None = Field(default=None, max_length=500)
    revision: int | None = Field(default=None, ge=0)
    request_id: Name | None = None


class EditMedia(Strict):
    module: Name
    revision: int = Field(ge=0)
    key: Name
    title: Name | None = None
    entry_id: Name | None = None
    public: bool | None = None


class SceneLibrary(Strict):
    module: Name
    search: str = ""
    offset: int = Field(default=0, ge=0)
    plan_id: Name | None = None
    entry_id: Name | None = None


class Link(Strict):
    to: Name
    label: Name


class Evidence(Strict):
    bookId: Name | None = None
    title: Name | None = None
    page: int | None = Field(default=None, ge=1)
    quote: str = Field(default="", max_length=4000)


class Detail(Strict):
    label: Name
    text: str = Field(min_length=1, max_length=8000)
    page: int | None = Field(default=None, ge=1)
    quote: str = Field(default="", max_length=4000)
    related: list[Name] = Field(default_factory=list, max_length=100)


class Entry(Strict):
    order: int | None = None
    global_: bool = Field(default=False, alias="global")
    branches: list[Link] = Field(default_factory=list, max_length=200)
    facts: list[Detail] = Field(default_factory=list, max_length=200)
    bookId: Name | None = None
    page: int | None = Field(default=None, ge=1)
    pages: list[Annotated[int, Field(ge=1)]] = Field(default_factory=list)
    quote: str = Field(default="", max_length=4000)
    sources: list[Evidence] = Field(default_factory=list, max_length=200)
    templateName: Name | None = None
    templateOnly: bool = False
    statSource: Name | None = None
    id: Name
    name: Name
    kind: Name
    text: str = Field(max_length=32000)
    secret: bool = True
    links: list[Link] = Field(default_factory=list)
    tags: list[Name] = Field(default_factory=list)
    appearance: str = ""
    identity: str = ""
    disclosure: str = ""
    goal: str = ""
    when: str = ""
    numbers: str = ""


class MapPlan(Strict):
    module: Name
    action: Literal["schema", "load", "save"]
    version: Name | None = None
    revision: int | None = Field(default=None, ge=0)
    plan: dict | None = None
    use_for_new_games: bool = False


class SaveEntries(Strict):
    module: Name
    revision: int = Field(ge=0)
    entries: list[Entry] = Field(min_length=1, max_length=80)


class Manage(Strict):
    action: Literal["list", "schema", "call"] = "list"
    group: str = ""
    search: str = ""
    offset: int = Field(default=0, ge=0)
    operation: str = ""
    path: dict[str, str] = Field(default_factory=dict)
    query: dict = Field(default_factory=dict)
    body: dict | list | str | None = None
    body_file: Name | None = Field(default=None, description="以暂存的 UTF-8 JSON 文件代替 body")
    files: dict[str, str] = Field(default_factory=dict, description="表单字段到已暂存文件编号")
    request: Name | None = None


class Staging(Strict):
    action: Literal["append", "discard", "read"]
    name: Name
    offset: int = Field(default=0, ge=0)
    data: str = Field(default="", max_length=96000)


class VttEdit(Strict):
    layer: Literal["line_of_sight", "objects_line_of_sight", "portals", "lights",
                   "environment", "pixels_per_grid", "grid_offset"]
    op: Literal["add", "replace", "remove", "set"]
    index: int | None = Field(default=None, ge=0, description="从 0 开始，按前一步执行后的数组计数。")
    value: dict | list | float | None = Field(default=None, description="完整对象或折线。remove 不填。")


class Vtt(Strict):
    action: Literal["schema", "read", "save", "export", "patch", "preview"] = "read"
    map_id: Name
    revision: Name | None = None
    data: dict | None = None
    data_file: Name | None = Field(default=None, description="以暂存的 UTF-8 JSON 文件代替 data")
    clear: bool = False
    edits: list[VttEdit] = Field(default_factory=list, max_length=500)


class Artwork(Strict):
    module: Name
    action: Literal["status","configure","generate","retry","select","cancel","archive","import"] = "status"
    scope: Literal["off","prep","play","both"] = "off"
    limit: int = Field(default=0, ge=0)
    includeWorld: bool = False
    key: str = ""
    version: str = ""
    file: Name | None = None
    entry: Name | None = None
    category: Literal["地图","CG","NPC立绘","线索","怪物","封面"] = "CG"
    title: Name | None = None
    revision: int | None = None
    archive: bool = False


class Table(Strict):
    action: Literal["schema", "world", "verify", "exploration", "paint", "material", "prop_art", "random_tables"] = "schema"
    arguments: dict = Field(default_factory=dict)
    request: Name | None = None


class Workspace(Strict):
    operation: Literal["list","schema","call"] = "list"
    tool: str = ""
    arguments: dict = Field(default_factory=dict)
    campaign_id: Name | None = None


class Preparation(Strict):
    action: Literal["review_adopt","review_plan","review_pages","review_assets","review_check","review_fix","review_restore","parse","parse_status","parse_submit","map_trial","map_align","map_list","map_inspect","map_patch","map_view","visual_provider","visual_sources","visual_preflight","visual_patch","visual_status","visual_view","visual_regions","visual_claim","visual_crop","visual_bind","visual_receipt","visual_review","locate","templates","import_book","import_source","propose","proposals","report","publish","reread","list","schema","provider","create","inspect","launch","update","status","continue","submit",
                    "receipt","pause","resume","resolve","cancel","revoke"] = "list"
    task_id: Name | None = None
    arguments: dict = Field(default_factory=dict)



class LibraryMedia(Strict):
    kind: Literal["map", "gallery", "audio", "model", "token"]
    search: str = Field(default="", max_length=200)


class ImportMedia(LibraryMedia):
    id: Name


class SavePlans(Strict):
    imports: list[ImportMedia] = Field(default_factory=list, max_length=50)
    module: Name
    revision: int = Field(ge=0)
    plans: list[ScenePlan] = Field(max_length=50)
    remove_map_plans: list[Name] = Field(default_factory=list, max_length=50,
        description="仅在明确要求删除战斗或探索方案时填写 ID。仅删除时传 plans=[]，保留地图原件与存档。")


class NewCard(Strict):
    name: Name
    schema_ref: Name
    data: dict = Field(min_length=1, max_length=500)


class Create(Strict):
    request: Name
    cards: list[NewCard] = Field(min_length=1, max_length=8)


class Hosting(Strict):
    auto_host: bool = Field(default=False, description="由程序持续接收行动并自动唤醒本机 Codex，使用本机登录额度。只在用户要求自动主持时启用。")


class Resume(Hosting):
    prepared_task: UUID | None = Field(default=None, strict=False, description="仅用户明确授权接手专属备团分支时，传创建分支的任务 ID。branch 使用 launch 返回值，空回合只开场一次。")
    recover_pending: bool = Field(default=False, description="明确要求恢复原待回应行动时使用，适用于专属备团分支或自动主持。优先回放完整回应，否则自动主持会重新请求模型，可能消耗额度。")
    draft: str | None = Field(default=None, max_length=8000, description="仅恢复玩家已有输入到空白编辑框，不会发送。")
    request: Name
    branch: Name


class Start(Hosting):
    request: Name
    module: Name
    player: Name | NewCard
    companions: list[Name | NewCard] = Field(default_factory=list, max_length=7)
    title: Name | None = None
    opening: str | None = Field(default=None, min_length=1, max_length=1500)


def ticket(key: UUID):
    return Path.home() / ".arkham-desk" / (str(key) + ".launch")


COMMANDS = {
    "arkham_table": (Table, "跑团桌。schema 列出参数。random_tables 管理随机表，按 operation 搜索、读取、校验、试抽、保存、删除、复制到模组、战役暗掷或查历史。world 查看分支世界记录，手动主持可查人物视角、修正事实、设日期、编排条件和周期日程、推进时间及核对中断。verify 核验存档写入。exploration 编辑探索地图，paint、material 补绘，prop_art 管理配图。写入用唯一 request，生成或识图需先获准使用额度。回合内用 arkham_wait 和 arkham_action。"),
    "arkham_manage": (Manage, "发现与操作已开放的程序管理功能。list 按 group/search 检索，每页 40 个。schema 查 operation 参数，call 填 path、query 和 body，写入必须提供唯一 request。仅按用户授权执行删除、分享等有后果的操作。"),
    "arkham_staging": (Staging, "本连接暂存区。append 逐块写入 base64，offset 是已写入字节数。read 分块读取导出结果，discard 释放。name 仅文件名。"),
    "arkham_vtt": (Vtt, "原图 VTT 编辑。read 读取墙体、门窗、光源、网格及 revision。schema 查 data 格式。用 revision 和 edits 预检 preview 或原子修改 patch。数组用 add 追加、replace 或 remove 指定 index，环境、格距和偏移用 set。坐标以格为单位。save 提交完整几何和原 revision，清空需 clear。export 导出 UVTT 到暂存区。"),
    "arkham_artwork": (Artwork, "备团配图。status 查看预算和候选 key；configure 需明确授权模型额度；generate 或 retry 可能计费。archive=true 同步归档，或 archive 已生成版本。import 导入暂存 PNG。归档需 entry 和 revision，默认主持可见。"),
    "arkham_workspace": (Workspace, "本机资料库、书页和战役工具。先 list，再 schema 取 tool 参数，call 时传 arguments。备团大书/故事集时：先查文字层/OCR，优先读目录、开头总览和附录索引定位各短篇与前后引用页，再仅对缺字页、表格、数据块、乱码或地图页看原页图核对。个人战役工具需指定 campaign_id，提案仍由主人核准。"),
    "arkham_preparation": (Preparation, "原作备团默认全程保真。先 schema、locate、templates，工作台阅读目录、总览与附录。先 review_plan 调查物理页码，再 import_book（每篇独立 title，pages 含插画、地图、附录，纯图页 allow_empty=true），同书短篇用 arkham_stories 按序归集。review_pages 提交篇章完整 ranges、逐页分类、附录引用，疑似乱码、表格和图页须 view_page 核对。原文只可逐字校正，禁止翻译、总结、补写。仅无书籍的原始文本用 import_source。visual_preflight 后 review_assets 收集全部原作插画、封面、地图、玩家材料，保留私有未关联素材。review_check 查看下一步，缺页先补齐。禁止手写代替 parse；已有条目不得覆盖。app_model_configured 时询问使用 app（用户确认消耗后 confirm_model=true）或 mcp（逐步 parse_submit，严格按模板）；未配置用 mcp。parse_status 完成后必须 review_check，对照原图和原文检查披露、场景、完整怪物数值及能力。review_fix 每次仅修一个问题，禁止重写正文、推断或创作。review_restore 回退最近修复。重查验收，如实报告未解决项。旧的直接解析模组可经用户要求用 review_adopt 建核验基线，已有统一副本按授权 propose，创作须本人授权二次整理。地图用 map_list、map_inspect、map_view、map_patch。"),
    "arkham_save_entries": (SaveEntries, "按版本和 ID 新增或更新备团条目。新条目默认主持可见。省略可选字段保留原值，先用 arkham_preparation templates 核对字段，links、branches、facts 为完整列表，links 为完整出边，to 指向条目 ID。"),
    "arkham_stories": (Stories, "list 查询故事集、成员和 revision。save 创建或更新，传 name、完整有序 modules 编号、revision 和新的 UUID request_id；更新传 story_id。delete 传 story_id、revision 和新的 UUID request_id，仅删除故事集，保留模组。不能跨集抢占或修改战役。"),
    "arkham_edit_media": (EditMedia, "编辑当前模组的地图或画廊素材。key 使用 arkham_scene_library 的 media.rows[].id。title 改名，entry_id 关联条目（null 取消），变更关联默认不公开，public 控制玩家可见。"),
    "arkham_scene_library": (SceneLibrary, "按模组 ID 或名称读取备团条目、资源、场景方案和版本。search 筛选，每类 80 项，entry_id 取条目，plan_id 取完整方案。"),
    "arkham_map_plan": (MapPlan, "备团探索地图。schema 查看区域、光源、墙线和通道格式，load 读取已备团版本，save 需 revision 与完整 plan。默认只存版本，明确要求后再设 use_for_new_games。布阵用 arkham_save_plans 引用 mapVersion。"),
    "arkham_media": (LibraryMedia, "搜索当前账号资料库的地图、图片、音频、模型或棋子。将所选 kind、search 和 id 作为 arkham_save_plans 的 imports 一起存入备团。"),
    "arkham_save_plans": (SavePlans, "按 ID 增量新建或替换备团方案。地图用 explore 或 battle。静态信件、插画和影音用 cue 关联素材，信件原文可存 notes，只有需要玩家操作时才用 panel。先用 arkham_scene_library 取得 revision。entries 仅填直接关联条目 ID，media 填素材 key，related 填方案 ID，棋子坐标为百分比。只改备团，不发放物品。"),
    "arkham_resume_game": (Resume, "按 branch 接手空闲的单人 MCP 团。接手自主备团专属分支须用户明确授权并提供 prepared_task。已有开场不重发，不接管其他连接。"),
    "arkham_catalog": (Catalog, "查看当前账号的模组、角色和模板。用 character_id 核对自有角色、版本和试跑成员参数。指定 schema_ref 查字段，再指定 field 查目录候选。"),
    "arkham_create_characters": (Create, "仅按明确要求在角色库批量新建，data 用模板字段，目录值用名称或条目 ID。重试复用 request。"),
    "arkham_start_game": (Start, "开新团并连接本会话。module 用标题或 ID，player 是玩家，companions 是队友。可传角色名、ID 或明确授权的新卡对象。opening 为公开开场要求。重试复用 request。"),
}


def definitions():
    return [dict(name=k, description=d, inputSchema=m.model_json_schema()) for k, (m, d) in COMMANDS.items()] + [
        dict(name="arkham_disconnect", description="仅停止本 MCP 连接，保留已保存的回合。",
             inputSchema=dict(type="object", properties={}, additionalProperties=False)),
        dict(name="arkham_status", description="核对开团、首轮与保存进度。",
             inputSchema=dict(type="object", properties={}, additionalProperties=False))
    ]


def obj(**properties):
    return dict(type="object", properties=properties, required=list(properties), additionalProperties=False)


STRING = {"type": "string"}


STORY = obj(narration=STRING, dialogue=dict(type="array", items=obj(speaker=STRING, text=STRING)),
            memo=STRING)


def host_definitions():
    string = STRING
    action = obj(turn=string, request=string, name=string, arguments={"type": "object"})
    finish = obj(turn=string, **STORY["properties"])
    finish["required"] = ["turn", "narration"]
    wait = dict(type="object", properties={
        "seconds": dict(type="integer", minimum=0, maximum=20),
        "catalog": dict(type="string", enum=["recommended", "full"], default="recommended"),
        "turn": dict(type="string", description="当轮编号。配合 tool 仅查该动作的参数，不重复领取上下文。"),
        "tool": dict(type="string", description="从 available 选择一个动作名，须同时提供 turn。"),
        "receipt": dict(type="string", description="单独传已提交的 turn 查询该分支回执，不领取行动。"),
    }, additionalProperties=False)
    return [
        dict(name="arkham_wait", description="领取当前行动。先看 context.workflow，tools 是推荐动作。可传 turn 和 tool 查询 available 中任意动作，或 catalog=full 查看全部授权参数。waiting 时继续等待。单独传 receipt=已提交的 turn 查最终保存状态。", inputSchema=wait),
        dict(name="arkham_action", description="按 arkham_wait 返回的 tools 传 name 和 arguments。查事实用 recall_world，写变化用 record_world，人物视角用 npc_view，未知事实用 oracle，日程用 plan_event、cancel_plan、world_status，月历用 calendar_month，日期和时间用 set_calendar、advance_time、advance_until，遇 stopped 须停下，随机表用 draw_table。每个操作使用唯一 request，重试复用。",
             inputSchema=action),
        dict(name="arkham_finish", description="提交 turn 和 output 指定的全部字段。submitted 仅表示收到，通过 arkham_wait 的 receipt 查复核与保存结果。不要重复结算。",
             inputSchema=finish)]

