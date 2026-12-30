"""Private, append-only table actions. Only a display snapshot, never a source edit."""
import json
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
Qty = Annotated[int, Field(ge=0, le=999999)]


class Fields(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Sale(Fields):
    seller: Text
    vendor: Text | None = Field(default=None, exclude_if=lambda v: v is None)
    product: Text | None = Field(default=None, exclude_if=lambda v: v is None)
    buyer: str = Field(max_length=150)
    stock: Qty
    sold: Qty
    price: int = Field(ge=0, le=99999999)
    currency: Text

    @model_validator(mode="after")
    def valid_sale(self):
        if bool(self.vendor) != bool(self.product):
            raise ValueError("Missing inventory identity")
        if self.sold > self.stock or (self.sold and not self.buyer.strip()):
            raise ValueError("Check buyer and stock")
        return self


class ItemMove(Fields):
    lot: str = Field(pattern=r"^[a-zA-Z0-9-]{8,60}$")
    operation: Literal["buy", "gift", "take", "transfer", "consume", "lose", "return"]
    quantity: int = Field(ge=1, le=999999)
    sender: Text | None = None
    recipient: Text | None = None
    payer: Text | None = None
    other: Text | None = None
    origin: Text | None = None

    @model_validator(mode="after")
    def endpoints(self):
        if bool(self.sender) != (self.operation in ("transfer", "consume", "lose", "return")):
            raise ValueError("Check sender")
        if bool(self.recipient) != (self.operation in ("gift", "take", "transfer", "buy")):
            raise ValueError("Check recipient")
        if self.sender == self.recipient or self.payer and self.operation != "buy":
            raise ValueError("Choose different characters")
        return self


class GuestProfile(Fields):
    hp: int | None = Field(default=None, ge=0, le=9999)
    ac: int | None = Field(default=None, ge=0, le=9999)


class FieldChange(Fields):
    guest: GuestProfile | None = None
    move: ItemMove | None = None
    participant: Text | None = None
    version: Literal[1]
    category: Literal["person", "item", "clue", "quest", "scene", "event", "check",
                      "other", "combat", "sale", "undo"]
    key: Text
    name: Text
    scene_key: Text
    scene_name: Text
    result: Text
    detail: str = Field(max_length=2500)
    sale: Sale | None = None
    undo: Text | None = None

    @model_validator(mode="after")
    def valid_payload(self):
        if self.guest:
            if (self.move or self.category != "person" or not self.key.startswith("guest:")
                    or self.participant):
                raise ValueError("Expected a table character")
        if self.move:
            if self.move.operation == "buy":
                if not self.sale or self.move.quantity != self.sale.sold:
                    raise ValueError("Purchase quantity mismatch")
            elif self.category != "item":
                raise ValueError("Expected item")

        if any((self.category == k) != (getattr(self, k) is not None)
               for k in ("sale", "undo")):
            raise ValueError("Unexpected action details")
        return self


def decode(raw: str):
    try:
        return FieldChange.model_validate_json(raw)
    except ValidationError as err:
        raise HTTPException(422, "Invalid field action") from err


def canonical(raw: str, history) -> str:
    action = decode(raw)
    if action.sale and action.sale.vendor:
        # A product is scoped to the vendor's stable entry ID within this campaign.
        sale = action.sale
        if sale.sold and not action.move:
            raise HTTPException(422, "Choose a recipient")
        expected = json.dumps([sale.vendor, sale.product], ensure_ascii=False, separators=(",", ":"))
        if action.key != expected:
            raise HTTPException(422, "Wrong inventory")
        cancelled = set()
        for record in history():
            previous = decode(record.body)
            if previous.undo:
                cancelled.add(previous.undo)
            elif record.id not in cancelled and previous.key == action.key:
                before = previous.sale
                if not before or before.vendor != sale.vendor or before.product != sale.product:
                    raise HTTPException(409, "Different inventory")
                if sale.sold and (before.stock - before.sold != sale.stock
                                  or before.price != sale.price or before.currency != sale.currency):
                    raise HTTPException(409, "Stock changed")
                break
    if action.undo:
        # A correction reverses only the latest effective action, in this campaign.
        cancelled = set()
        for record in history():
            item = decode(record.body)
            if item.undo:
                cancelled.add(item.undo)
            elif record.id not in cancelled:
                if action.undo == record.id:
                    break
                raise HTTPException(409, "A newer action exists")
        else:
            raise HTTPException(409, "Nothing to undo")
    return action.model_dump_json(exclude_none=True)


def presentation(raw: str):
    change = decode(raw)
    text = " · ".join([change.scene_name, change.name, change.result])
    if change.detail:
        text += "\n" + change.detail
    return {"body": text, "change": change}
