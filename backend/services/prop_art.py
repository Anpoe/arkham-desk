"""Owner-scoped, opt-in prop artwork in the paired table library."""

from __future__ import annotations
from typing import TYPE_CHECKING
from collections.abc import Callable
from sqlite3 import Connection

if TYPE_CHECKING:
    from ..auth import CurrentUser
import base64
from contextlib import closing
import hashlib
import io
import json
import os
import time
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException
import httpx
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field

from .keeper import label

MODEL = "gpt-image-1.5"


class ArtCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    module: str = Field(min_length=1, max_length=128)
    branch: str = Field(default="", max_length=128)
    action: Literal["status", "configure", "generate", "retry", "cancel", "read", "select"] = (
        "status"
    )
    scope: Literal["off", "prep", "play", "both"] = "off"
    limit: int = Field(default=0, ge=0, le=9007199254740991)
    key: str = Field(default="", max_length=64)
    version: str = Field(default="", max_length=40)
    thumb: bool = False
    includeWorld: bool = False


def setup(db: Connection) -> None:
    db.execute("""CREATE TABLE IF NOT EXISTS prop_budget(
        owner TEXT, module TEXT, scope TEXT, ceiling INTEGER, spent INTEGER,
        PRIMARY KEY(owner,module))""")
    db.execute("""CREATE TABLE IF NOT EXISTS prop_images(
        owner TEXT, module TEXT, fingerprint TEXT, token TEXT, status TEXT,
        started REAL, data BLOB, thumb BLOB, active INTEGER, PRIMARY KEY(owner,module,token))""")
    db.execute("""CREATE TABLE IF NOT EXISTS prop_pins(
        owner TEXT, module TEXT, branch TEXT, fingerprint TEXT, token TEXT,
        PRIMARY KEY(owner,module,branch,fingerprint))""")
    db.execute("CREATE INDEX IF NOT EXISTS prop_index ON prop_images(owner,module,fingerprint)")


WORLD = {
    "人物": "人物肖像",
    "怪物": "怪物立绘",
    "地点": "场景微缩模型",
    "场景": "场景微缩模型",
    "线索": "线索物件",
    "传闻与线索": "线索物件",
}


def render(prompt: str) -> bytes:
    with httpx.Client(timeout=120, follow_redirects=False) as client:
        response = client.post(
            "https://api.openai.com/v1/images/generations",
            headers={"Authorization": "Bearer " + os.environ["ARKHAM_PROP_IMAGE_KEY"]},
            json=dict(
                model=MODEL,
                size="1024x1024",
                quality="medium",
                background="transparent",
                output_format="png",
                n=1,
                prompt="Single tabletop RPG illustration of the requested subject. Isolated, full silhouette, "
                "transparent background, no label, no writing. Public object description: "
                + prompt,
            ),
        )
        response.raise_for_status()
        return base64.b64decode(response.json()["data"][0]["b64_json"], validate=True)


def verify(data: bytes) -> tuple[bytes, bytes]:
    if len(data) > 16_000_000:
        raise ValueError
    with Image.open(io.BytesIO(data), formats=["PNG"]) as img:
        if not 128 <= min(img.size) <= max(img.size) <= 2048 or img.mode != "RGBA":
            raise ValueError
        alpha = img.getchannel("A")
        hist = alpha.histogram()
        if (
            sum(hist[:8]) < img.width * img.height * 0.03
            or sum(hist[248:]) < img.width * img.height * 0.02
        ):
            raise ValueError
        out = io.BytesIO()
        img.info.clear()
        img.save(out, format="PNG")
        img.thumbnail((160, 160))
        small = io.BytesIO()
        img.save(small, format="PNG")
        return out.getvalue(), small.getvalue()


def load(db: Connection, owner: str, kind: str, key: str) -> dict:
    row = db.execute(
        "SELECT body FROM library WHERE owner=? AND kind=? AND id=?", (owner, kind, key)
    ).fetchone()
    if not row:
        raise HTTPException(404, "未找到已保存的模组或存档。")
    return json.loads(row[0])


def candidates(db: Connection, owner: str, cmd: ArtCommand, world: bool) -> dict[str, dict]:
    module = load(db, owner, "modules", cmd.module)
    existing = {a.get("entryId") for a in module.get("assets") or [] if a.get("public")}
    entries = [
        e
        for e in module.get("entries", [])
        if (e.get("kind") in ("物品", "宝藏与物品") or (world and e.get("kind") in WORLD))
        and not e.get("secret")
        and e.get("id")
        and e["id"] not in existing
    ]
    # Prefer campaign-wide objects, then those referenced in more public entries.
    uses: dict[str, int] = {}
    for e in module.get("entries", []):
        if not e.get("secret"):
            for link in e.get("links") or []:
                ref = link.get("to")
                if isinstance(ref, str):
                    uses[ref] = uses.get(ref, 0) + 1
    entries.sort(key=lambda e: (bool(e.get("global")), uses.get(e["id"], 0)), reverse=True)
    # A play-time card can reuse a prepared subject only on an exact public match.
    subjects = {
        (e.get("name"), e.get("appearance") or ""): WORLD[e["kind"]]
        for e in entries
        if e["kind"] in WORLD
        and isinstance(e.get("name"), str)
        and isinstance(e.get("appearance") or "", str)
    }
    scene = ""
    if cmd.branch:
        game = load(db, owner, "sessions", cmd.branch)
        if game["moduleId"] != cmd.module:
            raise HTTPException(409, "存档所属模组已变更。")
        state = game["state"]
        scene = state.get("scene")
        entries = [
            p
            for p in state.get("props", [])
            if not p.get("art")
            and p.get("template") == "item-v1"
            and any(a["id"] == p.get("owner") for a in state["actors"])
        ]
    result: dict[str, dict] = {}
    for entry in entries:
        name = entry.get("name")
        if not label(name, 80) or ("银" in name and "怀表" in name):
            continue
        look = entry.get("description" if cmd.branch else "appearance") or ""
        if look and not label(look, 240):
            continue
        prompt = (name + " " + look).strip()
        subject = WORLD.get(entry.get("kind")) if not cmd.branch else subjects.get((name, look))
        if cmd.branch and (entry.get("panel") or {}).get("kind") == "dialogue":
            if not world:
                continue
            subject = subject or "人物肖像"
        if subject:
            prompt = f"{subject} · {prompt}"
        key = hashlib.sha256(json.dumps([MODEL, prompt], ensure_ascii=False).encode()).hexdigest()
        row = result.setdefault(
            key, dict(key=key, prompt=prompt, id=entry["id"], scene=scene, refs=[])
        )
        row["refs"].append(
            dict(id=entry["id"], version=entry.get("version") or entry.get("origin"))
        )
    return result


def work(
    cmd: ArtCommand,
    user: CurrentUser,
    connect: Callable[[], Connection],
    validate: Callable[[CurrentUser], None],
) -> dict:
    owner = user.id
    account = owner, cmd.module
    enabled = bool(os.getenv("ARKHAM_PROP_IMAGE_KEY"))
    with closing(connect()) as db, db:
        setup(db)
        db.execute("BEGIN IMMEDIATE")
        scope, limit, spent = db.execute(
            "SELECT scope,ceiling,spent FROM prop_budget WHERE owner=? AND module=?", account
        ).fetchone() or ("off", 0, 0)
        world = scope.endswith(":world")
        scope = scope.removesuffix(":world")
        db.execute(
            "UPDATE prop_images SET status='failed' WHERE owner=? AND module=? AND status='running' "
            "AND started<?",
            (*account, time.time() - 300),
        )
        if cmd.action == "configure":
            if cmd.scope != "off" and (not enabled or cmd.limit < 1):
                raise HTTPException(409, "请核对服务配置和请求上限。")
            scope, limit = cmd.scope, cmd.limit
            world = cmd.includeWorld and scope != "off"
            db.execute(
                "INSERT OR REPLACE INTO prop_budget VALUES(?,?,?,?,?)",
                (*account, scope + (":world" if world else ""), limit, spent),
            )
        if cmd.action in ("cancel", "configure"):
            db.execute(
                "UPDATE prop_images SET status='cancelled' WHERE owner=? AND module=? AND status='running'",
                account,
            )
        rows = candidates(db, owner, cmd, world)
        permitted = enabled and scope in ("both", "play" if cmd.branch else "prep")
        if cmd.action in ("status", "configure", "cancel"):
            for fingerprint, token, status, active in db.execute(
                "SELECT fingerprint,token,status,active FROM prop_images WHERE owner=? AND module=? "
                "ORDER BY started DESC",
                account,
            ):
                if fingerprint in rows:
                    row = rows[fingerprint]
                    row.setdefault("status", status)
                    row.setdefault("latest", token)
                    if status == "ready":
                        row.setdefault("versions", []).append(token)
                        if active:
                            row["active"] = token
            if cmd.branch:
                for fingerprint, item in rows.items():
                    if not item.get("active"):
                        continue
                    pin = (*account, cmd.branch, fingerprint)
                    db.execute(
                        "INSERT OR IGNORE INTO prop_pins VALUES(?,?,?,?,?)", (*pin, item["active"])
                    )
                    item["active"] = db.execute(
                        "SELECT token FROM prop_pins WHERE owner=? AND module=? AND branch=? AND fingerprint=?",
                        pin,
                    ).fetchone()[0]
                    item.pop("versions", None)
                    item.pop("latest", None)
            return dict(
                enabled=enabled,
                allowed=permitted,
                includeWorld=world,
                scope=scope,
                limit=limit,
                spent=spent,
                items=list(rows.values()),
            )
        target = rows.get(cmd.key)
        if not target:
            raise HTTPException(409, "素材来源已变化。")
        key = (*account, cmd.key)
        if cmd.branch and cmd.action in ("read", "select"):
            if (
                cmd.action == "select"
                or not db.execute(
                    "SELECT 1 FROM prop_pins WHERE owner=? AND module=? AND branch=? AND fingerprint=? AND token=?",
                    (*account, cmd.branch, cmd.key, cmd.version),
                ).fetchone()
            ):
                raise HTTPException(409, "当前分支没有绑定此版本。")
        if cmd.action in ("read", "select"):
            image = db.execute(
                "SELECT data,thumb FROM prop_images WHERE owner=? AND module=? AND fingerprint=? "
                "AND token=? AND status='ready'",
                (*key, cmd.version),
            ).fetchone()
            if not image:
                raise HTTPException(404, "图片版本不存在。")
            if cmd.action == "read":
                return dict(
                    src="data:image/png;base64," + base64.b64encode(image[int(cmd.thumb)]).decode()
                )
            db.execute(
                "UPDATE prop_images SET active=(token=?) WHERE owner=? AND module=? AND fingerprint=?",
                (cmd.version, *key),
            )
            return dict(status="ready")
        prior = db.execute(
            "SELECT status,token FROM prop_images WHERE owner=? AND module=? AND fingerprint=? "
            "ORDER BY started DESC LIMIT 1",
            key,
        ).fetchone()
        if prior and (cmd.action != "retry" or prior[0] == "running" or prior[1] != cmd.version):
            return dict(status=prior[0])
        if not permitted or spent >= limit:
            raise HTTPException(409, "未启用生图或已达到请求上限。")
        if db.execute(
            "SELECT 1 FROM prop_images WHERE owner=? AND module=? AND status='running'", account
        ).fetchone():
            return dict(status="queued")
        token = uuid4().hex
        db.execute(
            "INSERT INTO prop_images VALUES(?,?,?,?,?,?,NULL,NULL,0)",
            (*key, token, "running", time.time()),
        )
        db.execute("UPDATE prop_budget SET spent=spent+1 WHERE owner=? AND module=?", account)
    status = "failed"
    data = thumb = None
    try:
        data, thumb = verify(render(target["prompt"]))
        status = "ready"
    except (
        httpx.HTTPError,
        ValueError,
        KeyError,
        IndexError,
        OSError,
        TypeError,
        Image.DecompressionBombError,
    ):
        pass
    try:
        validate(user)
        with closing(connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if candidates(db, owner, cmd, world).get(cmd.key) != target:
                status = "cancelled"
            if not db.execute(
                "SELECT 1 FROM prop_images WHERE owner=? AND module=? AND fingerprint=? AND token=? "
                "AND status='running'",
                (*key, token),
            ).fetchone():
                return dict(status="cancelled")
            if status == "ready":
                db.execute(
                    "UPDATE prop_images SET active=0 WHERE owner=? AND module=? AND fingerprint=?",
                    key,
                )
            else:
                data = thumb = None
            db.execute(
                "UPDATE prop_images SET status=?,data=?,thumb=?,active=? WHERE owner=? AND module=? "
                "AND fingerprint=? AND token=?",
                (status, data, thumb, int(status == "ready"), *key, token),
            )
        return dict(status=status)
    except HTTPException:
        return dict(status="cancelled")
