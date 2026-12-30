"""Random tables share the table permission of their HTTP endpoints."""
import json
from typing import Literal

from pydantic import Field

from ... import api_keys
from ...services.roll_commands import Command, execute
from ._base import Tool


class Browse(Command):
    operation: Literal["list", "read", "validate", "preview", "history"] = "list"


class Change(Command):
    operation: Literal["save", "delete", "copy_to_module", "draw"]
    request: str = Field(min_length=1, max_length=200, description="唯一操作编号，重试复用。")


def run(args, ctx):
    result = execute(ctx.user, args, getattr(args, "request", None))
    return json.dumps(result, ensure_ascii=False)


TOOLS = (
    Tool(name="read_random_tables", title="查询与试抽随机表",
         description="list 搜索个人表、示例和分类，指定 module 浏览备团表。read 读取原表，validate 校验，"
                     "preview 试抽不入档，history 用 campaign_id 查看自己的主持暗掷历史。",
         arguments=Browse, permission="table", level=api_keys.LEVEL_READ, min_role="admin", run=run),
    Tool(name="write_random_tables", title="管理随机表与战役暗掷",
         description="save 新建或按 table_id、version 修改。delete 删除需核对版本。copy_to_module 复制快照需 revision。"
                     "draw 传个人 campaign_id 和通用或示例 table_id，记录私密结果。仅在用户授权范围内写入。",
         arguments=Change, permission="table", level=api_keys.LEVEL_WRITE, min_role="admin",
         destructive=True, run=run),
)
