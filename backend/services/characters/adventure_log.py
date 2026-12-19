"""Validated, system-independent journals stored with a character's values."""

from typing import Any, Literal, Self

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

ADVENTURE_LOG_KEY = "_adventure_log"


class AdventureEntry(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=120)
    title: str = Field(max_length=160)
    body: str = Field(max_length=100_000)


class Adventure(BaseModel):
    campaign_id: str | None = Field(default=None, max_length=36)
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=120)
    number: int | None = Field(default=None, ge=1, le=1_000_000)
    title: str = Field(default="", max_length=160)
    entries: list[AdventureEntry] = Field(default_factory=list, max_length=200)


class AdventureLog(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1] = 1
    manual_order: bool = False
    loot: str = Field(default="", max_length=100_000)
    adventures: list[Adventure] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def validate_journal(self) -> Self:
        if len({item.id for item in self.adventures}) != len(self.adventures):
            raise ValueError("Duplicate adventure IDs")
        numbers = [item.number for item in self.adventures if item.number is not None]
        if len(set(numbers)) != len(numbers):
            raise ValueError("Duplicate adventure numbers")
        size = len(self.loot)
        for adventure in self.adventures:
            if len({entry.id for entry in adventure.entries}) != len(adventure.entries):
                raise ValueError("Duplicate entry IDs")
            size += len(adventure.title) + sum(
                len(entry.title) + len(entry.body) for entry in adventure.entries
            )
        if size > 2_000_000:
            raise ValueError("Journal is too large")
        return self


def coerce_adventure_log(value: Any) -> dict[str, Any]:
    try:
        journal = AdventureLog.model_validate(value)
        result = journal.model_dump(exclude=set() if journal.manual_order else {"manual_order"})
        for adventure in result["adventures"]:
            if adventure["campaign_id"] is None:
                adventure.pop("campaign_id")
        return result
    except ValidationError as exc:
        raise HTTPException(
            status_code=400, detail="Adventure log is invalid or too large."
        ) from exc
