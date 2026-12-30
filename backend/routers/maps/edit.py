"""Local collection shortcuts and in-place raster edits."""
import hashlib
import os
import shutil
import threading
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ...auth import CurrentUser, require_admin
from ...config import THUMB_DIR, env, get_db
from ...services.content_cache import invalidate_map_renders
from ...services.image_links import refresh_covers
from ...indexer import generate_thumbnail, slugify
from ...services import library_fs as fs
from ...services.library_fs.paths import assert_not_linked, assert_writable
from .core import _load_accessible_map

router = APIRouter()
_lock = threading.Lock()


@router.post("/local/open/{section}")
def open_collection(section: Literal["books", "armory", "maps", "gallery", "tokens", "audio", "models"],
                    request: Request, user: CurrentUser = Depends(require_admin)):
    local = {"127.0.0.1", "::1", "localhost"}
    if (os.name != "nt" or not request.client or request.client.host not in local
            or request.url.hostname not in local or request.headers.get("x-forwarded-for")
            or request.headers.get("forwarded")):
        raise HTTPException(403, "仅支持本机 Windows 管理员打开目录。")
    try:
        folder = fs.safe_join(section)
        assert_not_linked(folder)
        folder.mkdir(exist_ok=True)
        if not folder.is_dir():
            raise HTTPException(409, "资源路径不是文件夹。")
        os.startfile(str(folder))
    except (OSError, fs.LibraryFSError):
        raise HTTPException(409, "无法打开目录，请检查资料库路径和权限。") from None
    return {"ok": True}


class RasterEdit(BaseModel):
    x: int = Field(ge=0)
    y: int = Field(ge=0)
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    turns: int = Field(ge=0, le=3)
    flip: bool
    revision: str


def _revision(path):
    stat = path.stat()
    return f"{stat.st_mtime_ns}-{stat.st_size}"


def _source(db, user, identifier):
    if identifier.startswith("draft-"):
        from ..table_media import _asset
        return None, _asset(db, identifier, user)
    row = _load_accessible_map(identifier, user, db)
    if row.vtt_data:
        raise HTTPException(409, "此地图含 VTT 标注，无法直接裁剪或旋转。")
    if Path(row.filename).suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise HTTPException(422, "仅支持 PNG、JPEG 和 WebP 静态图片。")
    try:
        path = fs.safe_join(row.relative_path, must_exist=True)
        assert_not_linked(path)
        assert_writable(path)
        if not path.samefile(row.filepath):
            raise HTTPException(409, "文件路径已改变，请重新扫描。")
        return row, path
    except (OSError, fs.LibraryFSError):
        raise HTTPException(409, "无法写入该资源。") from None


@router.get("/maps/{identifier}/edit")
def revision(identifier: str, user: CurrentUser = Depends(require_admin), db: Session = Depends(get_db)):
    _, path = _source(db, user, identifier)
    return {"revision": _revision(path)}


def _render(path: Path, target: Path, edit: RasterEdit):
    with Image.open(path, formats=["JPEG", "PNG", "WEBP"]) as source:
        if getattr(source, "is_animated", False) or source.width * source.height > 64000000:
            raise HTTPException(422, "仅支持不超过 6400 万像素的静态图片。")
        image = ImageOps.exif_transpose(source)
        if edit.flip:
            image = ImageOps.mirror(image)
        if edit.turns:
            image = image.rotate(-90 * edit.turns, expand=True)
        if edit.x + edit.width > image.width or edit.y + edit.height > image.height:
            raise HTTPException(422, "裁剪范围超出原图。")
        image = image.crop((edit.x, edit.y, edit.x + edit.width, edit.y + edit.height))
        image.save(target, format=source.format, quality=95)


@router.post("/maps/{identifier}/edit")
def save_image(identifier: str, edit: RasterEdit, user: CurrentUser = Depends(require_admin),
               db: Session = Depends(get_db)):
    try:
        with _lock:
            row, path = _source(db, user, identifier)
            if _revision(path) != edit.revision:
                raise HTTPException(409, "图片已更改，请重新打开编辑器。")
            with TemporaryDirectory(dir=path.parent, prefix=".edit-") as work:
                target = Path(work) / "edited"
                _render(path, target, edit)
                digest = hashlib.sha256(target.read_bytes()).hexdigest()
                if _revision(path) != edit.revision:
                    raise HTTPException(409, "图片已更改，请重新打开编辑器。")
                if row is None:
                    from ..table_media import _draft_path
                    new_id = f"draft-{uuid.uuid4().hex}-{digest}"
                    target.replace(_draft_path(user.id, new_id))
                    return {"id": new_id, "digest": digest}
                slug = slugify(Path(row.filename).stem.replace("_", " ").replace("-", " "))
                suffix = hashlib.md5(row.filepath.encode()).hexdigest()[:8]
                thumb = Path(THUMB_DIR) / "maps" / f"{slug}_{suffix}.webp"
                backup = Path(env.DATA_PATH) / "image-backups" / uuid.uuid4().hex / path.name
                backup.parent.mkdir(parents=True)
                shutil.copy2(path, backup)
                shutil.copymode(path, target)
                target.replace(path)
                try:
                    thumb.unlink(missing_ok=True)
                    row.has_thumbnail = generate_thumbnail(str(path), str(thumb), size=(400, 400))
                    row.file_size = path.stat().st_size
                    row.file_mtime = path.stat().st_mtime
                    row.content_hash = digest
                    before = hashlib.sha256(backup.read_bytes()).hexdigest()
                    with refresh_covers(db, identifier, before, path.read_bytes()) as changed:
                        db.commit()
                except Exception:
                    db.rollback()
                    shutil.copy2(backup, target)
                    target.replace(path)
                    generate_thumbnail(str(path), str(thumb), size=(400, 400))
                    raise
                invalidate_map_renders(str(path))
                return {"id": identifier, "digest": digest, "covers": changed}
    except (ValueError, OSError, Image.DecompressionBombError):
        raise HTTPException(422, "图片处理失败，请检查文件格式、大小和写入权限。") from None
