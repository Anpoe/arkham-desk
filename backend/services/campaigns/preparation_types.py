"""Private preparation commands and views."""

from typing import Literal
from typing_extensions import TypedDict, NotRequired
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SourceKey(Strict):
    module_id: str = Field(min_length=1, max_length=128)
    entry_id: str = Field(min_length=1, max_length=128)
    digest: str = Field(pattern="^[a-f0-9]{64}$")


class Selection(Strict):
    person: str | None = None
    source: SourceKey | None = None
    confirmed: bool = False
    purpose: str = Field(default="", max_length=2000)


class PrepAction(Strict):
    actor: str
    generation: UUID
    request_id: UUID
    revision: int = Field(ge=0)
    action: Literal[
        "note", "place", "scene", "focus", "arrive", "person", "cast", "attitude", "remove", "meet"
    ]
    target: str | None = None
    note_id: str | None = None
    session_id: str | None = None
    body: str = Field(default="", max_length=20000)
    label: str = Field(default="", max_length=300)
    source: SourceKey | None = None
    person: str | None = None
    selections: list[Selection] = Field(default_factory=list, max_length=100)
    confirmed: bool = False


class PrepObject(BaseModel):
    id: str
    kind: Literal["place", "scene", "person"]
    label: str
    parent: str | None
    revision: int
    source: SourceKey | None
    status: Literal["local", "linked", "unavailable"]
    attitude: str
    override: str | None
    original_attitude: str | None
    original_label: str | None
    conflict: bool


class PrepNote(BaseModel):
    id: str
    body: str
    target: str | None


class Candidate(BaseModel):
    source: SourceKey
    module_title: str
    kind: Literal["place", "scene", "person"]
    label: str
    identity: str
    attitude: str
    object_id: str | None
    ambiguous: bool


class Meeting(TypedDict):
    id: NotRequired[str]
    recorded: NotRequired[str]
    person: str
    session_id: str
    label: str
    attitude: str
    place: str


class PrepReceipt(BaseModel):
    request_id: str
    action: str
    revision: int
    ids: list[str]
    created: int
    added: int


class PrepVerification(BaseModel):
    receipt: PrepReceipt | None
    retryable: bool
