from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, File, Response, UploadFile
from fastapi.responses import RedirectResponse

from app.auth.deps import CustomerActor
from app.auth.permissions import (
    PermissionActor,
    public,
    require_any_permission,
    require_customer,
    require_permission,
)
from app.core.config import get_settings
from app.core.errors import AppError
from app.schemas.common import ok_response
from app.services.storage_service import (
    MAX_IMAGE_BYTES,
    MAX_VIDEO_BYTES,
    LocalStorage,
    media_url,
    process_and_store_image,
    process_and_store_video,
    uses_object_storage,
)

router = APIRouter(prefix="/uploads", tags=["uploads"])


@router.post("/product-image", status_code=201)
async def upload_product_image(
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    file: UploadFile = File(...),
) -> dict[str, object]:
    del actor
    raw = await file.read(MAX_IMAGE_BYTES + 1)
    data = process_and_store_image(raw, category="product")
    return ok_response(data)


@router.post("/pod", status_code=201)
async def upload_pod_photo(
    actor: Annotated[PermissionActor, require_permission("delivery.complete")],
    file: UploadFile = File(...),
) -> dict[str, object]:
    del actor
    raw = await file.read(MAX_IMAGE_BYTES + 1)
    data = process_and_store_image(raw, category="pod")
    return ok_response(data)


@router.post("/support-photo", status_code=201)
async def upload_support_photo(
    actor: Annotated[CustomerActor, require_customer()],
    file: UploadFile = File(...),
) -> dict[str, object]:
    del actor
    raw = await file.read(MAX_IMAGE_BYTES + 1)
    data = process_and_store_image(raw, category="support")
    return ok_response(data)


@router.post("/feedback-photo", status_code=201)
async def upload_feedback_photo(
    actor: Annotated[CustomerActor, require_customer()],
    file: UploadFile = File(...),
) -> dict[str, object]:
    del actor
    raw = await file.read(MAX_IMAGE_BYTES + 1)
    data = process_and_store_image(raw, category="feedback")
    return ok_response(data)


@router.post("/product-video", status_code=201)
async def upload_product_video(
    actor: Annotated[PermissionActor, require_permission("catalogue.edit")],
    file: UploadFile = File(...),
) -> dict[str, object]:
    del actor
    raw = await file.read(MAX_VIDEO_BYTES + 1)
    data = process_and_store_video(raw)
    return ok_response(data)


@router.post("/grade-photo", status_code=201)
async def upload_grade_photo(
    actor: Annotated[
        PermissionActor,
        require_any_permission(["task.pack.complete", "task.qc.decide", "returns.qc"]),
    ],
    file: UploadFile = File(...),
) -> dict[str, object]:
    del actor
    raw = await file.read(MAX_IMAGE_BYTES + 1)
    data = process_and_store_image(raw, category="grade_photo")
    return ok_response(data)


@router.get("/product/{filename}")
async def serve_dev_product_image(
    filename: str,
    _: None = public(),
) -> Response:
    if uses_object_storage():
        return RedirectResponse(media_url(f"product/{filename}", ""), status_code=307)
    cfg = get_settings()
    if cfg.APP_ENV not in ("development", "test"):
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
    raw = LocalStorage().read_bytes(f"product/{filename}")
    if raw is None:
        raise AppError(code="NOT_FOUND", message="File not found", http_status=404)
    return Response(
        content=raw,
        media_type="image/webp",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600"},
    )


@router.get("/product-video/{filename}")
async def serve_dev_product_video(
    filename: str,
    _: None = public(),
) -> Response:
    if uses_object_storage():
        return RedirectResponse(media_url(f"product_video/{filename}", ""), status_code=307)
    cfg = get_settings()
    if cfg.APP_ENV not in ("development", "test"):
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
    raw = LocalStorage().read_bytes(f"product_video/{filename}")
    if raw is None:
        raise AppError(code="NOT_FOUND", message="File not found", http_status=404)
    media_type = "video/webm" if filename.endswith(".webm") else "video/mp4"
    return Response(
        content=raw,
        media_type=media_type,
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600"},
    )


@router.get("/grade-photo/{filename}")
async def serve_dev_grade_photo(
    filename: str,
    _: None = public(),
) -> Response:
    if uses_object_storage():
        return RedirectResponse(media_url(f"grade_photo/{filename}", ""), status_code=307)
    cfg = get_settings()
    if cfg.APP_ENV not in ("development", "test"):
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
    raw = LocalStorage().read_bytes(f"grade_photo/{filename}")
    if raw is None:
        raise AppError(code="NOT_FOUND", message="File not found", http_status=404)
    return Response(
        content=raw,
        media_type="image/webp",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=3600"},
    )


@router.get("/staff/{category}/{filename}")
async def serve_dev_staff_image(
    category: str,
    filename: str,
    actor: Annotated[
        PermissionActor,
        require_any_permission(
            ["delivery.complete", "order.view", "case.reply", "case.escalate", "returns.qc"]
        ),
    ],
) -> Response:
    del actor
    if category not in ("pod", "support"):
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
    if uses_object_storage():
        # Private file: permission already checked above; hand out a short-lived signed link.
        return RedirectResponse(media_url(f"{category}/{filename}", ""), status_code=307)
    cfg = get_settings()
    if cfg.APP_ENV not in ("development", "test") or category not in ("pod", "support"):
        raise AppError(code="NOT_FOUND", message="Not found", http_status=404)
    raw = LocalStorage().read_bytes(f"{category}/{filename}")
    if raw is None:
        raise AppError(code="NOT_FOUND", message="File not found", http_status=404)
    return Response(
        content=raw,
        media_type="image/webp",
        headers={"X-Content-Type-Options": "nosniff"},
    )
