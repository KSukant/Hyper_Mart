from __future__ import annotations

from typing import Any, Literal

from pydantic import Field

from app.schemas.common import StrictRequestModel


class AddressCreateRequest(StrictRequestModel):
    label: Literal["Home", "Work", "Other"] = "Home"
    recipientName: str = Field(..., min_length=2, max_length=160)
    phone: str = Field(..., min_length=10, max_length=16)
    line1: str = Field(..., min_length=3, max_length=300)
    line2: str | None = Field(default=None, max_length=300)
    landmark: str | None = Field(default=None, max_length=200)
    area: str = Field(..., min_length=2, max_length=120)
    city: str = Field(default="Coimbatore", min_length=2, max_length=80)
    state: str = Field(default="Tamil Nadu", min_length=2, max_length=80)
    pincode: str = Field(..., pattern=r"^\d{6}$")
    access: dict[str, Any] | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    isDefault: bool = False


class AddressUpdateRequest(StrictRequestModel):
    label: Literal["Home", "Work", "Other"] | None = None
    recipientName: str | None = Field(default=None, min_length=2, max_length=160)
    phone: str | None = Field(default=None, min_length=10, max_length=16)
    line1: str | None = Field(default=None, min_length=3, max_length=300)
    line2: str | None = Field(default=None, max_length=300)
    landmark: str | None = Field(default=None, max_length=200)
    area: str | None = Field(default=None, min_length=2, max_length=120)
    city: str | None = Field(default=None, min_length=2, max_length=80)
    state: str | None = Field(default=None, min_length=2, max_length=80)
    pincode: str | None = Field(default=None, pattern=r"^\d{6}$")
    access: dict[str, Any] | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    isDefault: bool | None = None
