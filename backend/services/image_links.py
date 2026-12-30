"""Refresh linked covers only on explicit library edits, never on file replacement."""
import hashlib
from contextlib import contextmanager
from pathlib import Path

from ..metadata import export
from ..models import Audio, Book, Campaign, GameSystem
from ..models.base import _utcnow
from ..models.media import ImageLink
from .books import covers


def bind_image(db, kind, target, body=None, data=None):
    key = (kind, target)
    link = db.get(ImageLink, key)
    if body is None or body.source_type != "map":
        if link:
            db.delete(link)
        return
    if not link:
        link = ImageLink(kind=kind, target=target)
        db.add(link)
    link.source = body.source_id
    link.digest = hashlib.sha256(data).hexdigest()


@contextmanager
def refresh_covers(db, source, before, data):
    from ..routers.campaigns import uploads
    from ..routers.audio.covers import AUDIO_COVER_DIR
    from ..routers.systems.covers import SYSTEM_COVER_DIR

    changed = []
    books = []
    obsolete = []
    undo = {}
    digest = hashlib.sha256(data).hexdigest()

    def write(path, content):
        path = Path(path)
        undo[path] = path.read_bytes() if path.exists() else None
        covers._write_atomic(str(path), content)

    try:
        for link in db.query(ImageLink).filter_by(source=source, digest=before).with_for_update():
            kind, key = link.kind, link.target
            model = {"campaign": Campaign, "book": Book, "audio": Audio, "system": GameSystem}[kind]
            obj = db.get(model, key)
            filename = getattr(obj, "banner_path" if kind == "campaign" else "cover_image", None)
            if not filename or Path(filename).name != filename:
                db.delete(link)
                continue
            if kind == "campaign":
                image = uploads._make_banner_thumb(data, None, None)
                if not image:
                    raise ValueError("Invalid campaign image")
                # Existing device uploads may retain their original PNG/JPEG extension.
                full = image if filename.endswith(".webp") else data
                write(Path(uploads._BANNER_DIR) / filename, full)
                write(uploads._banner_thumb_path(key), image)
                obj.updated_at = _utcnow()
            elif kind == "book":
                image = covers.encode_cover(data, None)
                name = f"{key}_{hashlib.sha256(image).hexdigest()[:12]}.webp"
                if name != filename:
                    write(Path(covers.BOOK_COVER_DIR) / name, image)
                    obsolete.append(Path(covers.BOOK_COVER_DIR) / filename)
                    obj.cover_image = name
                    books.append(obj)
            else:
                directory = AUDIO_COVER_DIR if kind == "audio" else SYSTEM_COVER_DIR
                write(Path(directory) / filename, data)
            link.digest = digest
            changed.append([kind, key])
        yield changed
    except BaseException:
        for path, old in undo.items():
            if old is None:
                path.unlink(missing_ok=True)
            else:
                covers._write_atomic(str(path), old)
        raise

    for book in books:
        export.refresh_existing_safe(db, book)
    for path in obsolete:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass  # The normal orphan sweep retries this.
