"""Read only opted-in, linked, indexed editions. No paths or arbitrary SQL from the narrator."""
from fastapi import HTTPException
from sqlalchemy import text

from ..models import Book
from ..routers.campaigns.origins import resolve
from .keeper import integer, label


def authorize(module, requested):
    books = {}
    for key in requested:
        matches = [item for item in module.get("resources") or [] if isinstance(item, dict)
                   and item.get("kind") == "book" and item.get("id") == key]
        if len(matches) != 1 or not label(key, 128):
            raise HTTPException(409, "请重新核对模组关联的规则书。")
        item = matches[0]
        first, last = item.get("first", 1), item.get("last", 1000000)
        if (not integer(first, 1, 1000000) or not integer(last, first, 1000000)
                or not label(item.get("title"), 300)):
            raise HTTPException(409, "请核对书名与授权页段。")
        books[f"book{len(books)+1}"] = dict(id=key, first=first, last=last, title=item["title"],
                                            digest=item.get("digest"))
    return books


def lookup(user, book, keyword, page):
    from ..config import SessionLocal

    if not book or not label(keyword, 64) or not integer(page, 0, 1000000):
        return {"error": "请核对授权书目、关键词和页码。"}
    first, last = book["first"], book["last"]
    if page and not first <= page <= last:
        return {"error": "超出本次授权页段。"}
    with SessionLocal() as db:
        try:
            src = resolve(db, user, "book", book["id"], page or first)
        except HTTPException:
            return {"error": "书籍不可用，请核对版本或访问权限。"}
        row = db.get(Book, book["id"])
        if (not row.indexed or row.index_failed or src.title != book["title"]
                or row.content_hash != src.digest or book["digest"] and src.digest != book["digest"]):
            return {"error": "版本或索引无法核实，请重新扫描并核对模组关联。"}
        book["digest"] = src.digest
        rows = db.execute(text("SELECT page_number,content FROM book_pages WHERE book_id=:id "
                               "AND page_number BETWEEN :first AND :last ORDER BY page_number"),
                          dict(id=book["id"], first=page or first, last=page or last))
        return excerpts(rows, keyword)


def excerpts(rows, keyword):
    import re
    hits = []
    pattern = re.compile(re.escape(keyword), re.IGNORECASE)
    for number, body in rows:
        match = pattern.search(body or "")
        if match:
            start = max(0, match.start() - 100)
            hits.append(dict(page=number, excerpt=body[start:start+320]))
            if len(hits) == 3:
                break
    return {"hits": hits} if hits else {"error": "授权页段内未查到原文，请换关键词或核对文字索引。"}


class Reader:
    def __init__(self, user, books):
        self.user = user
        self.books = books
        self.seen = set()
        self.remaining = 6

    def search(self, ref, keyword, page):
        if self.remaining <= 0 or not isinstance(ref, str) or ref not in self.books:
            return {"error": "请核对书目或本轮查询次数。"}
        self.remaining -= 1
        result = lookup(self.user, self.books[ref], keyword, page)
        for hit in result.get("hits", []):
            self.seen.add((ref, hit["page"]))
        return result

    def cite(self, reply, ref, page):
        if not isinstance(ref, str) or type(page) is not int or (ref, page) not in self.seen:
            return {"error": "只能引用本轮实际查到的页面。"}
        source = dict(title=self.books[ref]["title"], page=page)
        saved = reply.setdefault("sources", [])
        if source not in saved:
            saved.append(source)
        return {"cited": True}
