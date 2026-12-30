"""Private play records. These have no relationship to scheduled note pages."""

from datetime import datetime
from typing import Any

from sqlalchemy import (
    ForeignKey,
    ForeignKeyConstraint,
    String,
    JSON,
    UniqueConstraint,
    CheckConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, _utcnow, _uuid


class HostPair(Base):
    __tablename__ = "host_pair"
    id: Mapped[int] = mapped_column(primary_key=True)
    token: Mapped[str] = mapped_column(String(36))
    used: Mapped[int]


class HostGeneration(Base):
    __tablename__ = "host_generation"
    id: Mapped[int] = mapped_column(primary_key=True)
    generation: Mapped[str] = mapped_column(String(36))


class HostState(Base):
    __tablename__ = "host_state"
    # Restrict destructive legacy paths even if a caller misses the service guard.
    campaign_id: Mapped[str] = mapped_column(ForeignKey("campaigns.id"), primary_key=True)
    owner: Mapped[str] = mapped_column(String(36), index=True)
    revision: Mapped[int] = mapped_column(default=0)
    place: Mapped[str | None] = mapped_column(String(36))
    focus: Mapped[str | None] = mapped_column(String(36))


class HostReceipt(Base):
    __tablename__ = "host_receipts"
    actor: Mapped[str] = mapped_column(String(36), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    campaign_id: Mapped[str | None] = mapped_column(
        ForeignKey("host_state.campaign_id"), index=True
    )
    action: Mapped[str] = mapped_column(String(24))
    fingerprint: Mapped[str | None] = mapped_column(String(64))
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON(none_as_null=True))
    created: Mapped[datetime | None] = mapped_column(default=_utcnow)


class HostSession(Base):
    __tablename__ = "host_sessions"
    __table_args__ = (
        UniqueConstraint("campaign_id", "number"),
        UniqueConstraint("campaign_id", "open_slot"),
        CheckConstraint(
            "(ended IS NULL AND open_slot IS NOT NULL AND open_slot = 1) OR "
            "(ended IS NOT NULL AND open_slot IS NULL)"
        ),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    campaign_id: Mapped[str] = mapped_column(ForeignKey("host_state.campaign_id"))
    number: Mapped[int]
    opened_revision: Mapped[int]
    open_slot: Mapped[int | None] = mapped_column(default=1)
    started: Mapped[datetime] = mapped_column(default=_utcnow)
    ended: Mapped[datetime | None]
    place: Mapped[str | None] = mapped_column(String(36))
    summary: Mapped[str] = mapped_column(default="")
    plan: Mapped[str] = mapped_column(default="")


class HostRecord(Base):
    __tablename__ = "host_records"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("host_sessions.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    body: Mapped[str]
    occurred: Mapped[datetime]
    recorded: Mapped[datetime] = mapped_column(default=_utcnow)
    completed_in: Mapped[str | None] = mapped_column(ForeignKey("host_sessions.id"))
    completed: Mapped[datetime | None]


class HostSource(Base):
    """Stable reference into one owner's preparation library. No copied document."""

    __tablename__ = "host_sources"
    campaign_id: Mapped[str] = mapped_column(ForeignKey("host_state.campaign_id"), primary_key=True)
    module_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    revision: Mapped[int]
    digest: Mapped[str] = mapped_column(String(64))


class HostObject(Base):
    __tablename__ = "host_objects"
    __table_args__ = (
        ForeignKeyConstraint(
            ["campaign_id", "parent"], ["host_objects.campaign_id", "host_objects.id"]
        ),
        CheckConstraint("kind in ('place','scene','person')"),
    )
    campaign_id: Mapped[str] = mapped_column(ForeignKey("host_state.campaign_id"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    kind: Mapped[str] = mapped_column(String(12))
    label: Mapped[str]
    parent: Mapped[str | None] = mapped_column(String(36))
    revision: Mapped[int] = mapped_column(default=1)


class HostPreparationNote(Base):
    __tablename__ = "host_preparation_notes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["campaign_id", "target"], ["host_objects.campaign_id", "host_objects.id"]
        ),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    campaign_id: Mapped[str] = mapped_column(ForeignKey("host_state.campaign_id"), index=True)
    target: Mapped[str | None] = mapped_column(String(36))
    body: Mapped[str]


class HostDetail(Base):
    """Stable original identity even when an origin is temporarily unlinked."""

    __tablename__ = "host_details"
    __table_args__ = (
        ForeignKeyConstraint(
            ["campaign_id", "id"], ["host_objects.campaign_id", "host_objects.id"]
        ),
        UniqueConstraint("campaign_id", "module_id", "entry_id"),
    )
    campaign_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    module_id: Mapped[str | None] = mapped_column(String(128))
    entry_id: Mapped[str | None] = mapped_column(String(128))
    digest: Mapped[str | None] = mapped_column(String(64))
    override: Mapped[str | None]
    baseline: Mapped[str | None]


class HostMeeting(Base):
    __tablename__ = "host_meetings"
    __table_args__ = (
        ForeignKeyConstraint(
            ["campaign_id", "person"], ["host_objects.campaign_id", "host_objects.id"]
        ),
        ForeignKeyConstraint(
            ["campaign_id", "place"], ["host_objects.campaign_id", "host_objects.id"]
        ),
    )
    campaign_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    recorded: Mapped[datetime] = mapped_column(default=_utcnow)
    person: Mapped[str] = mapped_column(String(36))
    session_id: Mapped[str] = mapped_column(ForeignKey("host_sessions.id"))
    place: Mapped[str] = mapped_column(String(36))
    label: Mapped[str]
    attitude: Mapped[str]


class HostAppearance(Base):
    """Planned appearance; never implies a meeting during play."""

    __tablename__ = "host_appearances"
    __table_args__ = (
        ForeignKeyConstraint(
            ["campaign_id", "scene"], ["host_objects.campaign_id", "host_objects.id"]
        ),
        ForeignKeyConstraint(
            ["campaign_id", "person"], ["host_objects.campaign_id", "host_objects.id"]
        ),
    )
    campaign_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    scene: Mapped[str] = mapped_column(String(36), primary_key=True)
    person: Mapped[str] = mapped_column(String(36), primary_key=True)
    purpose: Mapped[str]
    revision: Mapped[int] = mapped_column(default=1)


class HostOrigin(Base):
    __tablename__ = "host_origins"
    campaign_id: Mapped[str] = mapped_column(
        ForeignKey("campaigns.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    source_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    digest: Mapped[str | None] = mapped_column(String(64))
    page: Mapped[int | None]
    active: Mapped[bool] = mapped_column(default=True)


class DeferredUpload(Base):
    __tablename__ = "deferred_uploads"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    owner: Mapped[str] = mapped_column(String(36))
    relative: Mapped[str]
    identity: Mapped[str]
    source_id: Mapped[str | None]
    state: Mapped[str] = mapped_column(default="pending")


class HostImport(Base):
    __tablename__ = "host_imports"
    owner: Mapped[str] = mapped_column(String(36), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    generation: Mapped[str]
    digest: Mapped[str]
    filename: Mapped[str]
