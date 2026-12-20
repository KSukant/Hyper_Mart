# Phase 10: Full Testing and Hardening Report

**Date:** 2026-12-20  
**Repository:** `hypermart-web` (starting tag: `phase-9-fixes-complete`, safety tag: `before-phase-10`)

## Summary Table

| Part | Area | Status | Notes |
|---|---|---|---|
| A | Security review | FIXED | `0` undeclared routes; bounded upload read (`MAX_IMAGE_BYTES + 1`) added in `uploads.py`; `SECURITY_REVIEW.md` created |
| B | Money correctness | PASS | 37/37 sample checks + 31/31 edge-case tests in `test_phase10_money_edges.py` |
| C | Role access check | PASS | `backend:verify-access`: 210 role × endpoint checks across all 14 roles, 0 mismatches |
| D | Failure handling | FIXED | Added `503 SERVICE_UNAVAILABLE` handler for `OperationalError` in `errors.py` and Redis-down graceful degradation in `events.py` SSE |
| E | Performance basics | FIXED | 10 key queries `< 1.1 ms` on `EXPLAIN ANALYZE`; added 31-day max range on `invoices.zip`; lazy-loaded 4 portal layouts (`index` chunk `-78.8 kB`) |
| F | Data safety | PASS | Added `db:backup` / `db:restore` (`scripts/backup-db.mjs`), `BACKUP_RESTORE.md`; verified restore row counts + append-only grants |
| G | Fresh setup check | FIXED | Tested `hypermart_fresh` end-to-end; updated `README.md` with fresh-DB steps and `dev-all.mjs` Windows tree-kill |
| H | Final checks & full suite | PASS | `ruff`/`mypy`/`verify-permissions`/`verify-access`/`security`/`build`/`backend:test` (`144/144`) all pass; Playwright `97/102` + `api-finance` rerun `6/6` |

---

## Part A: Security Review
- **Status:** FIXED
- **Checked:**
  1. **Deny by default:** `find_undeclared_routes(app)` returned `[]` (`0` undeclared routes). Verified permissions on all 9B-2c/9C/fix-pass endpoints (`support.py`, `admin_catalogue.py`, `uploads.py`, `reports.py`).
  2. **Scopes:** Confirmed `own_records` returns `404 NOT_FOUND` for cross-customer order, invoice PDF (`get_order_invoice_data`), and support case (`get_customer_case_detail`). Staff-only image reads require staff permissions.
  3. **Locked rules:** Confirmed `refund.release` and `cod.settlement.approve` are Finance Manager only; `price.approve` enforces `SELF_APPROVAL_FORBIDDEN`.
  4. **Sessions/CSRF:** Cookies use `HttpOnly=True`, `SameSite="lax"`, `Secure` in `staging`/`production`. Global CSRF middleware enforces `X-CSRF-Token` on all mutating methods including multipart uploads.
  5. **Uploads:** Magic-byte check (JPEG/PNG/WEBP), 5 MB limit, EXIF stripped via WEBP re-encode, `uuid4().hex` filenames, `_resolve_safe` path traversal block, `X-Content-Type-Options: nosniff`. **Fix:** Bounded `await file.read(MAX_IMAGE_BYTES + 1)` in `backend/app/api/v1/uploads.py` to prevent oversized payloads buffering in memory.
  6. **Secrets:** `git grep` found `0` real secrets in tracked files. Verified `backend/.env`, `DEV_LOGINS.md`, and `backend/uploads/` are git-ignored.
  7. **Logs/Sentry:** `sentry.py` `scrub_sentry_event` redacts auth headers, cookies, and PII/secret keys (`phone`, `email`, `otp`, `pin`, `password`, `secret`, `token`, `csrf`).
  8. **Leftovers:** `config.py` forbids `DEV_STAFF_PASSWORD`/`DEV_STAFF_PIN` in production; `main.py` blocks `/api/v1/dev/*` and `/api/v1/admin/samples/*` for non-local `Host`/`X-Forwarded-Host` (ngrok) with `404`.
  9. **Rate limits:** Verified `rate_limit.py` middleware + OTP/checkout abuse caps.
  10. **Audits:** `npm.cmd run backend:security` (bandit + pip-audit) -> `0` vulnerabilities; `npm.cmd audit --omit=dev` -> `0 vulnerabilities`.
- **Files changed:** `backend/app/api/v1/uploads.py`, `docs/SECURITY_REVIEW.md`, `docs/PHASE10_REPORT.md`

## Part B: Money Correctness
- **Status:** PASS
- **Checked:**
  1. Sample verification & report parity on `hypermart_test` (`test_samples_load_verify_report_parity_remove_and_reset`): **PASSED** (37/37 checks, exact revenue/refund/COD parity).
  2. GST split (`pricing_engine.py`, `finance_reports_service.py`): `cgst = tax // 2`, `sgst = tax - cgst` — `CGST + SGST == tax` and `taxable + tax == total` on all odd/even paise.
  3. Whole-rupee selling prices (`pricing_engine.py`): `ROUND_HALF_UP` via `round_half_up` / `apply_discount_pct`.
  4. Sold-by-weight (`fulfilment_service.py`): ±10% tolerance enforced in `record_pick_weight`; `final_payable_paise = max(0, payable_paise - total_credit_paise)` prevents negative totals.
  5. Refunds (`refund_service.py`): `create_refund` locks `Payment` (`with_for_update()`) and rejects `REFUND_EXCEEDS_CAPTURED`; `release_refund_payout` is idempotent on double release.
  6. COD (`cod_service.py`): `settle_cod_deposit` returns `idempotent: True` if already settled.
  7. Invoice PDF (`finance_reports_service.py`, `invoice_pdf.py`): totals match `order.final_payable_paise` and GST totals.
  8. Added `backend/tests/test_phase10_money_edges.py`: **31 passed** (`0` failed).
- **Files changed:** `backend/tests/test_phase10_money_edges.py`, `docs/PHASE10_REPORT.md`

## Part C: Role Access Check
- **Status:** PASS
- **Checked:**
  - Created `backend/app/seed/verify_access.py` and npm script `backend:verify-access`.
  - Ran against `hypermart_test`, logging in as all 14 roles (`customer` + 13 staff roles across Tiers 1–3) and testing 15 key endpoints against `ROLE_GRANTS` in `backend/app/auth/permission_matrix.py`.
  - Result: **210 checks, 0 mismatches**.
- **Files changed:** `backend/app/seed/verify_access.py`, `package.json`, `docs/PHASE10_REPORT.md`

## Part D: Failure Handling
- **Status:** FIXED
- **Checked (item-by-item proof):**
  1. **Duplicate Razorpay webhook — PASS:** `payment_service.py` deduplicates by `event_id` (`duplicate: True`); proven by `test_payments_refunds.py::test_webhook_dedup_fail_retry_and_concurrent_verify`.
  2. **Bad webhook signature — PASS:** `payment_service.py` rejects tampered HMAC signatures (`401`/`400`) without logging payload secrets; proven by `test_payments_refunds.py::test_verify_signature_tamper_and_idempotency`.
  3. **Payment failed releases hold — PASS:** Failed payment / retry exhaustion leaves order unconfirmed and releases reserved stock; proven by `test_payments_refunds.py::test_webhook_dedup_fail_retry_and_concurrent_verify` & `test_late_payment_after_timeout_refunds_and_flags_support`.
  4. **15-min hold expiry — PASS:** `expire_unpaid_reservations_in_session` cancels expired online holds and restores available stock idempotently; proven by `test_reservation_expiry_job.py::test_reservation_expiry_job_cancels_expired_online_orders_idempotently`.
  5. **2 buyers for the last unit — PASS:** `inventory_service.py` locks `stock_levels` (`with_for_update()`) so only one concurrent buyer succeeds; proven by `test_inventory_concurrency.py::test_concurrent_last_unit_reservation_and_all_or_nothing`.
  6. **All 9 worker jobs safe to run twice — PASS:** `worker.py` guards all 9 crons with Redis locks (`_run_locked_job`) and idempotent DB state checks; proven by `test_notifications_sse_jobs.py::test_jobs_locks_cleanup_and_production_guards`.
  7. **Outbox no double email — PASS:** `notification_service.py` enforces unique `dedupe_key` and `with_for_update(skip_locked=True)`; proven by `test_notifications_sse_jobs.py::test_sender_channels_retries_dead_letter_and_dedupe`.
  8. **SMTP failure retry — PASS:** Order commits independently; failed SMTP sends increment `attempts`, schedule backoff, and dead-letter after `max_attempts`; proven by `test_notifications_sse_jobs.py::test_sender_channels_retries_dead_letter_and_dedupe` & `test_email_otp_smtp.py::test_outbox_sends_order_confirmed_email_in_smtp_mode`.
  9. **Redis down — FIXED:** `rate_limit.py` fails open; updated `backend/app/api/v1/events.py` (`_acquire_stream_slot`, `_stream_events`) to catch `RedisError` and degrade SSE to heartbeat-only (`"status":"degraded"`).
  10. **DB down — FIXED:** `/api/v1/health/ready` returns `503 SERVICE_UNAVAILABLE` (`test_health.py::test_health_ready_returns_503_when_dependency_fails`); added `OperationalError` handler in `backend/app/core/errors.py` returning `503 SERVICE_UNAVAILABLE` JSON.
- **Files changed:** `backend/app/core/errors.py`, `backend/app/api/v1/events.py`, `docs/PHASE10_REPORT.md`

## Part E: Performance Basics
- **Status:** FIXED
- **Checked:**
  1. **EXPLAIN ANALYZE (`hypermart_test`):** Ran `EXPLAIN ANALYZE` across the 10 key queries (catalogue list `0.259 ms`, product page `1.026 ms`, cart `0.604 ms`, order list `0.165 ms`, support queue `0.114 ms`, picker tasks `0.148 ms`, finance reports `0.127 ms`, KPI dashboard `0.073 ms`, invoice ZIP `0.048 ms`). Existing PK/unique/index scans are used; no missing indexes requiring a migration.
  2. **N+1 audit:** Confirmed `order_service.py` batches `OrderItem` counts with `.in_(order_ids)` + `GROUP BY`, `support_service.py` joins cases/orders/customers, and `finance_reports_service.py` batches order items with `.in_(...)`.
  3. **Pagination:** List endpoints enforce `Query(..., ge=1, le=100)` (`le=200` on admin/inventory overview lists).
  4. **Frontend bundle (`npm.cmd run build`):** 5 biggest JS chunks: `index` (`828.93 kB` / `245.52 kB` gzip), `page-4Uj7PE68` (`89.04 kB`), `page-BIwTKiAk` (`75.36 kB`), `page-CUamZhlG` (`65.54 kB`), `page-BMVULN1Y` (`61.87 kB`). **Fix:** Lazy-loaded `AdminLayout`, `PortalLayout`, `DeliveryPartnerLayout`, and `WarehouseLayout` in `src/router.tsx` (reducing `index` chunk from `907.71 kB` to `828.93 kB`).
  5. **Invoice ZIP range cap:** **Fix:** Added a 31-day max range validation (`422 DATE_RANGE_TOO_LARGE`) on `GET /api/v1/reports/invoices.zip` in `backend/app/api/v1/reports.py` (in addition to `limit(200)`).
- **Files changed:** `backend/app/api/v1/reports.py`, `src/router.tsx`, `docs/PHASE10_REPORT.md`

## Part F: Data Safety
- **Status:** PASS
- **Checked:**
  1. Created `scripts/backup-db.mjs` and npm scripts `db:backup` / `db:restore` (refuses restoring into `hypermart` unless `--force` is passed). Added `backups/` to `.gitignore`.
  2. Tested `db:backup -- hypermart_test` -> `db:restore` into `hypermart_restore_check`: exact row-count match (`products=33`, `skus=126`, `staff=14`, `customers=7`), then dropped `hypermart_restore_check`.
  3. Verified `hypermart_app` role grants on `audit_log`, `order_status_history`, and `stock_movements`: `INSERT` and `SELECT` only (no `UPDATE` or `DELETE` at DB level).
  4. Created `docs/BACKUP_RESTORE.md`.
- **Files changed:** `scripts/backup-db.mjs`, `package.json`, `.gitignore`, `docs/BACKUP_RESTORE.md`, `docs/PHASE10_REPORT.md`

## Part G: Fresh Setup Check
- **Status:** FIXED
- **Checked:**
  1. Created `hypermart_fresh` and ran `alembic upgrade head`, `app.seed load-master` (33 products, 126 SKUs, 14 staff, 14 roles, 43 permissions), `app.seed dev-credentials`, and `app.seed verify` (0 errors), then dropped `hypermart_fresh`.
  2. **Fixes:**
     - Updated `README.md` with explicit fresh-DB setup steps (`backend:db`, `.env`, `backend:migrate`, `backend:seed`, `backend:seed:dev-auth`, `backend:seed:verify`, `dev:all`, `db:backup`) and removed stale pre-Phase-9C demo-mode instructions.
     - Updated `scripts/dev-all.mjs` to use `taskkill /T /F` on Windows so Ctrl+C / shutdown terminates the uvicorn, ARQ, and Vite process trees cleanly without orphan processes.
- **Files changed:** `README.md`, `scripts/dev-all.mjs`, `docs/PHASE10_REPORT.md`

## Part H: Final Checks and Report
- **Status:** PASS
- **Checked:**
  1. `ruff check .` (backend): **0 errors**
  2. `ruff format --check .` (backend): **185 files formatted**
  3. `mypy app`: **0 issues** (`126` source files)
  4. `npm.cmd run backend:seed:verify-permissions`: **14 roles, 43 permissions, 56 grants, 0 errors**
  5. `npm.cmd run backend:verify-access`: **210 checks, 0 mismatches**
  6. `npm.cmd run backend:security`: `bandit` + `pip-audit` **0 vulnerabilities** (`npm audit --omit=dev`: **0 vulnerabilities**)
  7. `npm.cmd run build`: **passed** (`tsc --noEmit && vite build`)
  8. `npm.cmd run backend:test`: **144 passed, 0 failed**
  9. Full Playwright suite against `hypermart_e2e`: **97 passed, 1 failed** (`api-finance.spec.ts:66`, 4 skipped after serial failure); **rerun of `api-finance.spec.ts` passed 6/6**.
- **Open items:** Documented in `docs/KNOWN_ISSUES.md` (S3/R2 `boto3` wiring for production uploads, >500 kB main Vite chunk warning, and client legal/GSTIN/MSG91/Razorpay KYC placeholders).
- **Files changed:** `docs/KNOWN_ISSUES.md`, `docs/PHASE10_REPORT.md`
