"""Character portraits: upload, serve, delete.

Follows the campaign character-art path — the same image types, the same size
cap, the same "store a filename, not a path" rule — because a portrait is the
same kind of thing and should behave the same way. Portraits live in their own
directory rather than under a campaign's uploads, since a character may have no
campaign.
"""
import os
from ...services.characters.user_schemas import schema_row
import re
from pathlib import Path
from io import BytesIO
from PIL import Image
from ...config import LIBRARY_PATH, THUMB_DIR
from ...models import GenericMap
from ...services.media.access import assert_media_access
from ...indexer.metadata import resolve_collection_dir
from ...indexer.hashing import hash_file
from ...indexer._context import thumb_path_for
from ...indexer.constants import MEDIA_THUMB_SIZES
from ...indexer import generate_thumbnail

from fastapi import Depends, File, HTTPException, Request, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, object_session
from ...config import logger

from ...auth import CurrentUser, get_current_user
from ...config import CHARACTER_PORTRAIT_DIR, get_db
from ...file_cache import cached_file_response
from ...models import Character
from ...services.upload_images import is_upload_image
# The image types a portrait may be, mirroring campaign character art. Shared
# with importing, which accepts a portrait embedded in another tool's export.
from ...services.characters.importing import MAX_PORTRAIT_BYTES, PORTRAIT_TYPES
from ._helpers import editable_character_or_404, readable_character_or_404


def read_image(upload: UploadFile, what: str = "A portrait") -> tuple[bytes, str]:
    """The upload's bytes and the extension for its content type.

    Shared with a sheet's image fields, which follow the portrait's rules.
    """
    if upload.content_type is None or upload.content_type not in PORTRAIT_TYPES:
        allowed = ", ".join(sorted(PORTRAIT_TYPES))
        raise HTTPException(
            status_code=400, detail=f"{what} must be one of: {allowed}"
        )
    data = upload.file.read(MAX_PORTRAIT_BYTES + 1)
    if len(data) > MAX_PORTRAIT_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"{what} may be at most {MAX_PORTRAIT_BYTES // (1024 * 1024)} MB",
        )
    if not data:
        raise HTTPException(status_code=400, detail="That file is empty")

    # Verify the bytes really decode as one of the accepted image formats, so
    # neither a renamed executable nor a file in some other format Pillow can
    # read (TIFF, PPM, ...) is stored and served back as one.
    if not is_upload_image(data):
        raise HTTPException(status_code=400, detail="That file is not an image")
    return data, PORTRAIT_TYPES[upload.content_type]


def remove_portrait_files(character_id: str) -> None:
    for extension in set(PORTRAIT_TYPES.values()):
        candidate = os.path.join(CHARACTER_PORTRAIT_DIR, f"{character_id}{extension}")
        if os.path.isfile(candidate):
            os.remove(candidate)


def _newest_portrait_mtime_ns(character_id: str) -> int:
    """The mtime of the portrait this upload replaces, or 0 if there is none."""
    mtimes = []
    for extension in set(PORTRAIT_TYPES.values()):
        candidate = os.path.join(CHARACTER_PORTRAIT_DIR, f"{character_id}{extension}")
        try:
            mtimes.append(os.stat(candidate).st_mtime_ns)
        except OSError:
            continue
    return max(mtimes, default=0)


def _keep_mtime_moving(path: str, previous_ns: int) -> None:
    """Make ``path``'s mtime strictly later than the portrait it replaced.

    ``portrait_version`` is the file's ``st_mtime_ns`` (``core._portrait_version``)
    and the client puts it in the image URL so a replacement is not served from
    cache. Linux stamps files from a coarse clock, so two uploads landing in the
    same tick would otherwise share a version and the browser would go on showing
    the old picture (issue #675).
    """
    if previous_ns and os.stat(path).st_mtime_ns <= previous_ns:
        os.utime(path, ns=(previous_ns + 1, previous_ns + 1))


def _image_extension(data: bytes) -> str:
    with Image.open(BytesIO(data)) as image:
        extension = PORTRAIT_TYPES.get(Image.MIME.get(image.format, ""))
    if not extension:
        raise HTTPException(400, "请选择 PNG、JPEG、WebP 或 GIF 图片")
    return extension


def _gallery_name(value: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', value).strip(' .')
    name = name.encode()[:220].decode(errors="ignore").rstrip(' .') or "portrait"
    if re.match(r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)', name, re.I):
        name = "_" + name
    return name


def _archive_portrait(db: Session, data: bytes, name: str, ext: str, schema_ref: str,
                      *, owner_id: str, existing: GenericMap | None = None) -> Path:
    root = Path(LIBRARY_PATH).resolve()
    gallery = resolve_collection_dir(root, "gallery")
    schema = schema_row(db, owner_id, schema_ref)
    rule = schema.name if schema and schema.name else schema_ref
    folder = gallery / "char" / _gallery_name(rule)
    if any(part.is_symlink() for part in (gallery, folder.parent, folder)):
        raise HTTPException(400, "角色卡目录不能是符号链接")
    folder.mkdir(parents=True, exist_ok=True)
    stem = _gallery_name(name)
    for number in range(1, 10001):
        suffix = "" if number == 1 else f" ({number})"
        path = folder / f"{stem}{suffix}{ext}"
        try:
            with path.open("xb") as output:
                output.write(data)
        except FileExistsError:
            if path.is_symlink() or not path.is_file() or path.stat().st_size != len(data) or path.read_bytes() != data:
                continue
        break
    else:
        raise HTTPException(409, "同名头像过多")
    row = db.query(GenericMap).filter_by(filepath=str(path)).first()
    if row and not row.is_missing:
        return path
    thumb = thumb_path_for(THUMB_DIR, "maps", path.stem.replace("_", " ").replace("-", " "), str(path))
    Path(thumb).parent.mkdir(parents=True, exist_ok=True)
    item = row or existing or GenericMap()
    item.filename = path.name
    item.filepath = str(path)
    item.relative_path = path.relative_to(root).as_posix()
    item.file_size = len(data)
    item.file_mtime = path.stat().st_mtime
    item.content_hash = hash_file(str(path))
    item.is_missing = False
    item.has_thumbnail = bool(generate_thumbnail(str(path), thumb, size=MEDIA_THUMB_SIZES["maps"]))
    db.add(item)
    db.flush()
    return path


def upload_portrait(
    character_id: str,
    file: UploadFile | None = File(None),
    gallery_id: str | None = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Set a character's portrait. Only someone who may edit the character may."""
    character = editable_character_or_404(db, character_id, current_user.id)
    if gallery_id and not file:
        item = db.query(GenericMap).filter_by(id=gallery_id, is_missing=False).first()
        if not item or not item.relative_path.startswith("gallery/"):
            raise HTTPException(404, "画廊图片不存在")
        assert_media_access(db, current_user, "map", item.id)
        try:
            with open(item.filepath, "rb") as source:
                data = source.read(MAX_PORTRAIT_BYTES + 1)
        except OSError:
            raise HTTPException(404, "画廊图片不可用")
        if len(data) > MAX_PORTRAIT_BYTES:
            raise HTTPException(413, "头像不能超过 5 MB")
        if not is_upload_image(data):
            raise HTTPException(400, "图片格式不支持")
        ext = _image_extension(data)
    elif file and not gallery_id:
        data, _ = read_image(file)
        ext = _image_extension(data)
    else:
        raise HTTPException(422, "请选择一张图片")
    filename = store_portrait(character, data, ext, archive=(not gallery_id and current_user.role == "admin"))
    db.commit()
    # The version the character's own payload reports, so the client can show
    # the new image straight away under a URL no cache has seen.
    version = os.stat(os.path.join(CHARACTER_PORTRAIT_DIR, filename)).st_mtime_ns
    return {"portrait_path": filename, "portrait_version": version}


def store_portrait(character: Character, data: bytes, extension: str, *, archive: bool = False) -> str:
    """Write already-verified image bytes as a character's portrait.

    The caller commits. Replacing drops the old file first: a character has
    one portrait, and leaving the previous extension behind would orphan it.
    The framing goes too: a focus point chosen for one picture means nothing
    on the next.
    """
    db = object_session(character)
    if archive and db is not None:
        try:
            with db.begin_nested():
                _archive_portrait(db, data, character.name or "portrait", _image_extension(data), character.schema_ref,
                                  owner_id=character.user_id)
        except (OSError, IntegrityError, HTTPException) as exc:
            logger.warning("Portrait gallery archive skipped (library may be read-only): %s", exc)
    previous_ns = _newest_portrait_mtime_ns(character.id)
    remove_portrait_files(character.id)
    character.portrait_crop = None
    filename = f"{character.id}{extension}"
    path = os.path.join(CHARACTER_PORTRAIT_DIR, filename)
    with open(path, "wb") as handle:
        handle.write(data)
    _keep_mtime_moving(path, previous_ns)
    character.portrait_path = filename
    return filename


def get_portrait(
    character_id: str,
    request: Request,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Serve a portrait to anyone who may read the character."""
    character = readable_character_or_404(db, character_id, current_user.id)
    if not character.portrait_path:
        raise HTTPException(status_code=404, detail="No portrait")
    path = os.path.join(CHARACTER_PORTRAIT_DIR, character.portrait_path)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="No portrait")
    return cached_file_response(request, path)


def delete_portrait(
    character_id: str,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Remove a character's portrait."""
    character = editable_character_or_404(db, character_id, current_user.id)
    remove_portrait_files(character_id)
    character.portrait_path = None
    character.portrait_crop = None
    db.commit()
    return {"deleted": True, "id": character_id}
