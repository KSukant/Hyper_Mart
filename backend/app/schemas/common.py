from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class StrictRequestModel(BaseModel):
    """Base model for all API request payloads — forbids unknown fields (mass-assignment guard)."""

    model_config = ConfigDict(extra="forbid")


class ErrorDetail(BaseModel):
    code: str
    message: str
    requestId: str | None = None
    details: Any | None = None


class ErrorResponse(BaseModel):
    ok: bool = False
    error: ErrorDetail


class SuccessResponse[T](BaseModel):
    ok: bool = True
    data: T
    message: str | None = None


class PaginationParams(BaseModel):
    limit: int = Field(default=50, ge=1, le=200)
    cursor: str | None = None


def ok_response(data: Any, message: str | None = None) -> dict[str, Any]:
    """Return standard API success envelope matching docs/API_CONTRACT.md."""
    body: dict[str, Any] = {"ok": True, "data": data}
    if message is not None:
        body["message"] = message
    return body
