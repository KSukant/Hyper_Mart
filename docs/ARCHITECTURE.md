# Backend Architecture (`docs/ARCHITECTURE.md`)

## 1. Repository & `backend/` Structure

```
backend/
  Dockerfile
  pyproject.toml
  .env.example
  alembic.ini
  app/
    main.py                 # FastAPI app, lifespan (DB/Redis pools, Sentry), router mounts
    core/
      config.py             # Pydantic BaseSettings (env vars, CORS, feature flags)
      security.py           # Argon2 hashing, HMAC helpers, CSRF & token generation
      logging.py            # Structured JSON logging (PII/OTP/code redaction)
      errors.py             # Exception handlers mapping to ApiResult { ok: false, error }
    db/
      session.py            # Async SQLAlchemy engine + async_sessionmaker
      base.py               # DeclarativeBase + common UUID/timestamp mixins
    models/                 # SQLAlchemy 2.0 ORM models per domain
    schemas/                # Pydantic v2 request/response DTOs (paise integers)
    api/v1/                 # FastAPI routers (health.py, router.py + module routers)
    services/               # Business rules, state-machine enforcement, atomic transitions
    repositories/           # SQL queries, FOR UPDATE locks, id_counters, audit writers
    auth/                   # Cookie session resolution, OTP, TOTP (pyotp), permission dependencies
    jobs/                   # ARQ WorkerSettings + scheduled/queued tasks
    integrations/           # razorpay.py, msg91.py, resend.py, storage.py (R2/S3)
    seed/                   # Loaders for seed/master-data.json and seed/sample-orders.json
  migrations/               # Alembic async migrations matching DATA_MODEL.md order
  tests/                    # pytest + pytest-asyncio integration & security tests
```

---

## 2. Protected Endpoint Request Pipeline

Every authenticated mutation follows a single strict flow:
1. **Cookie Extraction:** Read `hm_cust_sid` or `hm_staff_sid` HttpOnly cookie + CSRF header (`X-CSRF-Token` verified for unsafe methods).
2. **Actor Resolution:** Look up session in Redis cache → fallback to PostgreSQL (`expires_at > NOW()`, `revoked_at IS NULL`, `staff.active = true`).
3. **Permission Check:** FastAPI `Depends(require_permission("..."))` checks role permissions (`docs/PERMISSIONS.md`); returns `403 FORBIDDEN` if denied.
4. **Schema Validation:** Pydantic v2 validates body/query params; returns `422 VALIDATION_ERROR` on invalid types/bounds.
5. **Scope & Ownership Check:** Service verifies `order.customer_id == actor.id`, `task.assigned_to == actor.id`, or `warehouse_id == actor.warehouse_id`.
6. **Single Database Transaction:** Service opens `async with session.begin()`: locks affected rows (`SELECT ... FOR UPDATE`), validates `ALLOWED_*_TRANSITIONS`, applies state + stock/ledger updates, appends `order_status_history` + `audit_log`, inserts `notifications`.
7. **Commit & Event Fan-Out:** After transaction commits cleanly, publish SSE invalidation events to Redis Pub/Sub. Browsers receive them over `/api/v1/events/customer` (customers) and `/api/v1/events/staff` (staff); each stream only sends the events that the signed-in customer or staff member may see. Then return `{ ok: true, data }`.

---

## 3. Frontend Connectivity, CORS & CSRF

- **Local Development:** Vite (`:3000` / `:3001`) proxies `/api/*` → `http://localhost:8000` (see `vite.config.ts`). The frontend is API-only (no local/demo data mode). Same-origin proxy lets cookies work cleanly without cross-site warnings.
- **Production:** Host frontend (`hypermart.in`) and backend under the same root domain (`hypermart.in/api` or `api.hypermart.in` with `Domain=.hypermart.in; Secure; HttpOnly; SameSite=Lax`).
- **CORS & CSRF:** Explicit `CORS_ORIGINS` allowlist with `allow_credentials=True`; state-changing endpoints validate a double-submit `X-CSRF-Token` header on cookie-authenticated requests.

---

## 4. Local Development Setup

### `docker-compose.yml` Services
- `postgres`: `postgres:16-alpine` on host `127.0.0.1:5433` → container `5432` (`hypermart` DB).
- `redis`: `redis:7-alpine` on port `6379`.

### Developer Commands
```bash
docker compose up -d
alembic upgrade head
python -m app.seed.load_master
uvicorn app.main:app --reload --port 8000
arq app.jobs.worker.WorkerSettings
```

### `backend/.env.example` (Variable Names Only)
`ENVIRONMENT`, `DATABASE_URL`, `REDIS_URL`, `SECRET_KEY`, `CORS_ORIGINS`, `ENABLE_SAMPLE_ENDPOINTS`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `RESEND_API_KEY`, `STORAGE_BACKEND`, `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL`, `SENTRY_DSN`.

---

## 5. Environments & Background Jobs (ARQ)

- **Environments:** Separate `development`, `staging`, and `production` databases, Redis instances, Razorpay test/live keys, MSG91/Resend sandboxes, private R2 buckets, and Sentry environments. `ENABLE_SAMPLE_ENDPOINTS=false` is enforced in `production`.
- **ARQ Jobs (`app/jobs/`):**
  1. `expire_unpaid_reservations` (every 1m): releases `reserved -> available` for `placed` orders older than 15 minutes.
  2. `cleanup_expired_auth` (hourly): purges expired `otp_codes` and `sessions`.
  3. `send_notification_async` (enqueued): dispatches MSG91 SMS / Resend email with retry backoff.
  4. `reconcile_razorpay_settlements` (daily): cross-checks Razorpay captures/refunds against `payments` & `refunds`.
  5. `generate_daily_reports` (daily): builds finance/operations summaries.

---

## 6. Python Packages (Versions Pinned at Phase 1 Install)

| Package | Purpose |
|---|---|
| `fastapi` | Typed async REST API framework & OpenAPI schema |
| `uvicorn[standard]` | ASGI HTTP server |
| `pydantic`, `pydantic-settings` | Request/response validation & typed env configuration |
| `sqlalchemy[asyncio]`, `asyncpg` | Async ORM & high-performance PostgreSQL driver |
| `alembic` | Deterministic schema migrations |
| `redis`, `arq` | Rate limiting, SSE Pub/Sub, caching, and async job worker |
| `pwdlib[argon2]` | Password, PIN, OTP, and delivery-code Argon2 hashing |
| `pyotp` | TOTP 2FA secret provisioning & verification for Tier 1/2 staff |
| `httpx` | Async HTTP client for MSG91, Resend, and tests |
| `razorpay` | Razorpay order creation & HMAC signature verification |
| `boto3` | Private S3/R2 signed upload & download URLs |
| `sentry-sdk[fastapi]` | Production exception & performance monitoring |
| `python-multipart` | Multipart file upload parsing |
| `pytest`, `pytest-asyncio`, `ruff`, `mypy` | Automated testing, linting, and strict static type checking |

---

## 7. Frontend Store Cutover (API-only)

Local/demo mode was removed in Phase 9C; the app is API-only.

Once the backend is live (`Phase 9`):
- `useHm` (`src/store/hm.ts`) does not persist transaction data to `localStorage` (the persisted slice is empty) and acts as a reactive in-memory cache populated by `GET /api/v1/*` and updated on mutation responses.
- Realtime refresh uses server-sent events: customer pages open `EventSource('/api/v1/events/customer')` (`src/lib/api/notifications.ts`) and staff pages open `EventSource('/api/v1/events/staff')` (`src/lib/api/staffSync.ts`). The cross-tab `BroadcastChannel` (`hypermart-unified-sync`) is still used: after a change, the other tabs of the same browser are told to refetch from the API.

---

## 8. Phase-by-Phase Build Order (Phases 1–12)

1. **Setup:** `backend/` scaffold, Docker Postgres/Redis, config, logging, healthcheck.
2. **Database + Seed:** Alembic migrations (`DATA_MODEL.md`), seed importer for `seed/master-data.json`.
3. **Authentication:** Customer MSG91 OTP, Staff 3-tier login + `pyotp` 2FA, Redis/Postgres sessions + CSRF.
4. **Permissions:** RBAC middleware (`PERMISSIONS.md`), PII masking, audit helper.
5. **Business Modules (in order):** Catalogue → Locations → Inventory → Pricing/GST → Cart → Checkout → *(Phase 6: Razorpay)* → Orders/Operations → Fulfilment → Wallet/Credits → Delivery → COD → Returns → Support → Finance → Admin (sample replay endpoints).
6. **Razorpay:** Order creation, verify signature, idempotent webhook handler.
7. **Notifications & ARQ Jobs:** Reservation expiry, MSG91/Resend queues, reconciliation cron.
8. **Security Hardening:** Rate limits, security headers, upload validation, threat-model test verification.
9. **Frontend Switch-Over:** Point `src/lib/api/*.ts` at the API only (local/demo mode removed in Phase 9C) + SSE subscription.
10. **Testing:** Full pytest suite + Playwright E2E against live FastAPI + Postgres.
11. **Deployment:** Container build, India-region Postgres/Redis/API, Vercel SPA deploy.
12. **Handover:** Runbooks, CA tax/PIN finalization, monitoring alerts.

## Phase 7 Outbox, Realtime SSE & Scheduled Jobs

- **Transactional Outbox (`notification_outbox`):** Business mutations call `enqueue_event(...)` inside the same database transaction. In-app notifications are persisted cleanly (`notifications`), while SMS (`MSG91`) and Email (`Resend`) are dispatched by the ARQ worker (`dispatch_notification_outbox`) with exponential backoff, quiet hours (`22:00`–`07:00` IST for non-urgent customer messages), per-recipient rate limits, and `dedupe_key` idempotency.
- **Realtime SSE (`/api/v1/events/customer`, `/api/v1/events/staff`):** Services publish minimal PII-free event payloads (`event`, `orderCode`, `warehouseCode`, `targetRole`, `customerCode`) to Redis pub/sub (`hm:events`). SSE endpoints filter every message against the logged-in actor's ownership/role/warehouse scope, cap at 3 concurrent streams per session, and emit 25s heartbeats (proxied cleanly via Vite `/api`).
- **Scheduled Jobs & Locks (`job_runs`):** Every ARQ cron job acquires a Redis distributed lock (`hm:job:lock:<name>`) and records start/finish/status/result in `job_runs` (surfaced in the admin outbox monitor).
