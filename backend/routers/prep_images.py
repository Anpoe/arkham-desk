"""Local owner operations for private illustrated prep."""

from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from typing import Literal
from uuid import UUID
from fastapi import APIRouter, Depends, Form, UploadFile
from pydantic import Field
from .. import api_keys
from ..services import prep_visual as visual, prep_tasks as tasks
from . import table_data, prep_worker


def routes(owner):
    router = APIRouter(prefix="/images")

    @router.post("/upload", openapi_extra=api_keys.EXCLUDED)
    def upload(
        file: UploadFile,
        module: str = Form(),
        document: str = Form(),
        pages: str = Form("[]"),
        user=Depends(owner),
    ):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "document.pdf"
            with path.open("wb") as out:
                while block := file.file.read(1024**2):
                    out.write(block)
                    visual.check(out.tell() <= 256 * 1024**2, "文件超过 256 MiB。", 413)
            try:
                import json

                args = visual.Source(module=module, document=document, pages=json.loads(pages))
            except (TypeError, ValueError):
                visual.check(False, "页码无效。", 422)
            return visual.inspect(user, args, path)

    @router.post("/book", openapi_extra=api_keys.EXCLUDED)
    def book(body: visual.Source, user=Depends(owner)):
        return visual.book_source(user, body)

    @router.post("/provider", openapi_extra=api_keys.EXCLUDED)
    def provider(user=Depends(owner)):
        return prep_worker.provider("vision")[0]

    @router.post("/confirm", openapi_extra=api_keys.EXCLUDED)
    def confirm(body: Confirm, user=Depends(owner)):
        with closing(table_data.connect()) as db, db:
            tasks.begin(db)
            s = visual.load(db, user.id, body.source_id)
            visual.check(
                s.get("generation") == table_data.scope(user)["generation"]
                and isinstance(s.get("pages"), list)
            )
            if body.revoke:
                s.pop("grant", None)
                visual.save(db, user.id, s)
                return dict(authorized=False)
            visual.verify_access(user, s)
            if body.service:
                s["grant"] = dict(
                    service=body.service,
                    expires=int(time.time()) + 1800,
                    limit=body.limit,
                    pixels=body.pixels,
                )
                visual.save(db, user.id, s)
                return dict(authorized=True)
            m = tasks.read_module(db, user.id, s)
            text = visual.transcript(s)
            visual.check(
                text and not m.get("source") and s["document"] == "@source",
                "未获得可用正文或已有原文，请核对。",
            )
            m.update(source=text)
        return table_data.persist(
            table_data.Change(kind="modules", id=s["module"], revision=body.revision, value=m), user
        )

    @router.post("/{key}/{action}", openapi_extra=api_keys.EXCLUDED)
    def work(
        key: UUID,
        action: Literal[
            "status", "shelf", "preview", "propose", "apply", "reject", "undo", "share"
        ],
        body: visual.Work,
        user=Depends(owner),
    ):
        if action == "share":
            return visual.share(user, str(key), body)
        return visual.edit(user, str(key), action, body)

    return router


class Confirm(tasks.Strict):
    revoke: bool = False
    source_id: str
    revision: int
    service: str = ""
    limit: int = Field(default=20, ge=1, le=1000)
    pixels: int = Field(default=80000000, ge=1, le=2000000000)
