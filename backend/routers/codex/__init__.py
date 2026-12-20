"""Grimoire Codex DB package — registers the Grimoire Codex DB routes on a single router (issue #35)."""
from fastapi import APIRouter, Depends

from ._schemas import (
    CodexCollectionSyncResponse,
    CodexCompareResponse,
    CodexSettingsResponse,
    CodexStatus,
    CodexSubmitResponse,
    CodexTestResponse,
    StatusResponse,
)
from .core import (
    compare_book,
    compare_system,
    get_settings,
    get_status,
    require_enabled,
    submit_book,
    submit_system,
    sync_collection,
    test_connection,
    unlink_book,
    unlink_system,
    update_settings,
)

router = APIRouter(prefix="/codex", tags=["codex"])
# Everything but /status: without GRIMOIRE_CODEX_DB_API_TOKEN these answer 404.
_enabled = [Depends(require_enabled)]

__all__ = ["router"]

router.add_api_route(
    "/status",
    get_status,
    methods=["GET"],
    summary="Codex DB status",
    description=(
        "Whether Codex DB is on for this server (GRIMOIRE_CODEX_DB_API_TOKEN is set), "
        "and its address."
    ),
    response_model=CodexStatus,
)
router.add_api_route(
    "/settings",
    get_settings,
    methods=["GET"],
    summary="Get Codex DB settings",
    description="Admin only. The API token comes from GRIMOIRE_CODEX_DB_API_TOKEN and is never returned.",
    dependencies=_enabled,
    response_model=CodexSettingsResponse,
)
router.add_api_route(
    "/settings",
    update_settings,
    methods=["PUT"],
    summary="Update Codex DB settings",
    description="Admin only. Settings pinned by a GRIMOIRE_CODEX_DB_* environment variable are read-only.",
    dependencies=_enabled,
    response_model=CodexSettingsResponse,
)
router.add_api_route(
    "/test",
    test_connection,
    methods=["POST"],
    summary="Test the Codex DB connection",
    description="Admin only. Reaches Codex DB and reports the account the API token belongs to.",
    dependencies=_enabled,
    response_model=CodexTestResponse,
)
router.add_api_route(
    "/books/{book_id}/compare",
    compare_book,
    methods=["GET"],
    summary="Compare a book with Codex DB",
    description=(
        "Field by field, what sending the book would change in its linked Codex DB record "
        "(every field is new when it is not linked), whether the covers differ, the enabled scrapers "
        "its data can be credited to, and for a new book the Codex DB systems its game "
        "system might be."
    ),
    dependencies=_enabled,
    response_model=CodexCompareResponse,
)
router.add_api_route(
    "/systems/{system_id}/compare",
    compare_system,
    methods=["GET"],
    summary="Compare a game system with Codex DB",
    description="As for books: what sending the system would change in Codex DB.",
    dependencies=_enabled,
    response_model=CodexCompareResponse,
)
router.add_api_route(
    "/books/{book_id}/submit",
    submit_book,
    methods=["POST"],
    summary="Send a book to Codex DB",
    description=(
        "Creates the book in Codex DB, or sends the chosen fields as a correction to the linked "
        "record, optionally with its cover, source links and a credit for scraped fields. A new book "
        "whose game system is not linked names an existing Codex DB system or sends its "
        "system first. Codex DB decides whether it applies at once or waits for review."
    ),
    dependencies=_enabled,
    response_model=CodexSubmitResponse,
)
router.add_api_route(
    "/systems/{system_id}/submit",
    submit_system,
    methods=["POST"],
    summary="Send a game system to Codex DB",
    description="Creates the system in Codex DB, or sends the chosen fields as a correction.",
    dependencies=_enabled,
    response_model=CodexSubmitResponse,
)
router.add_api_route(
    "/books/{book_id}/link",
    unlink_book,
    methods=["DELETE"],
    summary="Unlink a book from Codex DB",
    description="Clears the book's codex_id. Nothing changes in Codex DB.",
    dependencies=_enabled,
    response_model=StatusResponse,
)
router.add_api_route(
    "/systems/{system_id}/link",
    unlink_system,
    methods=["DELETE"],
    summary="Unlink a game system from Codex DB",
    description="Clears the system's codex_id. Nothing changes in Codex DB.",
    dependencies=_enabled,
    response_model=StatusResponse,
)
router.add_api_route(
    "/collection/sync",
    sync_collection,
    methods=["POST"],
    summary="Sync the Codex DB collection",
    description=(
        "Admin only, and only with collection sync on. Replaces every mark ARKHAM made in the "
        "collection of the account that owns the API token with the books and systems linked now "
        "(books whose file is missing are left out). Marks made on the site are untouched."
    ),
    dependencies=_enabled,
    response_model=CodexCollectionSyncResponse,
)
