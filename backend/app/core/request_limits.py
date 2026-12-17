from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.core.errors import error_payload
from app.core.logging import get_request_id


def _validate_json_structure(
    value: Any,
    *,
    max_depth: int,
    max_array_len: int,
    depth: int = 1,
) -> str | None:
    if depth > max_depth:
        return f"JSON nesting depth exceeds maximum of {max_depth}"
    if isinstance(value, dict):
        for v in value.values():
            err = _validate_json_structure(
                v, max_depth=max_depth, max_array_len=max_array_len, depth=depth + 1
            )
            if err:
                return err
    elif isinstance(value, list):
        if len(value) > max_array_len:
            return f"JSON array length exceeds maximum of {max_array_len}"
        for item in value:
            err = _validate_json_structure(
                item, max_depth=max_depth, max_array_len=max_array_len, depth=depth + 1
            )
            if err:
                return err
    return None


def register_request_limit_middleware(application: FastAPI) -> None:
    """Enforce max body size (413) and max JSON depth/array length (422)."""

    @application.middleware("http")
    async def request_limits_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        if request.method not in ("POST", "PUT", "PATCH"):
            return await call_next(request)

        settings = get_settings()
        max_bytes = settings.MAX_JSON_BODY_BYTES
        req_id = getattr(request.state, "request_id", None) or get_request_id()

        cl = request.headers.get("Content-Length")
        if cl and cl.isdigit() and int(cl) > max_bytes:
            return JSONResponse(
                status_code=413,
                content=error_payload(
                    code="PAYLOAD_TOO_LARGE",
                    message=f"Request body exceeds maximum allowed size ({max_bytes} bytes)",
                    request_id=req_id,
                ),
            )

        ctype = (request.headers.get("Content-Type") or "").lower()
        body = await request.body()
        if len(body) > max_bytes:
            return JSONResponse(
                status_code=413,
                content=error_payload(
                    code="PAYLOAD_TOO_LARGE",
                    message=f"Request body exceeds maximum allowed size ({max_bytes} bytes)",
                    request_id=req_id,
                ),
            )

        if body and "application/json" in ctype:
            try:
                parsed = json.loads(body)
            except ValueError:
                return JSONResponse(
                    status_code=422,
                    content=error_payload(
                        code="VALIDATION_ERROR",
                        message="Malformed JSON request body",
                        request_id=req_id,
                    ),
                )
            struct_err = _validate_json_structure(
                parsed,
                max_depth=settings.MAX_JSON_DEPTH,
                max_array_len=settings.MAX_JSON_ARRAY_LEN,
            )
            if struct_err:
                return JSONResponse(
                    status_code=422,
                    content=error_payload(
                        code="VALIDATION_ERROR",
                        message=struct_err,
                        request_id=req_id,
                    ),
                )

        return await call_next(request)
