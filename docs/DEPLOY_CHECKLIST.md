# HyperMart — Deploy Checklist

Use this before the first live deploy and again before every later one. Do each step on a staging copy first, then on production.

- **Startup guard** = the backend refuses to start when `APP_ENV=production` and the setting is wrong (`backend/app/core/config.py`, see also `SECURITY_OPERATIONS.md` section 1). A guard is a safety net, not a replacement for checking.
- **(client)** = needs something from the business owner. **(dev)** = a developer task. **(blocker)** = go-live is not possible until it is done.
- Never put secrets in files, chat or Git. Production secrets go in the host's secret manager.

---

## 1. Payments (Razorpay)

- [ ] `APP_ENV=production` and `PAYMENT_MODE=razorpay`. Startup guard: production with `mock` is refused, and `razorpay` mode needs `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`.
- [ ] (client) Razorpay business KYC approved and live mode switched on in the dashboard.
- [ ] Live keys, not test keys: the key id starts with `rzp_live_`. Startup guard: in production a key id that does not start with `rzp_live_` (for example a `rzp_test_` key) is refused. The key secret and the webhook secret have no prefix, so check those by hand.
- [ ] Webhook registered in the Razorpay dashboard: `https://<production domain>/api/v1/payments/webhooks/razorpay`, with the same secret as `RAZORPAY_WEBHOOK_SECRET`.
- [ ] The production frontend is built **without** `VITE_DEV_PAYMENT_SIM` (that flag only exists for local development and the browser tests). Build guard: a normal `vite build` fails when the flag is set, and only the browser tests build with `--mode e2e`, which allows it (`vite.config.ts`). On staging, press Pay once: the real Razorpay popup must open and no "simulate payment" buttons may appear.
- [ ] One small real payment and one refund tested end to end before announcing.
- [ ] No ngrok or other tunnel address anywhere (webhook URL, `FRONTEND_URL`, CORS list).

## 2. Pillow security warning

- [ ] Run `npm run backend:security`. Today `pip_audit` reports Pillow CVE-2026-137940 (no fixed release; affects `ImageMath` only).
- [ ] If a fixed Pillow release exists: raise the version in `backend/pyproject.toml`, rerun the upload tests, and update `KNOWN_ISSUES.md`. If not, leave it visible (no ignore entry) and confirm `ImageMath` is still unused: search `backend/app` for `ImageMath`.

## 3. Invoices and tax identity

- [ ] (client) Seller legal name, GSTIN and registered address. The invoice PDF (`backend/app/services/invoice_pdf.py`) still prints placeholder seller text.
- [ ] (client) Accountant confirms GST on delivery, COD, cold-chain, heavy-item, gift-wrap and installation fees, and the HSN/SAC codes. Then mark the tax rates verified.
- [ ] (client) Accountant reads one real sample invoice and one credit/refund document.

## 4. Support contacts

- [ ] (client) Real support phone, support email and Grievance Officer name, address and email.
- [ ] (dev) Replace the demo values in the footer, mobile menu, help pages and services page. Search `src/` for `hypermart.example` and `1800`.

## 5. Legal pages

- [ ] (client) Lawyer review of Terms (`/terms`), Privacy (`/privacy`), Refund and Return (`/refund-policy`), Shipping (`/shipping-policy`) and Grievance (`/legal/grievance`) pages. They are drafts today.
- [ ] (client) Privacy and consent wording covers phone exchange (data wipe), saved devices, profile and feedback data.
- [ ] Return policy texts in Admin, Return Policies match the legal pages.

## 6. SMS (MSG91)

- [ ] (client) MSG91 account, sender ID, DLT entity registration and approved templates.
- [ ] Phone orders need MSG91 DLT templates: phone-order OTP + payment link, and setting `phoneOrders.number` in Admin → Settings ("Phone orders") before showing "Order on call" on the storefront.
- [ ] Set `OTP_DELIVERY_MODE=msg91` and the `MSG91_*` settings. Startup guard: `dev_inbox` is refused in staging and production, and `msg91` mode needs its settings.
- [ ] A real OTP reaches a real phone on at least two networks.

## 7. WhatsApp Business (only if the business wants it)

- [ ] (client) Meta business verification and approved message templates.
- [ ] (dev) **Not built yet** (problem group 8). Needs a separate build before this can be switched on.

## 8. File storage for uploads (blocker)

Uploads go to any S3-compatible store (AWS S3 or Cloudflare R2) through `boto3`. Set `STORAGE_BACKEND=s3` (production refuses `local`, which keeps files under `backend/uploads` for development and tests). Product images, product videos and grade photos are served from the public/CDN address. Proof-of-delivery, support, return and claim photos stay private: the app only hands out a signed link that expires after `S3_SIGNED_URL_TTL_SECONDS` (default 5 minutes), and only after the permission check.

What the client must give us:

- [ ] (client) A bucket, **private by default** (no public read on the bucket itself; the CDN or a public-read rule is only for the product media paths `product/`, `product_video/` and `grade_photo/`).
- [ ] (client) Access key id and secret key for that bucket (read, write, delete only; no account-wide keys).
- [ ] (client) Region, and for Cloudflare R2 the account endpoint address (`S3_ENDPOINT_URL`; leave empty for AWS S3).
- [ ] (client) The CDN or public domain that serves the product media paths (`S3_PUBLIC_BASE_URL`, for example `https://media.example.com`).
- [ ] (dev) Set `STORAGE_BACKEND`, `S3_BUCKET`, `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL`. Startup guard: production refuses `STORAGE_BACKEND=local`, and `s3` mode refuses a missing bucket, key, secret or public address.
- [ ] Test on staging: upload a product image, a product video, a delivery proof photo, a return pickup photo and a complaint photo. Each must save and display. Confirm image metadata is still stripped.

## 9. Production email

- [ ] (client) Verified sender domain with SPF, DKIM and DMARC.
- [ ] Set `EMAIL_DELIVERY_MODE` to `resend` or `smtp`, with its settings, and `EMAIL_FROM`. Startup guard: `dev_outbox` is refused in production.
- [ ] Test emails arrive in an inbox (not spam): sign-up OTP, order confirmation, refund.

## 10. Error monitoring (Sentry)

- [ ] (client) Sentry project created; `SENTRY_DSN` set in production.
- [ ] Trigger one test error. Confirm it arrives and that phone numbers, emails, OTPs and tokens are hidden (the scrubbing is in `backend/app/core/sentry.py`).
- [ ] Alerts go to a real inbox that someone reads.

## 11. Web security

- [ ] HTTPS everywhere, with a valid certificate and automatic renewal.
- [ ] With `APP_ENV=production` the code turns on Secure cookies and the HSTS header. Check both in the browser tools after deploy.
- [ ] `CORS_ALLOWED_ORIGINS` lists only the exact production addresses (startup guard: no `*`). `FRONTEND_URL` is correct.
- [ ] API documentation pages stay hidden (`ENABLE_DOCS_IN_PROD` stays false).
- [ ] Strong secrets from the secret manager: `SESSION_SECRET`, `OTP_HMAC_SECRET` (32+ characters) and `TOTP_ENCRYPTION_KEY` (a valid Fernet key). Startup guards check all three.
- [ ] The proxy passes the real visitor IP to the app, so rate limits work per visitor and not per proxy.
- [ ] `DEV_RELAXED_RATE_LIMITS=false` (it is ignored outside development, but set it anyway).
- [ ] `LOG_LEVEL` is not `DEBUG` (startup guard).

## 12. Remove everything that is for development only

- [ ] `DEV_STAFF_PIN` and `DEV_STAFF_PASSWORD` are not set (startup guard). `DEV_SKIP_TOTP=false` (startup guard). `DEV_LOGINS.md` is not on the server.
- [ ] Real staff accounts created, each with their own authenticator. Team and demo accounts deactivated.
- [ ] Dev endpoints are gone: the router with the OTP inbox (`/api/v1/dev/otp-inbox`) and the mock payment (`/api/v1/dev/mock-payment/...`) is only mounted when `APP_ENV=development`. On production, both must answer 404.
- [ ] Sample and reset endpoints are off: `ENABLE_SAMPLE_ENDPOINTS=false` (startup guard). `/api/v1/admin/samples/*` must not work.
- [ ] Demo seeds (`backend:seed:*-demo`, `backend:db:reset-dev`, `verify-samples`) are never run on production. The production database has no demo customer, demo orders, sample orders or demo device models. Start from migrations plus the master-data seed only.
- [ ] No `VITE_DEV_PAYMENT_SIM`, no ngrok, no `localhost` addresses in settings.

## 13. Database and background jobs

- [ ] Managed PostgreSQL in an India region, automatic daily backups and point-in-time recovery.
- [ ] Migrations are run with the owner role (`MIGRATION_DATABASE_URL`). The app runs as the limited role `hypermart_app`. Database passwords are not the defaults (startup guard).
- [ ] Redis has a password and is not open to the internet.
- [ ] The background worker (ARQ) runs as its own process and restarts if it stops. It runs the scheduled jobs: payment reconcile, COD auto-cancel, subscription cutoff, substitution expiry, unpaid-edit revert, return pickup code expiry, QC alerts, cleanup, warranty reminders. Someone is alerted if it is down.
- [ ] Run the latest migration on staging first, then production, and keep the previous tag for rollback.

## 14. Backups and restore

- [ ] Database backups scheduled and one restore tested into a separate database (`BACKUP_RESTORE.md`). Repeat every quarter.
- [ ] Upload bucket has versioning or backups switched on.

## 15. Final checks before each deploy

- [ ] `ruff check`, `ruff format --check`, `mypy app`.
- [ ] `backend:seed:verify-permissions` (0 errors) and `backend:verify-access` (0 mismatches).
- [ ] `backend:test` and `npm run build` pass. Playwright suite passes, run only against the e2e database (`npm run backend:e2e`), never against dev or production.
- [ ] `npm run backend:security` shows nothing new (the Pillow item is tracked in section 2).
- [ ] Smoke test on staging with real test accounts: place a prepaid and a COD order, pay, pick, pack, deliver, return, refund, download the invoice, receive the OTP SMS and the emails.
- [ ] Check logs and Sentry for errors after the smoke test.

## 16. Go-live day

- [ ] DNS and HTTPS ready. `APP_ENV=production` set last, so the startup guards run on the final settings.
- [ ] Rollback tag noted. Support and Grievance contacts are live and someone is watching them.
- [ ] Watch Razorpay, Sentry and the order flow for the first orders.

---

## What the backend already refuses to start with in production

| Setting | Refused when |
|---|---|
| `PAYMENT_MODE` | `mock`; or `razorpay` with a missing key, key secret or webhook secret, or a `RAZORPAY_KEY_ID` that does not start with `rzp_live_` |
| `ENABLE_SAMPLE_ENDPOINTS` | `true` |
| `SESSION_SECRET`, `OTP_HMAC_SECRET`, `TOTP_ENCRYPTION_KEY` | weak, default or invalid |
| `CORS_ALLOWED_ORIGINS` | contains `*` |
| `OTP_DELIVERY_MODE` | `dev_inbox` (also refused in staging); `msg91` without its settings |
| `EMAIL_DELIVERY_MODE` | `dev_outbox`; `smtp` or `resend` without their settings |
| `DEV_STAFF_PIN`, `DEV_STAFF_PASSWORD` | set |
| `DEV_SKIP_TOTP` | `true` |
| `LOG_LEVEL` | `DEBUG` |
| `DATABASE_URL`, `MIGRATION_DATABASE_URL` | default or development password |

Storage: production refuses `STORAGE_BACKEND=local`, and `STORAGE_BACKEND=s3` needs `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_PUBLIC_BASE_URL`.

The web build has its own guard: `vite build` in the normal production mode fails when `VITE_DEV_PAYMENT_SIM` is set (`vite.config.ts`).

### Round 3A Go-Live Settings (`admin_settings`)
- **Bank transfer:** Configure `bankTransfer.accountName`, `accountNumber`, `ifsc`, `bankName`, `branch`, and any custom `csvProfiles` before enabling `bankTransfer.enabled` in production.
- **Offers & capacity / B2B:** Review `capacity.packOrdersPerDay`, `reorder.*`, and `b2b.quoteValidHours` (48h default). Ensure ARQ worker is running for `expire_bank_transfer_holds`, `bank_shortfall_followups`, `compute_reorder_suggestions`, and `expire_b2b_quotes`.


## Warehouse Devices Needed (Round 3B)
- **Pickers:** Android phone/handheld (Chrome / PWA "Add to home screen" on `/warehouse/worker`) with wrist strap or trolley holder.
- **Packers & QC:** Tablet at a fixed packing counter + USB/Bluetooth keyboard-wedge barcode scanner + thermal label printer.

### Beauty Upgrades Go-Live Settings
- **Try-On:** Verify `VITE_E2E_TRYON_FAKE_LANDMARKS` is NOT set in production builds (`vite.config.ts` refuses it). Self-hosted MediaPipe WASM/model files live in `public/mediapipe/wasm/` and `public/models/face_landmarker.task`.
- **Genuine Proof & Heat-Safe Delivery:** Review `seal.*`, `authClaim.*`, `heat.*`, and `coach.*` settings in `settings` table, and ensure ARQ worker is running `auth_claim_sla_alerts`, `fetch_daily_weather`, `heat_recheck_notifications`, `heat_box_timers`, `coach_night_reminders`, and `coach_checkins`.
