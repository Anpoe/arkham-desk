from io import BytesIO
from pathlib import Path
from uuid import uuid4

from PIL import Image

from backend.config import LIBRARY_PATH
from backend.tests.conftest import make_map


def test_saved_image_and_stale_edits(client, admin_headers, monkeypatch, tmp_path):
    from backend.routers.maps import edit

    monkeypatch.setattr(edit.env, "DATA_PATH", str(tmp_path))
    relative = f"gallery/{uuid4().hex}.png"
    path = Path(LIBRARY_PATH) / relative
    path.parent.mkdir(exist_ok=True)
    image = Image.new("RGBA", (40, 20), "blue")
    image.putpixel((39, 19), (255, 0, 0, 255))
    image.save(path)
    original = path.read_bytes()
    row = make_map(relative_path=relative, filepath=str(path), filename=path.name)
    url = f"/api/maps/{row.id}"
    revision = client.get(url + "/edit", headers=admin_headers).json()
    data = dict(x=0, y=0, width=12, height=30, turns=1, flip=True, **revision)
    invalid = client.post(url + "/edit", headers=admin_headers, json={**data, "width": 21})
    assert invalid.status_code == 422
    assert path.read_bytes() == original
    response = client.post(url + "/edit", headers=admin_headers, json=data)
    assert response.status_code == 200, response.text
    assert response.json()["id"] == row.id
    assert next(tmp_path.glob("image-backups/*/*.png")).read_bytes() == original
    reopened = client.get(url + "/file", headers=admin_headers)
    assert "no-cache" in reopened.headers["cache-control"]
    with Image.open(BytesIO(reopened.content)) as result:
        assert result.size == (12, 30)
        assert result.getpixel((0, 0)) == (255, 0, 0, 255)
    assert client.get(url + "/thumbnail", headers=admin_headers).status_code == 200
    assert client.post(url + "/edit", headers=admin_headers, json=data).status_code == 409


def test_collection_shortcuts_are_local_only(client, admin_headers):
    assert client.post("/api/local/open/maps", headers=admin_headers).status_code == 403
    assert client.post("/api/local/open/other", headers=admin_headers).status_code == 422


def test_sidebar_extension(client, admin_headers):
    old = client.get("/api/settings/ui", headers=admin_headers).json()
    body = {"sidebar_order": ["gallery", "maps", "new_section"], "sidebar_hidden": ["gallery"]}
    response = client.patch("/api/settings", json=body, headers=admin_headers)
    assert response.status_code == 200
    for key, value in body.items():
        assert client.get("/api/settings/ui", headers=admin_headers).json()[key] == value


    client.patch("/api/settings", json={key: old[key] for key in body}, headers=admin_headers)


def test_open_each_collection(monkeypatch, tmp_path):
    import os
    import pytest
    from fastapi import Request
    from backend.routers.maps import edit
    from backend.services.library_fs import paths

    if os.name != "nt":
        pytest.skip("Explorer integration runs on Windows")
    opened = []
    monkeypatch.setattr(paths, "LIBRARY_PATH", str(tmp_path))
    monkeypatch.setattr(os, "startfile", opened.append)
    request = Request({"type": "http", "scheme": "http", "path": "/",
                       "client": ("127.0.0.1", 4567), "headers": [(b"host", b"127.0.0.1")]})
    for section in ("books", "maps", "gallery", "audio", "tokens", "armory", "models"):
        edit.open_collection(section, request)
        assert Path(opened[-1]) == tmp_path / section
        assert Path(opened[-1]).is_dir()


def test_crop_draft_preserves_original(client, admin_headers, tmp_path, monkeypatch):
    import base64
    import hashlib
    from backend.routers.maps import edit

    monkeypatch.setattr(edit.env, "DATA_PATH", str(tmp_path))
    original = BytesIO()
    Image.new("RGB", (40, 30), "red").save(original, "PNG")
    staged = client.post("/api/table/media/art", headers=admin_headers, json={
        "moduleId": "demo", "title": "Demo", "crop": base64.b64encode(original.getvalue()).decode(), "category": "CG", "page": 1,
    })
    assert staged.status_code == 200, staged.text
    identifier = staged.json()["id"]
    endpoint = f"/api/maps/{identifier}/edit"
    revision = client.get(endpoint, headers=admin_headers).json()
    result = client.post(endpoint, headers=admin_headers, json={
        **revision, "x": 3, "y": 4, "width": 12, "height": 14, "turns": 0, "flip": False,
    }).json()
    assert result["id"] != identifier
    base = "/api/table/media/draft/"
    data = client.get(base + result["id"], headers=admin_headers).content
    assert hashlib.sha256(data).hexdigest() == result["digest"]
    assert Image.open(BytesIO(data)).size == (12, 14)
    assert Image.open(BytesIO(client.get(base + identifier, headers=admin_headers).content)).size == (40, 30)


def test_crop_refreshes_linked_banners_only(client, admin_headers, admin_id):
    from backend.tests.conftest import make_audio, make_book, make_game_system, make_campaign
    relative = f"gallery/{uuid4().hex}.png"
    path = Path(LIBRARY_PATH) / relative
    path.parent.mkdir(exist_ok=True)
    Image.new("RGB", (80, 40), "blue").save(path)
    row = make_map(relative_path=relative, filepath=str(path), filename=path.name)
    url = f"/api/maps/{row.id}/edit"
    banners = [f"/api/campaigns/{make_campaign(admin_id).id}/banner" for _ in range(3)]
    for banner in banners:
        assert client.post(banner + "/from-source", headers=admin_headers,
                           json={"source_type": "map", "source_id": row.id}).is_success
    assert client.post(banners[2], headers=admin_headers,
                       files={"file": ("other.png", path.read_bytes(), "image/png")}).is_success
    system = make_game_system()
    targets = [(f"/api/audio/{make_audio().id}", "artwork"),
               (f"/api/systems/{system.id}", "cover"),
               (f"/api/books/{make_book(system.id).id}", "thumbnail")]
    for base, _ in targets:
        assert client.post(base + "/cover/from-source", headers=admin_headers,
                           json={"source_type": "map", "source_id": row.id}).is_success
    for width in (36, 21):
        edit = client.get(url, headers=admin_headers).json()
        result = client.post(url, headers=admin_headers,
                             json=dict(x=0, y=0, width=width, height=20, turns=0, flip=False, **edit))
        assert result.is_success, result.text
        for base, endpoint in targets:
            r = client.get(base + "/" + endpoint, headers=admin_headers)
            assert r.is_success, base
            assert Image.open(BytesIO(r.content)).size == (width, 20), base
        for i, banner in enumerate(banners):
            for size in ["small", "full"]:
                r = client.get(banner, headers=admin_headers, params={"size": size})
                assert Image.open(BytesIO(r.content)).size == ((width, 20) if i < 2 else (80, 40))
