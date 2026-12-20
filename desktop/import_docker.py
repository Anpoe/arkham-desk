"""One-time local import from the running compose service. Never overwrite a profile."""
from contextlib import closing
from pathlib import Path, PurePosixPath
import os
import shutil
import sqlite3
import hashlib
import subprocess
import sys
import tarfile
import tempfile

# Stream snapshots directly to the new private profile. Do not export keys
# or live databases into the project, the build directory or a shared zip.
EXPORT = """
from contextlib import closing
from pathlib import Path
import os, sqlite3, sys, tarfile, tempfile
root = Path("/data")
if os.environ.get("SECRET_KEY") or os.environ.get("DATABASE_URL"):
    raise SystemExit("This importer requires local SQLite and a file-backed secret.")
with tempfile.TemporaryDirectory() as tmp, tarfile.open(mode="w|", fileobj=sys.stdout.buffer) as tar:
    for db in ["grimoire.db", "table.sqlite3"]:
        if db == "table.sqlite3" and not (root / db).exists():
            continue
        target = Path(tmp) / db
        with closing(sqlite3.connect((root / db).as_uri()+"?mode=ro", uri=True)) as src:
            with closing(sqlite3.connect(target)) as dest:
                src.backup(dest)
        tar.add(target, arcname="ARKHAM.db" if db == "grimoire.db" else db)
    for name in ["secret_key", "character-content", "add-ons", "themes", "campaign_uploads",
                 "character_portraits", "character_images", "system_covers", "book_covers",
                 "audio_covers", "branding", "army_rosters", "table-drafts", "table-recycle",
                 ".prep-replies", "thumbnails", "uploads"]:
        if (root / name).exists():
            tar.add(root / name, arcname=name)
    for config in root.glob(".table-*.enc"):
        tar.add(config, arcname=config.name)
"""


def import_service(compose: Path, target: Path):
    target.mkdir()
    command = ["docker", "compose", "-f", compose, "exec", "-T", "grimoire", "python", "-c", EXPORT]
    with subprocess.Popen(command, stdout=subprocess.PIPE,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
        with tarfile.open(mode="r|", fileobj=proc.stdout) as archive:
            for member in archive:
                if not (member.isfile() or member.isdir()):
                    raise ValueError("Refusing to import a link or device from the data volume")
                archive.extract(member, target, filter="data")
        if proc.wait() != 0:
            raise RuntimeError("Could not read Docker snapshots")
    if not (target / "secret_key").is_file():
        raise RuntimeError("Missing file-backed secret. The encrypted settings cannot be moved.")


def copy_thumbnails(data, paths):
    """Keep imported cache entries and add the names used by the local scanner."""
    mapping = {}
    for old, new in paths:
        key = hashlib.md5(old.encode()).hexdigest()[:8]
        mapping[key] = hashlib.md5(new.encode()).hexdigest()[:8]
    for src in list((data / "thumbnails").rglob("*.webp")):
        base, sep, key = src.stem.rpartition("_")
        if sep and key in mapping:
            dst = src.with_name(f"{base}_{mapping[key]}.webp")
            if not dst.exists():
                shutil.copy2(src, dst)


def rebase(profile: Path, final: Path):
    data = profile / "data"
    for path in [data / "ARKHAM.db", data / "table.sqlite3"]:
        if path.name == "table.sqlite3" and not path.is_file():
            continue
        with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)) as db:
            if path.name == "ARKHAM.db":
                paths = []
                count = 0
                with db:
                    for table in ("books", "generic_maps", "tokens", "audio", "models_3d"):
                        for row, old, missing in db.execute(f"SELECT id, filepath, is_missing FROM {table}").fetchall():
                            rel = PurePosixPath(old).relative_to("/library")
                            dest = (final / "library" / rel).resolve()
                            if not dest.is_relative_to(final / "library"):
                                raise ValueError("A library path points outside the profile")
                            if not missing and not (profile / "library" / rel).is_file():
                                raise ValueError(f"Missing source file in {table} for row {row}")
                            db.execute(f"UPDATE {table} SET filepath=? WHERE id=?", (str(dest), row))
                            paths.append((old, str(dest)))
                            count += 1
                copy_thumbnails(data, paths)
                print("Rebased library records:", count)
                print("Characters:", db.execute("SELECT count(*) FROM characters").fetchone()[0])
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError(f"Database check failed for {path.name}")
            print(path.name, "OK")


def main():
    if sys.platform == "win32":
        base = Path(os.environ["LOCALAPPDATA"])
    elif sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    else:
        raise SystemExit("Use the target Windows or Mac computer.")
    final = base.resolve() / "com.anpoe.arkham"
    if final.exists():
        raise SystemExit(f"An ARKHAM profile already exists at {final}. No files changed.")
    project = Path(sys.argv[1]).resolve()
    source = project / "library"
    if not (project / "compose.yaml").is_file() or not source.is_dir():
        raise SystemExit("Provide the directory containing compose.yaml and library.")
    if any(p.is_symlink() or (hasattr(p, "is_junction") and p.is_junction()) for p in source.rglob("*")):
        raise SystemExit("Check links in the library before moving it to another computer.")
    with tempfile.TemporaryDirectory(dir=base, prefix="ARKHAM-import-") as temp:
        profile = Path(temp) / "profile"
        profile.mkdir(mode=0o700)
        shutil.copytree(source, profile / "library")
        import_service(project / "compose.yaml", profile / "data")
        rebase(profile, final)
        if final.exists():
            raise FileExistsError(final)
        profile.rename(final)
    print("Imported to", final)


if __name__ == "__main__":
    main()
