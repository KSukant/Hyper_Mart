# HyperMart Backend Security Review (`docs/SECURITY_REVIEW.md`)

## 1. Scope & Summary
Security hardening and review of the HyperMart FastAPI + PostgreSQL + Redis backend (`backend/`) prior to Phase 9 frontend switch-over.

## 2. Controls Verified
- **Rate Limiting & Abuse Caps (`app/core/rate_limit.py`):** Redis-backed global rate limiter (`auth: 30/min`, `checkout/payments: 20/min`, `public: 120/min`, `staff: 240/min`, `default: 120/min`) returning `429 RATE_LIMITED` + `Retry-After`; daily OTP caps (`10/phone/day`, `40/IP/day`); checkout cap (`6/customer/min`); return cap (`10/customer/day`); `X-Forwarded-For` trusted only from `TRUSTED_PROXY_IPS`.
- **Request & Input Safety (`app/core/request_limits.py`, `app/schemas/common.py`, `app/core/upload_validator.py`):** `1 MB` max JSON body (`413 PAYLOAD_TOO_LARGE`), max JSON depth `20` & array len `500` (`422`), `StrictRequestModel` (`extra="forbid"`) on all 22 request-schema modules, magic-byte image validator (`JPEG`/`PNG`/`WebP`, `5 MB` cap, UUID keys), parameterized SQL/ORM queries.
- **Headers, CORS & Docs (`app/main.py`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, `Content-Security-Policy`, `Server: HyperMart`, `Strict-Transport-Security` (prod only), explicit `CORS_ALLOWED_ORIGINS`, `/docs` & `/openapi.json` disabled in production.
- **Auth, Sessions & SSE (`app/auth/csrf.py`, `app/api/v1/auth.py`, `app/api/v1/events.py`):** Double-submit CSRF + `Origin`/`Referer` check (`403 ORIGIN_MISMATCH`), `POST /api/v1/auth/logout-all`, session revocation on staff deactivation or role change, TOTP replay guard (`totp_last_used_step`), SSE per-session (`3`) & per-IP (`10`) caps.
- **Secrets & Data Protection (`app/core/config.py`, `app/core/security.py`, `app/core/logging.py`):** Production startup guards (weak DB passwords, `DEBUG`, `DEV_SKIP_TOTP`, dev/mock modes, wildcard CORS), `MultiFernet` key rotation (`EXTRA_TOTP_DECRYPTION_KEYS`), log scrubbing for phones/emails/secrets, append-only DB triggers & least-privilege `hypermart_app` role.

## 3. Scan Results
- **`pip-audit`:** `0` vulnerabilities (removed unused `orjson 3.13.0` which had 4 upstream advisories without a fix release).
- **`bandit -r app -ll -q`:** `0` High/Medium findings (`# nosec B608` annotated on 3 internal hardcoded table-name loops in `load_master.py` and `samples_service.py`).
- **`npm audit --omit=dev`:** `0` vulnerabilities.
- **Secret scan (`git ls-files` + pattern grep):** `backend/.env` is git-ignored; `0` real secrets in working tree or git history.

## 4. Remaining Risks & Deployment Checklist
| Severity | Risk / Gap | Recommended Action at Deployment (Phase 11) |
| :--- | :--- | :--- |
| Medium | Local dev runs over HTTP (`http://127.0.0.1:8000`) | Terminate TLS/HTTPS at reverse proxy / platform edge so `Secure` cookies and `HSTS` are enforced. |
| Medium | `TRUSTED_PROXY_IPS` defaults to `[]` | Set `TRUSTED_PROXY_IPS` to the exact load-balancer/reverse-proxy IPs in staging/production. |
| Low | In-app SSE stream counter uses Redis TTL (`3600s`) | Monitor Redis memory/connections; ensure clean proxy keep-alive timeouts (`> 30s`). |
| Info | Live external keys not yet provisioned | Set production `RAZORPAY_*`, `MSG91_*`, `RESEND_API_KEY`, `SENTRY_DSN`, and Neon PITR backups before go-live. |
| Info | Local ngrok tunnel for Razorpay webhooks | `/api/v1/dev/*` and `/api/v1/admin/samples/*` enforce local-only `Host`/`X-Forwarded-Host` (`404` via tunnel); `DEV_STAFF_*` forbidden in production. |
