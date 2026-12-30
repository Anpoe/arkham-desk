"""On-demand scene data for a personal host. Never return the library document."""

import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from ... import api_keys
from ...auth import CurrentUser, get_current_user
from ...config import get_db
from ...models.hosting import HostOrigin, HostSource, HostState
from ...module_history import verified
from ...services.campaigns.module_summary import ModuleSummary, module_summary
from ...services.campaigns.hosting import account, generation, target
from ...services.library_fs.constants import LibraryFSError
from ...services.library_fs.protection import reserve
from ..table_data import revision as library_revision

router = APIRouter()


class StageFields(BaseModel):
    model_config = ConfigDict(strict=True, extra="ignore", allow_inf_nan=False)


class StageLink(StageFields):
    to: str
    label: str = ""


class StageFact(StageFields):
    label: str = ""
    text: str
    page: int | None = None
    related: list[str] | None = None


class StageEntry(StageFields):
    id: str = Field(min_length=1)
    kind: str
    name: str
    text: str = ""
    storyKey: str | None = None
    disclosure: str | None = None
    secret: bool | None = None
    global_event: bool | None = Field(default=None, alias="global")
    order: float | None = None
    links: list[StageLink] | None = None
    branches: list[StageLink] | None = None
    identity: str | None = None
    goal: str | None = None
    appearance: str | None = None
    when: str | None = None
    page: int | None = None
    pages: list[int] | None = None
    facts: list[StageFact] | None = None
    tags: list[str] | None = None
    numbers: str | None = None
    templateOnly: bool | None = None
    templateName: str | None = None
    statSource: str | None = None
    useCard: bool | None = None
    characterId: str | None = None


class StageAsset(StageFields):
    id: str = Field(min_length=1)
    title: str = ""
    kind: str
    page: int | None = None
    entryId: str | None = None
    category: str | None = None
    public: bool | None = None


class StageUnit(StageFields):
    side: str
    entry: str | None = None
    token: str | None = None
    x: float
    y: float
    hidden: bool | None = None


class StagePanel(StageFields):
    kind: str
    mode: str
    text: str
    html: str | None = None
    channels: dict[str, str] | None = None


class StagePlan(StageFields):
    id: str
    name: str
    kind: str
    entries: list[str]
    media: list[str]
    units: list[StageUnit] | None = None
    panel: StagePanel | None = None
    mapVersion: str | None = None


class StageModule(StageFields):
    id: str
    title: str = "未命名模组"
    system: str = ""
    entries: list[StageEntry] = Field(default_factory=list)
    templates: dict[str, str] | None = None
    assets: list[StageAsset] = Field(default_factory=list)
    resources: list[StageAsset] | None = None
    scenePlans: list[StagePlan] | None = None


class StageView(BaseModel):
    actor: str
    campaign_id: str
    generation: str
    revision: int
    modules: list[StageModule]
    unavailable: list[str]


def _read_module(store, owner, mid, pin, revision):
    row = store.execute(
        "SELECT body FROM library WHERE owner=? AND kind='modules' AND id=?", (owner, mid)
    ).fetchone()
    if not row or not verified(store, owner, mid, row[0], pin, revision):
        return None
    module = StageModule.model_validate_json(row[0])
    if module.id != mid or len({e.id for e in module.entries}) != len(module.entries):
        return None
    if module.templates:
        needed = {e.templateName for e in module.entries if e.kind in ("人物", "怪物") and not e.useCard}
        module.templates = {k: v for k, v in module.templates.items() if k in needed} or None
    return module


@router.get(
    "/{campaign_id}/hosting/stage", openapi_extra=api_keys.EXCLUDED, response_model_exclude_none=True
)
def read_stage(
    campaign_id: str,
    response: Response,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StageView:
    response.headers["Cache-Control"] = "private, no-store"
    if (
        db.get_bind().dialect.name == "sqlite"
        and not db.connection().connection.driver_connection.in_transaction
    ):
        db.connection().exec_driver_sql("BEGIN")
    actor = account(db, user)
    if actor.role != "admin" or user.role != "admin":
        raise HTTPException(403, "Personal hosting unavailable")
    if target(db, actor.id, campaign_id).is_gm_campaign:
        raise HTTPException(404, "Unavailable")
    state = db.get(HostState, campaign_id)
    result = StageView(
        actor=actor.id,
        campaign_id=campaign_id,
        generation=generation(db),
        revision=state.revision if state else 0,
        modules=[],
        unavailable=[],
    )
    links = (
        db.query(HostOrigin, HostSource)
        .outerjoin(
            HostSource,
            (HostSource.campaign_id == HostOrigin.campaign_id)
            & (HostSource.module_id == HostOrigin.source_id),
        )
        .filter(HostOrigin.campaign_id == campaign_id, HostOrigin.kind == "module", HostOrigin.active)
        .order_by(HostOrigin.source_id)
        .all()
    )
    if not links:
        return result
    try:
        store = reserve(db) if state else None
    except LibraryFSError:
        store = None
    for origin, link in links:
        mid = origin.source_id
        module = None
        if store and link and origin.digest and link.digest == origin.digest:
            try:
                module = _read_module(store, actor.id, mid, link.digest, link.revision)
            except (sqlite3.Error, ValueError, KeyError, TypeError, AttributeError, RecursionError):
                # A damaged original must not hide other independently verified modules.
                pass
        if module is None:
            result.unavailable.append(mid)
        else:
            result.modules.append(module)
    return result


class ModuleIndex(BaseModel):
    actor: str
    generation: str
    revision: int
    campaign_id: str
    modules: list[ModuleSummary]


@router.get("/{campaign_id}/hosting/module-index", openapi_extra=api_keys.EXCLUDED)
def module_index(
    campaign_id: str,
    response: Response,
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ModuleIndex:
    response.headers["Cache-Control"] = "private, no-store"
    if (
        db.get_bind().dialect.name == "sqlite"
        and not db.connection().connection.driver_connection.in_transaction
    ):
        db.connection().exec_driver_sql("BEGIN")
    owner = account(db, user, writing=True).id
    target(db, owner, campaign_id, writing=True)
    result = ModuleIndex(
        actor=owner, generation=generation(db), revision=0, campaign_id=campaign_id, modules=[]
    )
    try:
        store = reserve(db, allow_unused=True)
        if store is None:  # Confirmed never initialized, not a missing paired file.
            return result
        result.revision = library_revision(store, owner)
        # Stream owner rows; sort only summaries in the library's newest-first order.
        rows = store.execute(
            "SELECT rowid, id, body FROM library WHERE owner=? AND kind='modules'", (owner,)
        )
        items = [(n, module_summary(mid, json.loads(raw))) for n, mid, raw in rows]
        result.modules = [summary for _, summary in sorted(items, reverse=True)]
    except (LibraryFSError, sqlite3.Error, ValueError, TypeError, RecursionError) as exc:
        raise HTTPException(409, "无法确认配套备团库，请核对或成套恢复。") from exc
    return result
