from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.schemas.common import StrictRequestModel


class ProductImageInput(StrictRequestModel):
    src: str = Field(..., min_length=1)
    alt: str = ""
    sortOrder: int = 0
    isPrimary: bool = False


class SkuCreateInput(StrictRequestModel):
    skuCode: str = Field(..., min_length=2, max_length=64)
    variantKey: str = Field(default="default", min_length=1, max_length=120)
    skuName: str = Field(..., min_length=1, max_length=240)
    barcode: str = Field(..., min_length=8, max_length=32)
    soldByWeight: bool = False
    estimatedWeightGrams: int | None = Field(default=None, ge=1)
    serialTracked: bool = False
    attrs: dict[str, Any] = Field(default_factory=dict)
    pricePaise: int = Field(..., ge=0)
    mrpPaise: int = Field(..., ge=0)
    memberPricePaise: int | None = Field(default=None, ge=0)
    cityCode: str = "cbe"


class ProductCreateRequest(StrictRequestModel):
    productCode: str = Field(..., min_length=2, max_length=32)
    slug: str = Field(..., min_length=2, max_length=160)
    name: str = Field(..., min_length=2, max_length=220)
    department: Literal["food", "fashion", "beauty", "electronics"]
    categoryCode: str = Field(..., min_length=2, max_length=64)
    brandCode: str = Field(..., min_length=2, max_length=64)
    returnPolicyCode: str = Field(..., min_length=2, max_length=32)
    hsnCode: str = Field(..., min_length=2, max_length=24)
    description: str = Field(..., min_length=1)
    highlights: list[str] = Field(default_factory=list)
    unit: str = Field(..., min_length=1, max_length=48)
    gstRatePct: int = Field(default=0, ge=0, le=28)
    handling: list[str] = Field(default_factory=list)
    codAllowed: bool = True
    subscribable: bool = False
    maxQtyPerOrder: int = Field(default=10, ge=1)
    tags: list[str] = Field(default_factory=list)
    attrs: dict[str, Any] = Field(default_factory=dict)
    status: Literal["draft", "active", "discontinued"] = "active"
    images: list[ProductImageInput] = Field(default_factory=list)
    skus: list[SkuCreateInput] = Field(default_factory=list)
    reason: str = Field(default="Catalogue create", min_length=3, max_length=255)


class ProductUpdateRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=2, max_length=220)
    categoryCode: str | None = None
    brandCode: str | None = None
    returnPolicyCode: str | None = None
    hsnCode: str | None = None
    description: str | None = None
    highlights: list[str] | None = None
    unit: str | None = None
    gstRatePct: int | None = Field(default=None, ge=0, le=28)
    handling: list[str] | None = None
    codAllowed: bool | None = None
    subscribable: bool | None = None
    maxQtyPerOrder: int | None = Field(default=None, ge=1)
    tags: list[str] | None = None
    attrs: dict[str, Any] | None = None
    status: Literal["draft", "active", "discontinued"] | None = None
    images: list[ProductImageInput] | None = None
    reason: str = Field(..., min_length=3, max_length=255)


class CategoryCreateRequest(StrictRequestModel):
    categoryCode: str = Field(..., min_length=2, max_length=64)
    department: Literal["food", "fashion", "beauty", "electronics"]
    parentCode: str | None = None
    name: str = Field(..., min_length=2, max_length=120)
    slug: str = Field(..., min_length=2, max_length=120)
    returnPolicyCode: str = Field(..., min_length=2, max_length=32)
    sortOrder: int = 0
    icon: str = "Package"


class BrandCreateRequest(StrictRequestModel):
    brandCode: str = Field(..., min_length=2, max_length=64)
    name: str = Field(..., min_length=2, max_length=120)
    departments: list[Literal["food", "fashion", "beauty", "electronics"]] = Field(
        default_factory=list
    )
    authorisedSource: str = "own_sourcing"


class PriceUpdateRequest(StrictRequestModel):
    cityCode: str = "cbe"
    pricePaise: int = Field(..., ge=0)
    mrpPaise: int = Field(..., ge=0)
    memberPricePaise: int | None = Field(default=None, ge=0)
    reason: str = Field(..., min_length=3, max_length=255)


class OfferCreateRequest(StrictRequestModel):
    offerCode: str = Field(..., min_length=2, max_length=32)
    productCode: str = Field(..., min_length=2, max_length=32)
    cityCodes: list[str] = Field(default_factory=list)
    offerType: Literal["deal", "bundle", "flash", "near_expiry", "clearance", "member"]
    label: str = Field(..., min_length=2, max_length=160)
    discountPct: int = Field(..., ge=0, le=90)
    memberExtraPct: int = Field(default=0, ge=0, le=90)
    startsAt: datetime
    endsAt: datetime
    stockLimit: int | None = Field(default=None, ge=1)
    dealStockCap: int | None = Field(default=None, ge=1)
    perCustomerLimit: int | None = Field(default=None, ge=1)
    stackable: bool = False
    active: bool = True
    reason: str = Field(default="Offer created", min_length=3, max_length=255)


class OfferUpdateRequest(StrictRequestModel):
    label: str | None = Field(default=None, min_length=2, max_length=160)
    discountPct: int | None = Field(default=None, ge=0, le=90)
    memberExtraPct: int | None = Field(default=None, ge=0, le=90)
    startsAt: datetime | None = None
    endsAt: datetime | None = None
    stackable: bool | None = None
    active: bool | None = None
    dealStockCap: int | None = Field(default=None, ge=1)
    perCustomerLimit: int | None = Field(default=None, ge=1)
    reason: str = Field(..., min_length=3, max_length=255)
