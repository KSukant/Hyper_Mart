from __future__ import annotations

from io import BytesIO
from pathlib import Path
from typing import Protocol
from uuid import uuid4

# Do not use PIL.ImageMath (open CVE-2026-137940, see docs/KNOWN_ISSUES.md).
from PIL import Image, ImageOps

from app.core.config import get_settings
from app.core.errors import AppError

ALLOWED_CATEGORIES = {
    "product",
    "product_video",
    "pod",
    "support",
    "invoice",
    "feedback",
    "grade_photo",
}
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_VIDEO_BYTES = 25 * 1024 * 1024  # 25 MB


class StorageBackend(Protocol):
    def save_bytes(self, key: str, data: bytes, content_type: str) -> str: ...
    def read_bytes(self, key: str) -> bytes | None: ...
    def delete(self, key: str) -> None: ...


class LocalStorage:
    """Dev/test local filesystem storage under backend/uploads (git-ignored)."""

    def __init__(self, root: Path | None = None) -> None:
        base = root or (Path(__file__).resolve().parents[2] / "uploads")
        self.root = base.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _resolve_safe(self, key: str) -> Path:
        clean = key.lstrip("/").replace("\\", "/")
        if ".." in clean.split("/"):
            raise AppError(code="INVALID_KEY", message="Invalid storage key", http_status=400)
        target = (self.root / clean).resolve()
        if self.root not in target.parents and target != self.root:
            raise AppError(code="INVALID_KEY", message="Invalid storage key", http_status=400)
        return target

    def save_bytes(self, key: str, data: bytes, content_type: str) -> str:
        del content_type
        target = self._resolve_safe(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return key

    def read_bytes(self, key: str) -> bytes | None:
        target = self._resolve_safe(key)
        if not target.is_file():
            return None
        return target.read_bytes()

    def delete(self, key: str) -> None:
        target = self._resolve_safe(key)
        if target.is_file():
            target.unlink()


class S3Storage:
    """S3 / Cloudflare R2 adapter stub for production object storage."""

    def __init__(self, bucket: str) -> None:
        if not bucket:
            raise AppError(
                code="STORAGE_NOT_CONFIGURED",
                message="S3_BUCKET is not configured for production storage",
                http_status=500,
            )
        self.bucket = bucket

    def save_bytes(self, key: str, data: bytes, content_type: str) -> str:
        raise AppError(
            code="STORAGE_NOT_CONFIGURED",
            message=f"S3/R2 upload requires boto3/endpoint configuration for bucket {self.bucket}",
            http_status=500,
        )

    def read_bytes(self, key: str) -> bytes | None:
        return None

    def delete(self, key: str) -> None:
        return None


def get_storage() -> StorageBackend:
    cfg = get_settings()
    if cfg.APP_ENV == "production":
        bucket = getattr(cfg, "S3_BUCKET", "")
        return S3Storage(bucket=bucket)
    return LocalStorage()


def _detect_image_magic(raw: bytes) -> str | None:
    if raw.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "WEBP"
    return None


def process_and_store_image(
    raw_bytes: bytes,
    *,
    category: str,
    max_dim: int = 1600,
    thumb_dim: int = 400,
) -> dict[str, str]:
    if category not in ("product", "pod", "support", "feedback"):
        raise AppError(code="INVALID_CATEGORY", message="Invalid upload category", http_status=400)
    if not raw_bytes:
        raise AppError(code="EMPTY_FILE", message="Uploaded file is empty", http_status=400)
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise AppError(
            code="FILE_TOO_LARGE",
            message="Image exceeds 5 MB limit",
            http_status=413,
        )
    if _detect_image_magic(raw_bytes) is None:
        raise AppError(
            code="INVALID_FILE_TYPE",
            message="Only JPEG, PNG, and WEBP images are allowed",
            http_status=400,
        )

    try:
        opened = Image.open(BytesIO(raw_bytes))
        opened.verify()
        img: Image.Image = ImageOps.exif_transpose(Image.open(BytesIO(raw_bytes)))
    except Exception as exc:
        raise AppError(
            code="INVALID_IMAGE",
            message="Uploaded file is not a valid image",
            http_status=400,
        ) from exc

    # Strip EXIF/metadata by converting and saving without exif kwarg.
    clean_img: Image.Image = img.convert("RGBA" if img.mode in ("RGBA", "LA", "P") else "RGB")
    main_img = clean_img.copy()
    main_img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

    thumb_img = clean_img.copy()
    thumb_img.thumbnail((thumb_dim, thumb_dim), Image.Resampling.LANCZOS)

    main_buf = BytesIO()
    main_img.save(main_buf, format="WEBP", quality=85)
    thumb_buf = BytesIO()
    thumb_img.save(thumb_buf, format="WEBP", quality=80)

    uid = uuid4().hex
    main_key = f"{category}/{uid}.webp"
    thumb_key = f"{category}/{uid}_thumb.webp"

    storage = get_storage()
    storage.save_bytes(main_key, main_buf.getvalue(), "image/webp")
    storage.save_bytes(thumb_key, thumb_buf.getvalue(), "image/webp")

    base_url = (
        "/api/v1/uploads/product"
        if category == "product"
        else "/api/v1/uploads/grade-photo"
        if category == "grade_photo"
        else f"/api/v1/uploads/staff/{category}"
    )
    return {
        "objectKey": main_key,
        "thumbKey": thumb_key,
        "url": f"{base_url}/{uid}.webp",
        "thumbUrl": f"{base_url}/{uid}_thumb.webp",
    }


def process_and_store_video(raw_bytes: bytes) -> dict[str, str]:
    """Validate MP4/WebM magic bytes (<= 25 MB) and store product video."""
    if not raw_bytes:
        raise AppError(code="INVALID_FILE", message="Empty video upload", http_status=400)
    if len(raw_bytes) > MAX_VIDEO_BYTES:
        raise AppError(
            code="FILE_TOO_LARGE",
            message="Video exceeds 25 MB limit",
            http_status=413,
        )

    ext: str | None = None
    content_type: str | None = None
    if len(raw_bytes) >= 12 and raw_bytes[4:8] == b"ftyp":
        ext = "mp4"
        content_type = "video/mp4"
    elif raw_bytes.startswith(b"\x1a\x45\xdf\xa3"):
        ext = "webm"
        content_type = "video/webm"

    if ext is None or content_type is None:
        raise AppError(
            code="INVALID_FILE_TYPE",
            message="Only MP4 and WebM videos are allowed",
            http_status=400,
        )

    uid = uuid4().hex
    key = f"product_video/{uid}.{ext}"
    get_storage().save_bytes(key, raw_bytes, content_type)
    return {
        "objectKey": key,
        "url": f"/api/v1/uploads/product-video/{uid}.{ext}",
        "contentType": content_type,
    }
