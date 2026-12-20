# HyperMart Security Review Checklist

**Scope:** FastAPI backend (`backend/`) + React/Vite frontend (`src/`)  
**Review Date:** 2026-12-20  
**Status:** Passed (with bounded upload read fix applied in `backend/app/api/v1/uploads.py`)

---

## 1. Access Control & Deny-by-Default
- [x] **Route walker (`find_undeclared_routes`)**: `0` undeclared routes under `/api/v1`. Every endpoint explicitly declares `require_permission(...)`, `require_any_permission(...)`, `require_customer()`, `require_authenticated_actor()`, or `public()`.
- [x] **New 9B-2c / 9C / Fix-Pass routes verified**:
  - Support counts/search/canned replies/link-return (`backend/app/api/v1/support.py`): gated by `case.reply` / `case.escalate`.
  - Price approvals (`backend/app/api/v1/admin_catalogue.py`): gated by `price.approve` (`price.edit` for proposals); `SELF_APPROVAL_FORBIDDEN` blocks self-approval (`backend/app/services/catalogue_service.py`).
  - Uploads (`backend/app/api/v1/uploads.py`): `catalogue.edit` (product image), `delivery.complete` (POD), `require_customer()` (support photo), `delivery.complete`/`order.view`/`case.reply`/`case.escalate` (staff image read).
  - Invoices (`backend/app/api/v1/reports.py`): `GET /orders/{order_code}/invoice.pdf` enforces `customer_id` ownership for customers and finance/order permissions for staff; `GET /reports/invoices.zip` requires finance permissions.
- [x] **Ownership (`own_records`)**: Customer requests for another customer's order, invoice PDF, or support case return `404 NOT_FOUND` (not `403`) to prevent existence leakage.
- [x] **Locked governance rules**: `refund.release` and `cod.settlement.approve` are restricted to `finance_manager` (`backend/app/auth/permission_matrix.py`).

## 2. Sessions, Cookies, CSRF & Origin Protection
- [x] **Session cookies (`backend/app/auth/sessions.py`)**: `HttpOnly=True`, `SameSite="lax"`, `Secure=True` in `staging` and `production`.
- [x] **Double-submit CSRF (`backend/app/auth/csrf.py`)**: Global middleware enforces `X-CSRF-Token` matching `hm_csrf` cookie on all `POST`, `PUT`, `PATCH`, `DELETE` requests (including multipart file uploads); only `/api/v1/payments/webhooks/razorpay` (verified via HMAC signature) is exempt.
- [x] **CORS / Origin**: Configured via `CORS_ORIGINS` allow-list in `backend/app/main.py`.

## 3. File Upload Hardening
- [x] **Magic-byte validation (`backend/app/services/storage_service.py`)**: Validates JPEG (`\xff\xd8\xff`), PNG (`\x89PNG\r\n\x1a\n`), and WEBP (`RIFF...WEBP`) magic bytes, rejecting text/SVG/HTML disguised as images.
- [x] **Size limits**: `MAX_IMAGE_BYTES = 5 MB`; `uploads.py` reads at most `MAX_IMAGE_BYTES + 1` bytes before returning `413 FILE_TOO_LARGE`.
- [x] **EXIF stripping & re-encoding**: Re-encoded via Pillow to WEBP without EXIF metadata.
- [x] **Random filenames & path traversal protection**: Keys use `uuid4().hex`; `LocalStorage._resolve_safe` rejects `..` and paths escaping `backend/uploads/`.
- [x] **Safe serving**: Responses include `X-Content-Type-Options: nosniff` and `Content-Type: image/webp` (never served as HTML/executable).

## 4. Secrets, Logging & Production Guards
- [x] **Tracked files secret scan**: `git grep` for `rzp_test_`, `rzp_live_`, `sk_test_`, `sk_live_`, `otpauth://` returned `0` real secrets (only mock fallback `"rzp_test_mock_key_id"` in `config.py` and doc placeholder in `backend/README.md`).
- [x] **Git-ignored sensitive paths**: `backend/.env`, `DEV_LOGINS.md`, and `backend/uploads/` verified ignored via `git check-ignore`.
- [x] **Log & Sentry scrubbing (`backend/app/core/sentry.py`, `backend/app/core/logging.py`)**: `scrub_sentry_event` redacts `authorization`, `cookie`, `set-cookie`, `x-csrf-token`, `x-razorpay-signature`, and recursively redacts `phone`, `email`, `otp`, `pin`, `password`, `secret`, `token`, `csrf` fields.
- [x] **Dev-only routes & credentials (`backend/app/core/config.py`, `backend/app/main.py`, `backend/app/api/v1/dev.py`)**:
  - `DEV_STAFF_PASSWORD` and `DEV_STAFF_PIN` raise `ValueError` at startup if set when `APP_ENV=production`.
  - `/api/v1/dev/*` router is only mounted when `APP_ENV=development` and is blocked with `404` for non-local `Host` / `X-Forwarded-Host` headers (e.g., ngrok tunnels) via `_is_local_host_request`.

## 5. Rate Limiting & Dependency Audits
- [x] **Rate limits (`backend/app/core/rate_limit.py`, `customer_auth.py`)**: Per-session (authenticated) and per-IP (anonymous) limits across `auth`, `checkout`, `public`, `staff`, and `default` classes, plus strict per-phone OTP and checkout abuse caps.
- [x] **Backend security audit (`npm.cmd run backend:security`)**: `bandit -r app -ll -q` (0 issues) and `pip-audit` (`No known vulnerabilities found`).
- [x] **Frontend audit (`npm.cmd audit --omit=dev`)**: `0 vulnerabilities`.
