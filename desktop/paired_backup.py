"""Stopped desktop only. No application imports, automatic activation or in-place writes."""

import argparse
import base64
from contextlib import ExitStack, closing, contextmanager
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import runpy
import shutil
import sqlite3
import stat
import tempfile
from uuid import UUID, uuid4

VERSION = (Path(__file__).resolve().parents[1] / "VERSION").read_text().strip()
HEAD = "42ddf9abde07"
PAIRED = ([[HEAD]], [["42ddf9abde06"]], [["42ddf9abde05"]])
DATABASES = ("ARKHAM.db", "grimoire.db")
TABLE = "table.sqlite3"
MANIFEST = "paired.json"
FILES = (
    "campaign_uploads",
    "character_portraits",
    "character_images",
    "system_covers",
    "audio_covers",
    "book_covers",
    "branding",
    "army_rosters",
    "table-drafts",
    "table-recycle",
)
MODELS = tuple(f".table-{scope}.enc" for scope in ("global", "prep", "play", "character", "vision"))


class Refused(ValueError):
    """Quarantine the set. Never start an application to try to repair a missing DB."""


def require(test, reason):
    if not test:
        raise Refused(reason)


def regular(path):
    mode = path.lstat()
    require(
        not path.is_symlink()
        and not getattr(mode, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
        "Link or mounted path",
    )
    require(
        stat.S_ISDIR(mode.st_mode) or (stat.S_ISREG(mode.st_mode) and mode.st_nlink == 1),
        "Unexpected file type",
    )


def digest(path):
    regular(path)
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def walk(root, path):
    regular(path)
    if path.is_dir():
        for child in sorted(path.iterdir()):
            yield from walk(root, child)
    else:
        yield path.relative_to(root).as_posix(), [path.stat().st_size, digest(path)]


def assets(root):
    regular(root / "data")
    require((root / "library").is_dir(), "Need the external library, even when empty")
    inventory = dict(walk(root, root / "library"))
    for name in FILES + MODELS:
        path = root / "data" / name
        if os.path.lexists(path):
            inventory.update(walk(root, path))
    require(
        not {p.name for p in (root / "data").glob(".table-*.enc")} - set(MODELS), "Unknown settings"
    )
    return inventory


def main_name(root):
    regular(root)
    regular(root / "data")
    found = [n for n in DATABASES if os.path.lexists(root / "data" / n)]
    require(len(found) == 1, "Missing or ambiguous desktop database")
    regular(root / "data" / found[0])
    return found[0]


@contextmanager
def staging(destination, *inputs):
    parent = destination.parent.resolve(strict=True)
    require(not os.path.lexists(destination), "Destination must be new")
    require(all(not parent.is_relative_to(r.resolve()) for r in inputs), "Overlapping roots")
    with tempfile.TemporaryDirectory(prefix=".paired-", dir=parent) as work:
        result = Path(work) / "set"
        (result / "data").mkdir(parents=True)
        (result / "library").mkdir()
        yield result
        require(not os.path.lexists(destination), "Destination changed")
        result.rename(destination)


def copy_files(names, source, out):
    for name in names:
        file = source / name
        regular(file)
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with file.open("rb") as reader, target.open("xb") as writer:
            shutil.copyfileobj(reader, writer)


def check_database(db):
    require(db.execute("pragma integrity_check").fetchall() == [("ok",)], "SQLite integrity")
    require(db.execute("pragma foreign_key_check").fetchone() is None, "Foreign key violation")


def reading(path):
    regular(path)
    return closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True))


def rows(db, sql):
    return [list(r) for r in db.execute(sql)]


def describe(root, main, table):
    # Only called on newly compacted snapshots with no journal sidecars.
    with reading(root / "data" / main) as db:
        check_database(db)
        schema = rows(db, "select version_num from alembic_version")
        require(
            schema in (*PAIRED, [["42ddf9abde04"]], [["42ddf9abde03"]]),
            "Unsupported migration",
        )
        pair = None
        if schema in PAIRED:
            pair = db.execute("select token,used from host_pair where id=1").fetchone()
            require(pair and pair[1] == int(table), "Missing or unverified library binding")
        if schema != [["42ddf9abde03"]]:
            for rel, expected in db.execute("""select b.relative_path,o.digest from host_origins o
                left join books b on b.id=o.source_id where o.active=1 and o.kind='book'"""):
                require(
                    rel and expected and not Path(rel).anchor and ".." not in Path(rel).parts,
                    "Missing book",
                )
                source = root / "library" / rel
                require(source.is_file() and digest(source) == expected, "Book changed")
        instance = str(
            UUID(db.execute("select generation from host_generation where id=1").fetchone()[0])
        )
        owners = dict(db.execute("select id,owner_id from campaigns"))
        users = {r[0] for r in db.execute("select id from users")}
        objects = {
            (c, i): (k, p)
            for c, i, k, p in db.execute("select campaign_id,id,kind,parent from host_objects")
        }
        for (cid, _), (kind, parent) in objects.items():
            if kind == "scene":
                require(objects.get((cid, parent)) == ("place", None), "Scene without place")
        states = rows(
            db, "select campaign_id,owner,revision,place,focus from host_state order by campaign_id"
        )
        for cid, owner, _, place, focus in states:
            require(owner in users and owners[cid] == owner, "Campaign owner mismatch")
            require(
                place is None or objects.get((cid, place)) == ("place", None), "Unknown location"
            )
            require(
                focus is None or objects.get((cid, focus), ("",))[0] in ("place", "scene"),
                "Unknown focus",
            )
        details = []
        if schema in ([[HEAD]], [["42ddf9abde06"]]):
            for cid, key in db.execute("select campaign_id,target from host_preparation_notes"):
                require(
                    not key or objects.get((cid, key), ("",))[0] in ("place", "scene"),
                    "Unknown note target",
                )
            for cid, person, place, owner in db.execute(
                "select m.campaign_id,m.person,m.place,s.campaign_id from host_meetings m join host_sessions s on s.id=m.session_id"
            ):
                require(
                    cid == owner
                    and objects[cid, person][0] == "person"
                    and objects[cid, place][0] == "place",
                    "Meeting mismatch",
                )
            details = rows(
                db,
                "select campaign_id,id,module_id,entry_id,digest from host_details where module_id is not null",
            )
        links = rows(
            db, "select campaign_id,scene,person,revision from host_appearances order by 1,2,3"
        )
        for cid, scene, person, _ in links:
            require(
                objects[cid, scene][0] == "scene" and objects[cid, person][0] == "person",
                "Appearance mismatch",
            )
        sources = rows(
            db, "select campaign_id,module_id,revision,digest from host_sources order by 1,2"
        )
        module_origins = (
            []
            if schema == [["42ddf9abde03"]]
            else rows(
                db,
                "select campaign_id,source_id,digest,active from host_origins where kind='module'",
            )
        )
        pins = {(cid, mid): pin for cid, mid, _, pin in sources}
        for cid, mid, pin, active in module_origins:
            require(
                pins.get((cid, mid)) == (pin if active else None), "Conflicting campaign reference"
            )
        uploads = rows(
            db, "select id,campaign_id,stored_path,size_bytes from campaign_files order by 1"
        )
        for _, _, name, size in uploads:
            require(name and Path(name).name == name, "Invalid upload name")
            path = root / "data" / "campaign_uploads" / "files" / name
            require(path.is_file() and path.stat().st_size == size, "Missing upload")
        require(
            not rows(
                db,
                "select r.id from host_records r join host_sessions a on a.id=r.session_id "
                "join host_sessions b on b.id=r.completed_in where a.campaign_id!=b.campaign_id",
            ),
            "Task owner",
        )
    revisions = {}
    branches = []
    if table:
        with reading(root / "data" / TABLE) as db:
            check_database(db)
            if pair:
                require(
                    db.execute("select token from pair_identity").fetchall() == [(pair[0],)],
                    "Different library",
                )
            revisions = dict(db.execute("select owner,rev from revisions"))
            require(set(revisions) <= users, "Library owner")
            library = {
                (o, k, i): b for o, k, i, b in db.execute("select owner,kind,id,body from library")
            }
            for (o, k, i), body in library.items():
                require(o in revisions, "Missing library revision")
                item = json.loads(body)
                if k in ("modules", "sessions"):
                    require(i == item["id"], "Different document ID")
                if k == "sessions":
                    module = item["moduleId"]
                    parent = item.get("parentId")
                    require((o, "modules", module) in library, "Missing module")
                    if parent:
                        require(
                            json.loads(library.get((o, k, parent), "{}")).get("moduleId") == module,
                            "Orphan branch",
                        )
                    branches.append([o, i, module, parent])
            verified = runpy.run_path(
                str(Path(__file__).resolve().parents[1] / "backend/module_history.py")
            )["verified"]
            if db.execute(
                "select 1 from sqlite_master where type='table' and name='module_history'"
            ).fetchone():
                for o, mid, rev, old in db.execute("select owner,id,rev,body from module_history"):
                    current = library.get((o, "modules", mid))
                    require(
                        current
                        and verified(
                            db, o, mid, current, hashlib.sha256(old.encode()).hexdigest(), rev - 1
                        ),
                        "Broken original history",
                    )
            for cid, key, mid, entry, pin in details:
                owner = owners[cid]
                raw = library.get((owner, "modules", mid))
                require(raw and verified(db, owner, mid, raw, pin), "Broken preparation source")
                kinds = {"地点": "place", "人物": "person", "场景": "scene"}
                matches = [e for e in json.loads(raw).get("entries", []) if e.get("id") == entry]
                require(
                    len(matches) == 1 and kinds.get(matches[0].get("kind")) == objects[cid, key][0],
                    "Entry mismatch",
                )
            for cid, mid, revision, checksum in sources:
                owner = owners[cid]
                body = library.get((owner, "modules", mid))
                require(
                    body
                    and revisions[owner] >= revision
                    and verified(db, owner, mid, body, checksum, revision),
                    "Recheck linked original and revision",
                )
    else:
        require(not details and not sources and not module_origins, "Paired library required")
    return dict(
        source=instance,
        version=VERSION,
        schema=schema[0][0],
        main=main,
        table=table,
        revisions=revisions,
        branches=sorted(branches),
        states=states,
        sources=sources,
        appearances=links,
        uploads=uploads,
    )


def verify(root, pin):
    main = main_name(root)
    manifest = root / MANIFEST
    require(pin == digest(manifest), "Untrusted manifest")
    saved = json.loads(manifest.read_bytes())
    require(saved["format"] == 1 and UUID(saved["batch"]), "Unsupported backup")
    actual = dict(walk(root, root))
    actual.pop(MANIFEST)
    require(actual == saved["files"], "Missing, extra, or changed files")
    table = (root / "data" / TABLE).is_file()
    expected = set(assets(root)) | {"data/" + main}
    if table:
        expected.add("data/" + TABLE)
    require(set(actual) == expected, "Not a sealed set")
    require(describe(root, main, table) == saved["identity"], "References or versions changed")
    return saved


def pack(source, out, *, stopped, table):
    require(stopped and table in ("present", "never"), "Confirm shutdown and previous table usage")
    main = main_name(source)
    folder = source / "data"
    expected = table == "present"
    require(os.path.lexists(folder / TABLE) == expected, "Library presence conflicts with history")
    names = [main] + ([TABLE] if expected else [])
    for name in DATABASES + (TABLE,):
        for suffix in ("-wal", "-shm", "-journal"):
            if os.path.lexists(folder / (name + suffix)):
                require(name in names, "Orphan database sidecar")
                regular(folder / (name + suffix))
    with staging(out, source) as temp, ExitStack() as locks:
        for name in names:
            regular(folder / name)
            uri = (folder / name).resolve().as_uri()
            db = locks.enter_context(
                closing(sqlite3.connect(uri + "?mode=rw", uri=True, timeout=0))
            )
            db.execute("begin immediate")
        inventory = assets(source)
        for name in names:
            uri = (folder / name).resolve().as_uri()
            # Same WAL-aware primitive as services.backup._archive. Importing
            # that module here would load the live application's configuration.
            with closing(sqlite3.connect(uri + "?mode=ro", uri=True)) as reader:
                reader.execute("vacuum into ?", (str(temp / "data" / name),))
        copy_files(inventory, source, temp)
        require(inventory == assets(source) == assets(temp), "Asset changed during capture")
        require(
            main_name(source) == main and (folder / TABLE).is_file() == expected,
            "Database set changed",
        )
        info = describe(temp, main, expected)
        content = dict(
            format=1,
            batch=str(uuid4()),
            created=datetime.now(timezone.utc).isoformat(),
            identity=info,
            files=dict(walk(temp, temp)),
        )
        manifest = temp / MANIFEST
        manifest.write_text(
            json.dumps(content, ensure_ascii=False, sort_keys=True, indent=2), encoding="utf8"
        )
        pin = digest(manifest)
        verify(temp, pin)
    return pin


def cipher(secret):
    from cryptography.fernet import Fernet

    return Fernet(base64.urlsafe_b64encode(hmac.digest(secret, b"table-model-v1", "sha256")))


def reissue(root, main, current, approved, old_key):
    # The pre-operation authority is an independent snapshot, reviewed after
    # revocation. Restore no grants or external identities from either copy.
    require(approved, "An explicitly reviewed account is required")
    epoch = str(uuid4())
    folder = root / "data"
    with reading(current) as live, closing(sqlite3.connect(folder / main)) as db:
        db.execute("pragma foreign_keys=on")
        db.execute("begin immediate")
        for sql in (
            "select id,owner_id,is_gm_campaign from campaigns order by id",
            "select campaign_id,user_id,status from campaign_members order by 1,2,3",
        ):
            require(rows(db, sql) == rows(live, sql), "Campaign access changed; review offline")
        for table in ("oauth_codes", "api_keys", "oauth_clients", "auth_sessions", "share_links"):
            db.execute("delete from " + table)
        db.execute("update campaign_members set guest_code_hash=null,guest_code_sealed=null")
        db.execute("""update users set hashed_password=null,role='player',oidc_subject=null,
            guest_code_hash=null,guest_code_sealed=null,api_keys_enabled=0,campaign_access=0,
            share_links_enabled=0,opds_token_hash=null,opds_token_sealed=null,
            calendar_token_hash=null,calendar_token_sealed=null""")
        for user in set(approved):
            entry = live.execute(
                """select username,hashed_password,role,campaign_access,allow_explicit,
                                explicit_locked from users where id=? and not is_guest""",
                (user,),
            ).fetchone()
            require(
                entry and entry[1] and entry[2] in ("admin", "gm", "player"), "Unconfirmed account"
            )
            updated = db.execute(
                """update users set hashed_password=?,role=?,campaign_access=?,
                allow_explicit=?,explicit_locked=? where id=? and username=? and not is_guest""",
                (*entry[1:], user, entry[0]),
            )
            require(updated.rowcount == 1, "Account mismatch")
        require(
            db.execute("select 1 from users where role='admin'").fetchone(),
            "Missing reviewed admin",
        )
        db.execute("update host_generation set generation=? where id=1", (epoch,))
        check_database(db)
        db.commit()
    # JWT signatures change; take the old secret from separate custody for the
    # sole purpose of decrypting and re-sealing the restored local model files.
    new = secrets.token_hex(32).encode()
    for name in MODELS:
        file = folder / name
        if file.exists():
            require(old_key and old_key.is_file(), "Original settings key required")
            regular(old_key)
            decoded = cipher(old_key.read_bytes().strip()).decrypt(file.read_bytes())
            require(isinstance(json.loads(decoded), dict), "Unreadable model settings")
            file.write_bytes(cipher(new).encrypt(decoded))
            require(cipher(new).decrypt(file.read_bytes()) == decoded, "Model verification")
    with (folder / "secret_key").open("xb") as f:
        f.write(new)
    return epoch


def relink_upload(root, main, original, file_id, candidate):
    """Explicitly re-associate a restored upload without changing resource IDs."""
    regular(candidate)
    directory = root / "data" / "campaign_uploads" / "files"
    with closing(sqlite3.connect(root / "data" / main)) as db, db:
        match = db.execute(
            "select stored_path from campaign_files where id=?", (file_id,)
        ).fetchone()
        require(match, "No such upload")
        previous = match[0]
        require(
            db.execute(
                "select count(*) from campaign_files where stored_path=?", (previous,)
            ).fetchone()
            == (1,),
            "Shared file requires manual review",
        )
        item = "data/campaign_uploads/files/" + previous
        expected = original["files"][item][1]
        require(expected == digest(candidate), "Replacement does not match the original")
        replacement = uuid4().hex + Path(previous).suffix
        with candidate.open("rb") as reader, (directory / replacement).open("xb") as writer:
            shutil.copyfileobj(reader, writer)
        require(digest(directory / replacement) == expected, "Replacement changed during copy")
        updated = db.execute(
            "update campaign_files set stored_path=? where id=? and stored_path=?",
            (replacement, file_id, previous),
        )
        require(updated.rowcount == 1, "Upload changed")
        for row in original["identity"]["uploads"]:
            if row[0] == file_id:
                row[2] = replacement
        # Keep the previous file in this isolated copy until all other uses
        # (including embedded references) have been reviewed.


def restore(
    backup,
    pin,
    out,
    *,
    authority,
    authority_pin,
    approved,
    old_key=None,
    file_id=None,
    candidate=None,
):
    original = verify(backup, pin)
    known = verify(authority, authority_pin)
    require(
        known["batch"] != original["batch"] and known["created"] > original["created"],
        "Use a newer, independently verified pre-operation snapshot",
    )
    require(
        bool(file_id) == bool(candidate), "Select the upload and its verified replacement together"
    )
    require(
        original["identity"]["source"] == known["identity"]["source"], "Different source generation"
    )
    main = original["identity"]["main"]
    with staging(out, backup, authority) as result:
        copy_files(original["files"], backup, result)
        copy_files([MANIFEST], backup, result)
        verify(result, pin)
        (result / MANIFEST).unlink()
        epoch = reissue(
            result, main, authority / "data" / known["identity"]["main"], approved, old_key
        )
        # The restored instance deliberately has a new key, logins and generation.
        if file_id:
            relink_upload(result, main, original, file_id, candidate)
        # Never follow the old absolute paths when booting a restored instance.
        with closing(sqlite3.connect(result / "data" / main)) as db, db:
            for table in ("books", "generic_maps", "tokens", "audio", "models_3d"):
                for key, rel in db.execute(f"select id,relative_path from {table}").fetchall():
                    require(
                        rel
                        and not Path(rel).anchor
                        and ".." not in Path(rel).parts
                        and ":" not in rel,
                        "Unverified library path",
                    )
                    new = out.resolve() / "library" / rel
                    require((result / "library" / rel).is_file(), "Missing indexed asset")
                    db.execute(f"update {table} set filepath=? where id=?", (str(new), key))
        current = describe(result, main, original["identity"]["table"])
        require(current == {**original["identity"], "source": epoch}, "Restored references changed")
        require(verify(authority, authority_pin) == known, "Authority changed")
        # Only the verified, staged set is allowed to adopt an older pair.
        token = str(uuid4())
        if original["identity"]["table"]:
            with closing(sqlite3.connect(result / "data" / TABLE)) as other, other:
                other.execute("create table if not exists pair_identity(token TEXT PRIMARY KEY)")
                other.execute("delete from pair_identity")
                other.execute("insert into pair_identity values(?)", (token,))
        with closing(sqlite3.connect(result / "data" / main)) as db, db:
            db.execute(
                "create table if not exists host_pair(id INTEGER NOT NULL PRIMARY KEY,token VARCHAR(36) NOT NULL,used INTEGER NOT NULL)"
            )
            db.execute(
                "insert or replace into host_pair values(1,?,?)",
                (token, int(original["identity"]["table"])),
            )
    return epoch


def cli():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    create = commands.add_parser("pack")
    create.add_argument("source", type=Path)
    create.add_argument("destination", type=Path)
    create.add_argument("--stopped", action="store_true", required=True)
    create.add_argument("--table", choices=("present", "never"), required=True)
    for command in ("verify", "restore"):
        check = commands.add_parser(command)
        check.add_argument("backup", type=Path)
        check.add_argument("--pin", required=True)
    check.add_argument("destination", type=Path)
    check.add_argument("--authority", type=Path, required=True)
    check.add_argument("--authority-pin", required=True)
    check.add_argument("--approved", action="append", required=True)
    check.add_argument("--old-key", type=Path)
    check.add_argument("--file-id")
    check.add_argument("--candidate", type=Path)
    args = parser.parse_args()
    if args.mode == "pack":
        print(pack(args.source, args.destination, stopped=args.stopped, table=args.table))
    elif args.mode == "verify":
        print(verify(args.backup, args.pin)["batch"])
    else:
        print(
            restore(
                args.backup,
                args.pin,
                args.destination,
                authority=args.authority,
                authority_pin=args.authority_pin,
                approved=args.approved,
                old_key=args.old_key,
                file_id=args.file_id,
                candidate=args.candidate,
            )
        )


if __name__ == "__main__":
    cli()
