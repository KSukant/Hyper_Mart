from __future__ import annotations

import hashlib
import hmac
import re
import secrets

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.errors import AppError

_password_hasher = PasswordHash((Argon2Hasher(),))
_INDIAN_MOBILE_RE = re.compile(r"^(?:\+?91)?([6-9]\d{9})$")


def hash_secret(plain: str) -> str:
    """Hash a password or PIN using Argon2id."""
    return _password_hasher.hash(plain)


def verify_secret(plain: str, hashed: str) -> bool:
    """Verify a password or PIN against an Argon2id hash in constant time."""
    if not hashed:
        return False
    return _password_hasher.verify(plain, hashed)


def verify_and_update_secret(plain: str, hashed: str) -> tuple[bool, str | None]:
    """Verify a secret and return an updated hash if Argon2 parameters should be upgraded."""
    if not hashed:
        return False, None
    return _password_hasher.verify_and_update(plain, hashed)


def needs_rehash(hashed: str) -> bool:
    """Return True if the stored Argon2 hash does not match current parameters."""
    if not hashed:
        return True
    try:
        return _password_hasher.hashers[0].check_needs_rehash(hashed) is not False
    except Exception:
        return True


def hmac_sha256(value: str, secret: str) -> str:
    """Compute hex-encoded HMAC-SHA256 digest."""
    return hmac.new(secret.encode("utf-8"), value.encode("utf-8"), hashlib.sha256).hexdigest()


def hmac_verify(value: str, expected_hex: str, secret: str) -> bool:
    """Compare HMAC-SHA256 digest in constant time."""
    if not expected_hex:
        return False
    computed = hmac_sha256(value, secret)
    return hmac.compare_digest(computed, expected_hex)


def generate_otp(length: int = 6) -> str:
    """Generate a cryptographically random numeric OTP."""
    upper = 10**length
    return f"{secrets.randbelow(upper):0{length}d}"


def generate_session_id() -> str:
    """Generate a URL-safe random session ID (>= 256 bits of entropy)."""
    return secrets.token_urlsafe(32)


def generate_csrf_token() -> str:
    """Generate a URL-safe random CSRF token."""
    return secrets.token_urlsafe(32)


def encrypt_secret(plaintext: str, key: str) -> str:
    """Encrypt sensitive short strings (e.g. TOTP secrets) using Fernet."""
    fernet = Fernet(key.encode("utf-8"))
    return fernet.encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_secret(
    ciphertext: str, key: str, extra_keys: list[str] | tuple[str, ...] | None = None
) -> str:
    """Decrypt a Fernet-encrypted secret, supporting MultiFernet rotation keys."""
    fernets = [Fernet(key.encode("utf-8"))]
    for k in extra_keys or ():
        if k and k != key:
            fernets.append(Fernet(k.encode("utf-8")))
    fernet = MultiFernet(fernets)
    try:
        return fernet.decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise AppError(
            code="CRYPTO_ERROR",
            message="Stored secret could not be decrypted",
            http_status=500,
        ) from exc


def normalize_indian_phone(raw_phone: str) -> str:
    """Normalize a 10-digit Indian mobile number to E.164 (+91XXXXXXXXXX)."""
    cleaned = re.sub(r"[\s\-()]+", "", raw_phone.strip())
    match = _INDIAN_MOBILE_RE.match(cleaned)
    if not match:
        raise AppError(
            code="INVALID_PHONE",
            message="Enter a valid 10-digit Indian mobile number starting with 6-9",
            http_status=422,
        )
    return f"+91{match.group(1)}"


def mask_phone(phone_e164: str | None) -> str:
    """Mask a phone number for logs and safe display (e.g. 98xxxxxx10)."""
    if not phone_e164:
        return ""
    digits = re.sub(r"\D", "", phone_e164)
    if len(digits) >= 10:
        local = digits[-10:]
        return f"{local[:2]}xxxxxx{local[-2:]}"
    return "xxxxxxxxxx"
