from __future__ import annotations

from datetime import date

from pydantic import BaseModel, Field


class ReceiveLineInput(BaseModel):
    skuCode: str | None = None
    barcode: str | None = None
    qty: int = Field(..., gt=0)
    batchNo: str | None = None
    mfgDate: date | None = None
    expiryDate: date | None = None
    binCode: str | None = None


class ReceiveGoodsRequest(BaseModel):
    warehouseCode: str = "wh-cbe-01"
    referenceCode: str = Field(..., min_length=2, max_length=64)
    lines: list[ReceiveLineInput] = Field(..., min_length=1)


class AdjustmentRequestCreate(BaseModel):
    warehouseCode: str = "wh-cbe-01"
    skuCode: str = Field(..., min_length=2, max_length=64)
    delta: int
    reason: str = Field(..., min_length=3, max_length=255)


class AdjustmentDecideRequest(BaseModel):
    approve: bool
    note: str | None = Field(default=None, max_length=255)


class MarkDamagedRequest(BaseModel):
    warehouseCode: str = "wh-cbe-01"
    skuCode: str = Field(..., min_length=2, max_length=64)
    qty: int = Field(..., gt=0)
    reason: str = Field(..., min_length=3, max_length=255)


class ReorderLevelUpdateRequest(BaseModel):
    warehouseCode: str = "wh-cbe-01"
    reorderLevel: int = Field(..., ge=0)
    reason: str = Field(..., min_length=3, max_length=255)
