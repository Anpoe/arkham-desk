import copy

import pytest
from fastapi import HTTPException

from backend.routers.characters.core import _coerce_all
from backend.services.characters.adventure_log import ADVENTURE_LOG_KEY, coerce_adventure_log


def journal():
    return {
        "version": 1,
        "loot": "30 GP and a silver key",
        "adventures": [
            {
                "id": "third",
                "number": 3,
                "title": "Lost temple",
                "entries": [
                    {"id": "reward", "title": "Reward", "body": "**Found** a key\n\n- 10 GP"}
                ],
            }
        ],
    }


def test_journal_is_an_explicit_character_value_and_unknown_fields_still_drop():
    result = _coerce_all(
        {"fields": {"hp": {"type": "number"}}},
        {"hp": 12, ADVENTURE_LOG_KEY: journal(), "arbitrary": {"value": 1}},
    )
    assert result == {"hp": 12, ADVENTURE_LOG_KEY: journal()}


@pytest.mark.parametrize(
    "change",
    [
        lambda value: value["adventures"].append(copy.deepcopy(value["adventures"][0])),
        lambda value: value["adventures"][0].update(number=0),
        lambda value: value.update(loot="x" * 100_001),
        lambda value: value.update(unexpected=True),
    ],
)
def test_invalid_journals_are_rejected(change):
    value = journal()
    change(value)
    with pytest.raises(HTTPException) as error:
        coerce_adventure_log(value)
    assert error.value.status_code == 400


def test_journal_persists_with_character_and_other_patches_do_not_erase_it(client, admin_headers):
    schema = {
        "id": "adventure-test",
        "name": "Adventure test",
        "version": "1.0.0",
        "fields": {"hp": {"type": "number"}},
    }
    installed = client.post(
        "/api/characters/schemas", json={"document": schema}, headers=admin_headers
    )
    assert installed.status_code == 200, installed.text
    created = client.post(
        "/api/characters",
        json={"schema_ref": "adventure-test", "name": "Hero", "data": {"hp": 12}},
        headers=admin_headers,
    )
    assert created.status_code == 200, created.text
    character_id = created.json()["id"]
    response = client.put(
        f"/api/characters/{character_id}",
        json={"data": {ADVENTURE_LOG_KEY: journal()}},
        headers=admin_headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"][ADVENTURE_LOG_KEY] == journal()
    response = client.put(
        f"/api/characters/{character_id}", json={"data": {"hp": 8}}, headers=admin_headers
    )
    assert response.status_code == 200
    restored = client.get(f"/api/characters/{character_id}", headers=admin_headers).json()
    assert restored["data"]["hp"] == 8
    assert restored["data"][ADVENTURE_LOG_KEY] == journal()
    exported = client.get(f"/api/characters/{character_id}/export", headers=admin_headers)
    assert exported.status_code == 200, exported.text
    imported = client.post(
        "/api/characters/import", json={"payload": exported.json()}, headers=admin_headers
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["data"][ADVENTURE_LOG_KEY] == journal()
    assert client.put(
        f"/api/characters/{character_id}", json={"data": {ADVENTURE_LOG_KEY: journal()}}
    ).status_code in (401, 403)
