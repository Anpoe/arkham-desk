"""Delete a verified upload only after the campaign transaction commits."""

import hashlib
import stat
import sqlite3
from pathlib import Path
from sqlalchemy.orm import Session
from ...config import CAMPAIGN_UPLOAD_DIR
from ...models import Campaign, CampaignFile
from ...models.hosting import DeferredUpload, HostOrigin
from .hosting import lock_writes
from .lifecycle import foreign_reference
from .upload_files import campaign_upload_paths
from ..library_fs.protection import reserve
from ..library_fs.constants import LibraryFSError

ROOT = Path(CAMPAIGN_UPLOAD_DIR)


def identity(file: Path) -> str:
    if (
        file.parent.parent != ROOT
        or file.parent.name in (".", "..")
        or not file.resolve().is_relative_to(ROOT.resolve())
    ):
        raise ValueError("unsafe")
    for path in (ROOT, file.parent, file):
        mode = path.lstat()
        if (
            path.is_symlink()
            or getattr(mode, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ):
            raise ValueError("unsafe")
    if not stat.S_ISREG(mode.st_mode) or mode.st_nlink != 1:
        raise ValueError("unsafe")
    with file.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    return f"{mode.st_dev}:{mode.st_ino}:{mode.st_mtime_ns}:{digest}"


def schedule(db: Session, c: Campaign, paths: list[str]) -> list[str]:
    files = {row.stored_path: row.id for row in db.query(CampaignFile).filter_by(campaign_id=c.id)}
    jobs = []
    for path in paths:
        file = Path(path)
        job = DeferredUpload(
            owner=c.owner_id,
            relative=file.relative_to(ROOT).as_posix(),
            identity=identity(file),
            source_id=files.get(file.name),
        )
        db.add(job)
        jobs.append(job)
    db.flush()
    return [j.id for j in jobs]


def attempt(db: Session, owner: str, key: str) -> str:
    lock_writes(db)
    job = db.query(DeferredUpload).filter_by(id=key, owner=owner).first()
    if not job:
        return "absent"
    file = ROOT / job.relative
    ids = [cid for (cid,) in db.query(Campaign.id)]
    try:
        if identity(file) != job.identity:
            raise ValueError("changed")
        if any(Path(p).resolve() == file.resolve() for p in campaign_upload_paths(db, ids)):
            raise ValueError("shared")
        store = reserve(db, allow_unused=True)
        from ...module_history import references

        if store is not None and references(store, file.name, job.source_id):
            raise ValueError("shared")
        if job.source_id:
            if (
                foreign_reference(db, job.source_id, ids)
                or db.query(HostOrigin).filter_by(source_id=job.source_id).first()
            ):
                raise ValueError("referenced")
        if identity(file) != job.identity:
            raise ValueError("changed")
        file.unlink()
    except (ValueError, LibraryFSError):
        job.state = "blocked"
    except (OSError, sqlite3.Error):
        job.state = "pending"
    else:
        db.delete(job)
        db.commit()
        return "removed"
    state = job.state
    db.commit()
    return state
