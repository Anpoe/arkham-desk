import hashlib
from pathlib import Path

import pytest
from sqlalchemy import text

from backend.auth import CurrentUser
from backend.config import SessionLocal
from backend.services.host_books import lookup
from backend.tests.conftest import make_book, make_game_system
from backend.tests.test_campaign_sources import original
from backend.tests.test_preparation import prep as prep


@pytest.mark.sqlite_only
def test_linked_index_and_changed_edition(prep):
    user = CurrentUser(prep.actor["actor"], "host", "admin")
    source = original("books", "rules.pdf")
    digest = hashlib.sha256(b"synthetic").hexdigest()
    book = make_book(make_game_system().id, **source, page_count=3, indexed=True, content_hash=digest)
    with SessionLocal() as db:
        for n, body in enumerate(["格斗，未授权页", "格斗，反击", "尾页"], 1):
            db.execute(text("INSERT INTO book_pages(book_id,page_number,content) VALUES (:id,:n,:body)"),
                       dict(id=book.id, n=n, body=body))
        db.commit()
    pin = dict(first=2, last=3, id=book.id, title=book.title, digest=None)
    assert lookup(user, pin, "格斗", 0) == {"hits": [dict(page=2, excerpt="格斗，反击")]}
    assert "error" in lookup(user, pin, "反击", 1)
    assert "error" in lookup(user, pin, "%", 0)
    Path(source["filepath"]).write_bytes(b"new edition")
    assert "error" in lookup(user, pin, "反击", 2)
