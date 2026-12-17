from __future__ import annotations

from dataclasses import dataclass
from uuid import uuid4

from app.core.errors import AppError

MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB

_MAGIC_SIGNATURES: dict[str, tuple[str, ...]] = {
    "image/jpeg": ("jpg", "jpeg"),
    "image/png": ("png",),
    "image/webp": ("webp",),
}


@dataclass(frozen=True, slots=True)
class ValidatedUpload:
    mime_type: str
    extension: str
    size_bytes: int
    object_key: str


def detect_image_mime(data: bytes) -> str | None:
    """Detect image MIME type strictly from file magic bytes."""
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def validate_image_upload(
    data: bytes,
    *,
    declared_mime: str | None = None,
    prefix: str = "evidence",
    max_bytes: int = MAX_IMAGE_UPLOAD_BYTES,
) -> ValidatedUpload:
    """Validate upload size & magic bytes and generate a random server object key."""
    if not data:
        raise AppError(code="VALIDATION_ERROR", message="Uploaded file is empty", http_status=422)
    if len(data) > max_bytes:
        raise AppError(
            code="PAYLOAD_TOO_LARGE",
            message=f"Uploaded file exceeds maximum of {max_bytes} bytes",
            http_status=413,
        )

    detected = detect_image_mime(data)
    if detected is None or detected not in _MAGIC_SIGNATURES:
        raise AppError(
            code="INVALID_FILE_TYPE",
            message="Only JPEG, PNG, and WebP images are allowed",
            http_status=422,
        )

    if declared_mime and declared_mime.lower().strip() != detected:
        raise AppError(
            code="INVALID_FILE_TYPE",
            message="Declared Content-Type does not match file signature",
            http_status=422,
        )

    ext = _MAGIC_SIGNATURES[detected][0]
    safe_prefix = "".join(c for c in prefix if c.isalnum() or c in ("-", "_")) or "upload"
    key = f"{safe_prefix}/{uuid4().hex}.{ext}"
    return ValidatedUpload(
        mime_type=detected,
        extension=ext,
        size_bytes=len(data),
        object_key=key,
    )
