# HyperMart Backend (`backend/`)

Python 3.12+ / FastAPI / PostgreSQL 16 / Redis 7 / ARQ backend for HyperMart.

## Prerequisites
- **Python 3.12+** (`python --version`, added to PATH)
- **Docker Desktop** running (`docker info`)

## First-Time Setup (Windows PowerShell)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\pip.exe install -e ".[dev]"
Copy-Item .env.example .env
cd ..
docker compose up -d
cd backend
.\.venv\Scripts\python.exe -m alembic upgrade head
cd ..
npm run backend:seed
npm run backend:seed:verify
```

> **Note:** On Windows, if `.\.venv\Scripts\Activate.ps1` is blocked by PowerShell execution policy, invoke executables directly via `.\.venv\Scripts\python.exe -m ...` or allow local scripts for the current session: `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`.

## Database Reset & GUI Inspection
- **Reset local database:**
  ```powershell
  docker compose exec postgres psql -U hypermart -d postgres -c "DROP DATABASE IF EXISTS hypermart WITH (FORCE); CREATE DATABASE hypermart OWNER hypermart;"
  npm run backend:migrate
  npm run backend:seed
  npm run backend:seed:verify
  ```
- **Inspect with pgAdmin or DBeaver:**
  - Host: `127.0.0.1` · Port: `5433` · Database: `hypermart` · Username/Password: read `DATABASE_URL` or `MIGRATION_DATABASE_URL` in `backend/.env` *(never commit credentials)*.

## Daily Commands (PowerShell)
- **Start PostgreSQL & Redis:** `docker compose up -d` (from repo root, or `npm run backend:db`)
- **Run API server (`:8000`):** `cd backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000` (or `npm run backend:dev`)
- **Run ARQ background worker:** `cd backend; .\.venv\Scripts\python.exe -m arq app.jobs.worker.WorkerSettings`
- **Run migrations:** `npm run backend:migrate`
- **Load & verify master data:** `npm run backend:seed` and `npm run backend:seed:verify`
  *(Note: Sample orders from `seed/sample-orders.json` are loaded after Phase 5 via the samples endpoint, never directly in Phase 2.)*
- **Verify RBAC permission matrix:** `npm run backend:seed:verify-permissions` (compares PostgreSQL `roles`, `permissions`, and `role_permissions` against `app/auth/permission_matrix.py`)
- **Inspect or update staff permissions (Super Admin):**
  - Check effective permissions: `GET /api/v1/admin/staff/{employeeId}/effective-permissions`
  - Update role grants safely (enforces locked rules, audits, notifies): `PUT /api/v1/admin/rbac/roles/{role}/grants`
- **Seed development staff credentials (`APP_ENV=development` only):** `npm run backend:seed:dev-auth`
- **Reset local dev database from zero (`APP_ENV=development` only, requires `--yes`):** `npm.cmd run backend:db:reset-dev -- --yes`
- **Dev OTP inbox (`APP_ENV=development` only):** `GET http://localhost:8000/api/v1/dev/otp-inbox?phone=9876543210`
- **Run ARQ background worker (reservation expiry every minute):** `npm run backend:worker`
- **Run tests:** `npm run backend:test`
- **Lint, format check & type check:**
  ```powershell
  cd backend
  .\.venv\Scripts\ruff.exe check .
  .\.venv\Scripts\ruff.exe format --check .
  .\.venv\Scripts\mypy.exe app
  ```

## Useful URLs
- **Swagger / OpenAPI Docs:** http://localhost:8000/docs
  - Try `GET /api/v1/catalogue/products?department=food&limit=5` (no auth required)
  - Try `GET /api/v1/locations/check?pincode=641004` (serviceability + IST slots)
  - Try `POST /api/v1/pricing/quote` with `{ "lines": [{ "skuCode": "HM-PFOOD001-DEF", "qty": 2 }], "pincode": "641004" }` (fetch `GET /api/v1/auth/csrf` first and send `X-CSRF-Token`)
- **Liveness Health:** http://localhost:8000/api/v1/health
- **Readiness Health (DB + Redis):** http://localhost:8000/api/v1/health/ready
- **Vite Proxy Health (with `npm run dev`):** http://localhost:3001/api/v1/health

## Troubleshooting
- **Docker not running:** Open Docker Desktop and wait until `docker info` succeeds.
- **Port `5432` already in use:** `docker-compose.yml` binds PostgreSQL to `127.0.0.1:5433` cleanly.
- **Port `8000` or `6379` busy:** Adjust host port binding or pass `--port <free>` to `uvicorn`.

## Switching to Razorpay TEST Mode (Optional)
By default `PAYMENT_MODE=mock` is active, so local development and tests run without Razorpay keys. To test against Razorpay's sandbox:
1. Create a Razorpay Test Mode account and add your keys to `backend/.env` (never commit them):
   - `PAYMENT_MODE=razorpay`
   - `RAZORPAY_KEY_ID=rzp_test_...`
   - `RAZORPAY_KEY_SECRET=...`
   - `RAZORPAY_WEBHOOK_SECRET=...`
2. Use Razorpay's official test cards / test UPI IDs (`success@razorpay`, `failure@razorpay`) from the Razorpay Test Payments documentation.
3. For real webhooks to reach `http://127.0.0.1:8000/api/v1/payments/webhooks/razorpay`, expose your local port via a tunnel (e.g. ngrok/Cloudflare Tunnel) and configure that URL in the Razorpay Dashboard.

## Walking an Order Through Phase 5C in `/docs`
1. Place a COD order (or online + `POST /api/v1/payments/verify`) as a customer.
2. Log in as Operations (`OPS-301`) -> `POST /api/v1/operations/orders/{orderCode}/release` -> creates `PCK-0001`.
3. Log in as Warehouse Manager (`WH-401`) -> `POST /api/v1/fulfilment/picking/{taskCode}/assign` (`WH-411`).
4. Log in as Picker (`WH-411`) -> `start` -> `scan` -> optional `weight`/`shortage` -> `complete` (`PAK-0001`).
5. Assign Packer (`WH-421`) -> `start` -> `packages` -> `label` -> `complete` (`QC-0001`, order `qc_pending`).
6. Assign QC (`WH-431`) -> `POST /api/v1/fulfilment/qc/{qcCode}/decide` (`decision: "pass"`) -> order `ready_for_dispatch` with `INV-...`.

7. Assign partner (`OPS-301`) -> `POST /api/v1/delivery/orders/{orderCode}/assign` -> `POST /api/v1/delivery/orders/{orderCode}/handover` (`WH-401`) -> partner `DL-501` starts & completes with customer's 4-digit `deliveryCode` -> COD `POST /api/v1/cod/deposits` -> `FIN-202` verify -> `FIN-201` settle.

8. **Return to Refund Release (Phase 5E):** Customer `POST /api/v1/returns` -> Support `SUP-102` `POST /api/v1/returns/{retCode}/decide` (`approve`) -> Ops `OPS-301` `assign-pickup` (`DL-501`) -> Partner `DL-501` `pickup` (`collected`) & `handover-warehouse` -> QC `WH-431` `inspect` (`good` -> restocks + creates `REF-...`) -> Finance Exec `FIN-202` `prepare` -> Finance Manager `FIN-201` `decide` (`approve`) & `release`.

9. **Sample Orders & Finance Reports (Phase 5F):** Log in as Super Admin (`ADM-001`) -> `POST /api/v1/admin/samples/reset-and-load` (replays S1–S5 through real services; disabled in production) -> `GET /api/v1/admin/samples/verify` (or `npm.cmd run backend:seed:verify-samples`) -> read `GET /api/v1/reports/{sales,gst,payments,refunds,cod,dashboard}` (add `?format=csv` for CSV downloads) and `GET /api/v1/orders/{orderCode}/invoice`.

## Running the Worker, Dev SMS/Email & SSE Streams (Phase 7)
1. Start the ARQ background worker in a separate terminal: `npm.cmd run backend:worker`.
2. In development (`OTP_DELIVERY_MODE=dev_inbox`, `EMAIL_DELIVERY_MODE=dev_outbox`), inspect queued/sent messages via `GET /api/v1/dev/sms-inbox` and `GET /api/v1/dev/email-outbox` (both return `404` in production).
3. Monitor outbox counts, dead-letter retries, and `job_runs` health as Super Admin at `GET /api/v1/admin/notifications/outbox`.
4. Watch live events while walking an order: connect with an authenticated session cookie to `GET /api/v1/events/customer` or `GET /api/v1/events/staff` (`curl.exe -N -b cookies.txt http://127.0.0.1:8000/api/v1/events/staff`).

## Security Scans (Phase 8)
- Run backend SAST + dependency vulnerability scans: `npm.cmd run backend:security` (`bandit -r app -ll -q` and `pip-audit`).
- Key rotation & incident runbook: see [docs/SECURITY_OPERATIONS.md](../docs/SECURITY_OPERATIONS.md) and [docs/SECURITY_REVIEW.md](../docs/SECURITY_REVIEW.md).
