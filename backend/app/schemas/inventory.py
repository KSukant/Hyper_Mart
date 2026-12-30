from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import Field

from app.schemas.common import StrictRequestModel


class ReceiveLineInput(StrictRequestModel):
    skuCode: str | None = None
    barcode: str | None = None
    qty: int = Field(..., gt=0)
    batchNo: str | None = None
    mfgDate: date | None = None
    expiryDate: date | None = None
    binCode: str | None = None
    confirmShortShelfLife: bool = False


class ReceiveGoodsRequest(StrictRequestModel):
    warehouseCode: Literal["wh-cbe-01"] = "wh-cbe-01"
    referenceCode: str = Field(..., min_length=2, max_length=64)
    lines: list[ReceiveLineInput] = Field(..., min_length=1)


class AdjustmentRequestCreate(StrictRequestModel):
    warehouseCode: Literal["wh-cbe-01"] = "wh-cbe-01"
    skuCode: str = Field(..., min_length=2, max_length=64)
    delta: int
    reason: str = Field(..., min_length=3, max_length=255)


class AdjustmentDecideRequest(StrictRequestModel):
    approve: bool
    note: str | None = Field(default=None, max_length=255)


class MarkDamagedRequest(StrictRequestModel):
    warehouseCode: Literal["wh-cbe-01"] = "wh-cbe-01"
    skuCode: str = Field(..., min_length=2, max_length=64)
    qty: int = Field(..., gt=0)
    reason: str = Field(..., min_length=3, max_length=255)


class ReorderLevelUpdateRequest(StrictRequestModel):
    warehouseCode: Literal["wh-cbe-01"] = "wh-cbe-01"
    reorderLevel: int = Field(..., ge=0)
    reason: str = Field(..., min_length=3, max_length=255)
