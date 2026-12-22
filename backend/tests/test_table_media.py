import sqlite3
from contextlib import closing
from types import SimpleNamespace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import pymupdf as pdf
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from backend.models import GenericMap
from backend.routers import table_media as media
from backend.services.library_fs import paths
from backend.table_extract import extract


class MediaTests(TestCase):
    def test_artwork(self):
        with TemporaryDirectory() as temp:
            work = Path(temp)
            src = work / "adventure.pdf"
            with pdf.open() as doc:
                page = doc.new_page()
                page.insert_text((50, 45), "Floor Plan")
                page.draw_rect((120, 120, 300, 300))
                for label in ["NPC portrait", "Scene"]:
                    page = doc.new_page()
                    page.insert_text((50, 45), label)
                    image = pdf.Pixmap(pdf.csRGB, (0, 0, 300, 400), False)
                    image.clear_with(20 if label == "Scene" else 60)
                    page.insert_image((50, 60, 350, 460), pixmap=image)
                doc.save(src)
            items = extract(src, work, 1, 3)["items"]
            self.assertEqual([item["category"] for item in items], ["地图", "NPC立绘", "CG"])
            self.assertEqual(len(extract(src, work, 2, 2)["items"]), 1)
            self.assertFalse(extract(src, work, 2, 4)["items"])
            (work / "maps").mkdir()
            db = create_engine("sqlite://")
            GenericMap.__table__.create(db)
            with (
                Session(db) as session,
                closing(sqlite3.connect(":memory:")) as store,
                patch("backend.config.SessionLocal", lambda: Session(db)),
                patch.object(media.env, "DATA_PATH", temp),
                patch.object(paths, "LIBRARY_PATH", temp),
                patch.object(media, "THUMB_DIR", temp),
            ):

                user = SimpleNamespace(id="test-owner")
                store.execute("CREATE TABLE managed_art(id TEXT, owner TEXT, digest TEXT)")

                def publish():
                    result = media._archive(user, session, src, work, "module", "../test", 1, None)
                    assets = result["resources"]
                    self.assertTrue(all(a["id"].startswith("draft-") for a in assets))
                    assets[1]["entryId"] = "npc"
                    document = dict(id="module", title="../test", assets=assets)
                    media.commit_art(store, user.id, document)
                    self.assertEqual(document["assets"][1]["entryId"], "npc")
                    self.assertFalse(any(a["id"].startswith("draft-") for a in assets))
                    return result

                self.assertEqual(media._folder("../test", "module"), "备团/test")
                original = publish()
                self.assertEqual({r.relative_path for r in session.query(GenericMap)}, {
                    "maps/备团/test/test - 地图 - 第001页.png",
                    "gallery/备团/test/人物立绘/test - 人物立绘 - 第002页.png",
                    "gallery/备团/test/场景插图/test - 场景插图 - 第003页.png",
                })
                self.assertEqual(len(original["resources"]), 3, original)
                self.assertEqual(publish(), original)
                self.assertEqual(session.query(GenericMap).count(), 3)
                self.assertTrue(all(x.has_thumbnail for x in session.query(GenericMap)))
