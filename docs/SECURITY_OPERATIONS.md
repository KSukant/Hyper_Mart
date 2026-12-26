# HyperMart Security Operations (`docs/SECURITY_OPERATIONS.md`)

## 1. Secret Management
- **Local Development:** Stored in git-ignored `backend/.env` (never committed; `backend/.env.example` holds placeholder names only).
- **Staging / Production:** Injected via the hosting platform's secret manager (never stored in repository files or Docker images).
- **Startup Guards (`app/core/config.py`):** Production startup refuses weak/default `SESSION_SECRET`, `OTP_HMAC_SECRET`, `TOTP_ENCRYPTION_KEY`, default DB passwords, `LOG_LEVEL=DEBUG`, `DEV_SKIP_TOTP=true`, `ENABLE_SAMPLE_ENDPOINTS=true`, `OTP_DELIVERY_MODE=dev_inbox`, `EMAIL_DELIVERY_MODE=dev_outbox`, `PAYMENT_MODE=mock`, a `RAZORPAY_KEY_ID` that is not a live key (`rzp_live_...`), or wildcard CORS (`*`). A production web build also fails when `VITE_DEV_PAYMENT_SIM` is set (`vite.config.ts`).

## 2. Encryption Key Rotation (`MultiFernet`)
1. Generate a new Fernet key (`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`).
2. Move the previous `TOTP_ENCRYPTION_KEY` into `EXTRA_TOTP_DECRYPTION_KEYS` (`["<old_key>"]`) and set `TOTP_ENCRYPTION_KEY=<new_key>`.
3. Deploy: new TOTP secrets and delivery codes encrypt with `<new_key>`, while `decrypt_secret(..., extra_keys=...)` continues decrypting existing ciphertexts using `<old_key>`.
4. Once all active records are re-encrypted (or rotated), remove `<old_key>` from `EXTRA_TOTP_DECRYPTION_KEYS`.

## 3. Backups & Data Retention
- **Database Backups:** Managed PostgreSQL (Neon, India/Mumbai region) with automated daily snapshots + Point-in-Time Recovery (PITR). Test restore quarterly into an isolated staging DB.
- **Automated Retention (`cleanup_expired_records` daily at 02:30 IST):**
  - Expired `sessions` and `otp_codes`: purged immediately after expiry.
  - `idempotency_keys`: purged 24 hours after expiry.
  - Read `notifications`: purged after `90` days.
  - Processed `webhook_events`: purged after `30` days.
  - `audit_log`, `stock_movements`, `order_status_history`, `wallet_ledger`: append-only (protected by PostgreSQL triggers and least-privilege `hypermart_app` role).

## 4. Incident Response Runbook
1. **Compromised Staff Account:** Deactivate staff via `PATCH /api/v1/admin/staff/{employee_id}` (`active=false`) or `POST /api/v1/auth/logout-all` — all active sessions revoke immediately.
2. **Leaked Secret / Key:** Rotate the compromised key (`SESSION_SECRET`, `OTP_HMAC_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, or `TOTP_ENCRYPTION_KEY` via `MultiFernet`), redeploy, and review `audit_log`.
3. **Suspected Abuse / Flood:** Inspect Redis rate-limit counters (`hm:rl:*`, `hm:abuse:*`) and outbox monitor (`GET /api/v1/admin/notifications/outbox`); tighten `RATE_LIMIT_*` env settings if needed.
