# Architecture & Business Decisions (HyperMart)

> Historical: local/demo mode was removed in Phase 9C; the app is API-only.

## A. Runtime & Technical Stack (FINAL)

- **Frontend:** React 19 + TypeScript + Vite + React Router (`createBrowserRouter`), hosted as a static site (e.g. Vercel) with an SPA rewrite (`vercel.json`); dev server proxies `/api` to the backend when `VITE_DATA_SOURCE=api`.
- **Backend:** Python 3.12+, FastAPI, Uvicorn; Pydantic v2 for validation; SQLAlchemy 2.0 (async) with `asyncpg`; Alembic migrations; container-ready (`Dockerfile`). Hosting region must be in **India** (decided in deployment phase).
- **Database:** PostgreSQL — managed PostgreSQL in an India/Mumbai region (e.g. Neon) for staging/production; local PostgreSQL in Docker for development.
- **Redis & Background Jobs:** Redis (local Docker in dev; managed Redis e.g. Upstash in production) for rate limiting, OTP throttling, short-lived caches, and **ARQ** async job queue (15-minute stock-reservation expiry, notifications, reconciliation, scheduled tasks).
- **Customer Authentication:** Mobile number + 6-digit SMS OTP via **MSG91** (DLT registration required); OTPs stored hashed, single-use, 5-minute expiry, with attempt and resend rate limits.
- **Staff Authentication:** Tiered authentication (see Section C) hashed with **Argon2** (`pwdlib`) and TOTP 2FA via `pyotp`.
- **Sessions:** Server-side sessions stored in PostgreSQL (cached in Redis) with random session IDs in `httpOnly`, `Secure`, `SameSite` cookies; separate cookie names for customers and staff.
- **External Integrations:** **Razorpay** (server-created orders, signature verification, verified webhooks, idempotency), **MSG91** (SMS), **Resend** (email), private S3-compatible bucket (e.g. **Cloudflare R2**) with signed URLs for evidence/POD uploads, **Sentry** for error monitoring.
- **Money Representation:** Stored in PostgreSQL as integer **paise** (`BIGINT`); backend API returns integer paise; the frontend API layer (`src/lib/api/http.ts`) converts between paise and the integer rupee values used in the UI via one shared helper.
- **Identifiers:** Human-readable business codes (`HM-YYMMDD-NNNN`, `PAY-NNNN`, `REF-NNNN`, `AUD-NNNN`, `MOV-NNNN`, etc.) preserved as unique business keys generated atomically by PostgreSQL sequences, paired with UUID primary keys.

## B. Business Rules (Launch & Operations)

- **B1. Launch Geography:** Single warehouse: Coimbatore DC (`wh-cbe-01`, Regional Hub). Endpoints that accept a warehouse code default to `wh-cbe-01` when omitted and reject any other warehouse code with HTTP `422` (`VALIDATION_ERROR`); no endpoint can create a second warehouse, and dev/e2e seed loads only `wh-cbe-01`. Schema retains `warehouse_code` foreign keys and `own_warehouse` permission scoping for data integrity.
- **B2. Variable-Weight Items:** Customer pays the estimated price at checkout; picking tolerance is **±10%**. If actual weighed quantity is lower, the price difference is automatically credited/refunded after packing; if higher, HyperMart absorbs the extra cost (customers are never charged more online). COD collects the final weighed amount. Customer receives an in-app notification with final weight and final amount. *(Code conflict check: `orderFlow.ts` currently creates `weight_adjustment` refund at `completePicking`; backend should align exact trigger/credit notification cleanly.)*
- **B3. Closed-Loop Wallet (for credits/refunds if enabled):** Usable for HyperMart purchases only; no cash-out, non-transferable; append-only `wallet_ledger`; balance derived strictly from ledger entries (regulatory status to be confirmed by client CA).
- **B4. GST & Invoicing:** Single Tamil Nadu GSTIN at launch; intra-state CGST + SGST split (IGST schema kept for future states); product prices are GST-inclusive; no GST on delivery charges (pending CA confirmation); HSN/GST rates stored in a configurable table (`verified` flag set only after CA sign-off). Sequential invoice numbers per GSTIN per financial year (e.g. `HMTN2627000001`) allocated inside a database transaction; credit notes for returns/refunds in a dedicated series; e-invoicing (IRN) deferred.
- **B5. Stock Reservation:** Stock is reserved when an order is placed / payment starts, held for **15 minutes** if payment is not confirmed, then released by an ARQ background job. Database row locks (`SELECT ... FOR UPDATE` or conditional updates) prevent overselling.
- **B6. Cancellation:** Customer may cancel before `released`; after `released` and before `packed` only Support/Operations with a mandatory reason; after `packed` only Operations with a mandatory reason (stock returns through warehouse inspection). Prepaid cancellations create a refund request. Every cancellation is audited.
- **B7. Out of Stock After Ordering:** Apply the customer's substitution preference (`ask` / `replace` / `refund`); if none/unfulfilled, cancel that line, notify customer, and refund/credit the line amount.
- **B8. Cash on Delivery (COD):** Allowed only for serviceable pincodes within ~20 km of the Coimbatore warehouse (client pincode list — placeholder until verified), only for OTP-verified customers, and no order-value limit by default (configurable `maxOrderValue` setting, **default off**; note conflict: current mock `src/mocks/rules.ts` sets `maxOrderValue: 10000` — backend config must default `maxOrderValue` to off/null until client confirms).
- **B9. Return Windows (Configurable per Category):**
  - Fresh produce: no return; complaint with photo evidence only.
  - Packed food / grocery: 1 day.
  - Makeup / beauty: 3 days, unopened with tamper seal intact.
  - Fashion & apparel: 3 days (clearance items follow client-confirmed clearance rules).
  - Electronics & appliances: 5 days with serial-number verification.
- **B10. RBAC:** Strict server-side Role-Based Access Control, deny by default, least privilege. Refund payout release is restricted to `finance_manager` only.

## C. Staff Authentication Tiers

| Tier | Roles | Credentials & Controls |
|---|---|---|
| **Tier 1 (High Privilege)** | `super_admin`, `finance_manager`, `finance_executive` | Employee ID + strong password + mandatory TOTP 2FA |
| **Tier 2 (Management & Desk)** | `catalogue_manager`, `support_lead`, `support_agent`, `operations_manager`, `warehouse_manager` | Employee ID + strong password (2FA recommended/configurable) |
| **Tier 3 (Floor & Field)** | `picker`, `packer`, `quality_checker`, `inventory_officer`, `delivery_partner` | Employee ID + PIN with failure lockout, short-lived sessions, task/assignment-scoped access |

## D. Fixed Technical Rules

- Money stored as integer paise (`BIGINT`); timestamps stored in UTC (`timestamptz`) and formatted in IST (`Asia/Kolkata`).
- Deal/offer expiry validated strictly against server time (`NOW()`), never client clocks.
- Customer OTPs and 4-digit delivery codes stored hashed (`Argon2` or `HMAC-SHA256`), single-use, attempt-limited, and never written to logs.
- Razorpay webhooks must pass HMAC signature verification and are processed idempotently once per webhook event ID.
- `audit_log`, `stock_movements`, `wallet_ledger`, and `order_status_history` are strictly append-only.

## E. Open Client / CA Items

See [docs/OPEN_QUESTIONS.md](file:///d:/hypermart-web/hypermart-web/docs/OPEN_QUESTIONS.md) for all pending business, tax/CA, and operational confirmations (COD pincodes, GST on ancillary fees, COD fee, Rewards launch scope, launch features, fashion clearance rules, DLT & Razorpay KYC).

## F. Backend Build Order (Phases 1–12)

`0 Planning` → `1 Backend setup` → `2 Database + seed` → `3 Authentication` → `4 Permissions` → `5 Business modules (Catalogue → Locations → Inventory → Pricing/GST → Cart → Checkout → Razorpay → Orders/Operations → Fulfilment → Wallet/Credits → Delivery → COD → Returns → Support → Finance → Admin)` → `7 Notifications/Jobs` → `8 Security hardening` → `9 Frontend switch-over (VITE_DATA_SOURCE=api)` → `10 Testing` → `11 Deployment` → `12 Handover`.
Deferred post-launch: subscriptions, trade-in, beauty routines, WhatsApp bot, automated delivery map routing, Chennai/Bengaluru/Kochi expansion.

## G. Audit Architecture Decisions

- **Single Source of Truth:** All transactional records live in one unified data model (`hm.ts` in browser mode; PostgreSQL in backend mode) mutated only via `performAction()` (`orderFlow.ts`) / transactional service methods.
- **Typed API Seam:** All frontend modules call `src/lib/api/*.ts` wrapped in `withDataSource(localFn, apiFn)` returning `ApiResult<T>`, making the `VITE_DATA_SOURCE=api` cutover mechanical.
- **Configurable Fees & GST:** Delivery band fees, cold-chain fee, heavy-item fee, COD fee, gift wrap, installation, and GST rates live in server-configurable operational tables/settings rather than hardcoded UI constants.
- **COD Pincode Placeholder:** Coimbatore serviceability and COD flags currently use placeholder development values in `src/data/locations.ts` pending client sign-off.

## H. Sample Data Governance

- Five realistic delivered orders (`S1`–`S5` in `seed/sample-orders.json` + `src/data/seed/sampleOrders.ts`) are replayed through real checkout/fulfilment/delivery/finance endpoints rather than raw table inserts, tagged with `source = "sample"`.
- Super Admin sample management endpoints (`/api/v1/admin/samples/*` and activity reset) must be gated by role and disabled in `production` (`ENABLE_SAMPLE_ENDPOINTS=false`).

## I. Phase 0 Conflict Decisions (Accepted)

- **COD Order-Value Limit:** Stored as a nullable backend setting (`cod_max_order_paise`, `NULL` = no limit by default); the frontend's current `10000` mock limit will be updated when switching `VITE_DATA_SOURCE=api`.
- **Weight-Adjustment Credit Timing:** Weight-difference credits/refunds are finalised at **packing completion** (not picking).
- **Single Checkout Endpoint:** Checkout has one canonical backend endpoint (`POST /api/v1/checkout`); the two frontend paths (`src/lib/api/checkout.ts` and `src/lib/api/orders.ts`) merge at switch-over.
- **Delivery-Code Security:** Stored hashed (`delivery_codes.code_hash`) for verification, plus an encrypted copy (`code_enc`) revealed only to the order's verified customer.
- **Order Packing → QC Transition:** Orders transition `packing -> qc_pending` directly (with packages marked `sealed = true`); there is no separate `"packed"` order status in the backend.

## J. Phase 5A Pricing, Rounding & Serviceability Rules (Accepted)

- **Paise Rounding Rule (Final):** The customer-facing **unit selling price** after a percentage offer, member price, or near-expiry/clearance discount is rounded to **whole rupees (`ROUND_HALF_UP`)** and stored in paise (e.g., `25700`), matching `src/lib/pricing.ts`. Line totals, fees, and payable totals are exact integer sums in paise. GST split (`taxableValuePaise`, `cgstPaise`, `sgstPaise`, `igstPaise`) is calculated in **paise** from that rounded selling price (`round_half_up(lineTotalPaise * gstRatePct / (100 + gstRatePct))`), with `cgstPaise = tax // 2` and `sgstPaise = tax - cgstPaise` (`cgst + sgst == tax`). Delivery fees carry no GST unless `deliveryRules.gstOnDeliveryFee` is enabled in settings.
- **Settings Alignment:** Default fee/threshold settings match `src/mocks/rules.ts` and `src/config/site.ts` (`freeDeliveryThresholdPaise: 49900`, `memberFreeDeliveryThresholdPaise: 19900`, `baseFeeByBandPaise: {A: 3000, B: 4000, C: 6000}`, `codRules.feePaise: 2500`, `maxOrderValuePaise: null`).

## K. Phase 5B Cart, Checkout & Reservation-Expiry Rules (Accepted)

- **Online vs COD Initial Order Status:** Because `orders.status` is constrained to `ORDER_STATUSES` (`placed`, `confirmed`, `on_hold`, ..., `cancelled`), unpaid online checkout orders start at `status = "placed"`, `payment_status = "initiated"`, with `reservation_expires_at = now + 15m` (and `Payment.status = "initiated"`). COD orders start at `status = "confirmed"`, `payment_status = "pending"`, with `reservation_expires_at = NULL`.
- **Idempotent Checkout:** `POST /api/v1/checkout` requires an `Idempotency-Key` header (stored for 24h scoped per customer with SHA-256 request hash). Replaying with the same payload returns the cached `201` response; reusing the key with a different payload returns `409 IDEMPOTENCY_CONFLICT`.
- **Pre-Release Cancellation Only:** Customers may cancel orders only while `status IN ("placed", "confirmed", "on_hold")` with a mandatory reason, releasing stock reservations and delivery slot capacity atomically.
- **Reservation Expiry Worker:** `expire_unpaid_reservations` runs every minute via ARQ (`npm run backend:worker`) using `SELECT ... FOR UPDATE SKIP LOCKED` to cancel expired unpaid `placed` orders (`reason = "payment_timeout"`), mark initiated payments failed, and release stock and slot capacity.

## L. Phase 6 Razorpay Payments & Automatic Refunds (Accepted)

- **Default Mock Gateway:** `PAYMENT_MODE=mock` is the default for local development and tests (no real Razorpay keys needed). `APP_ENV=production` refuses `PAYMENT_MODE=mock`, and `PAYMENT_MODE=razorpay` requires `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. In production `RAZORPAY_KEY_ID` must also be a live key (`rzp_live_...`).
- **Single Guarded Payment Success Path:** Both `POST /api/v1/payments/verify` and `POST /api/v1/payments/webhooks/razorpay` call `mark_payment_successful()`, acquiring row locks in `Order -> Payment` order (matching the ARQ expiry worker) so timer cancellation and payment capture can never both win.
- **Automatic Refunds (ASSUMPTION – client to confirm):** Automatic full refunds to the original payment method without Finance Manager manual approval are permitted **only** for: (a) late payments arriving after the 15-minute reservation timeout (order remains `cancelled`, Support is notified, and `late_payment_refund_flagged` is recorded), and (b) customer cancellation of a paid order prior to warehouse release. All other refunds (returns, shortages, weight adjustments) remain `requested` for Finance approval (`refund.release` = Finance Manager only).

## M. Phase 5C Operations, Fulfilment & Invoicing Rules (Accepted)

- **Paid-or-COD Release Gate:** Unpaid online orders stay in `status = "placed"` (`payment_status IN ("initiated","pending","failed")`) until payment is captured (`status = "confirmed"`, `payment_status = "successful"`). Operations release queries (`releaseEligible=true`) and `POST /api/v1/operations/orders/{orderCode}/release` strictly require `status IN ("confirmed", "on_hold")` AND `(payment_method == "cod" OR payment_status == "successful")`, returning `409 PAYMENT_PENDING` otherwise.
- **Variable-Weight & Shortage Credits (ASSUMPTION – client to confirm):** Actual weights outside `±10%` of ordered weight are rejected (`422 WEIGHT_OUT_OF_TOLERANCE`). Lower packed weight or shorted items reduce `final_payable_paise` (never charging more online): for online paid orders, a `requested` Finance refund (`weight_adjustment` / `shortage`) is created at QC pass; for COD orders, the amount to collect (`final_payable_paise`) is reduced.
- **Gap-Free Per-FY GST Invoices:** On QC pass, `INV-<YYNN>-<NNNNN>` (e.g. `INV-2627-00001`) is allocated atomically from `id_sequences` via `next_business_code()`.


### Phase 5D Delivery & COD Decisions

- **4-Digit Delivery Code:** Generated at warehouse handover (`handed_over`), stored as HMAC-SHA256 hash (`code_hash`) + Fernet ciphertext (`code_enc`), decrypted and returned ONLY in `GET /api/v1/orders/{order_code}` for the owning customer (never to staff or delivery partners). Five wrong attempts lock the delivery (`409 DELIVERY_LOCKED`) until Operations unlocks and regenerates it.
- **COD Payment Mode Storage:** Cash vs UPI-at-door collection mode is recorded in `CodCollection.reason` (`mode:cash` / `mode:upi`) without altering the Phase 2 `cod_collections` schema.
- **RTO Stock & Refund:** Good RTO units move `packed -> available` (`reason="returned"`); damaged units move `packed -> damaged` (`reason="damaged"`). Paid online RTO orders create a Finance refund request (`auto_release=False`, `refund_source="return"`); COD RTO orders create no refund.


### Phase 5E Returns, Refunds & Support Decisions & Assumptions

- **Return Policy Windows:** Return eligibility and windows are driven by `return_policies` (`window_hours`, `policy_type`). Fresh/perishable items (`quality_complaint_only`) route to a `SupportCase` (`quality_complaint`) with photo evidence instead of a `Return`.
- **Finance Two-Step Separation of Duties (ASSUMPTION – client to confirm):** Per `PERMISSIONS.md`, `finance_manager` is the only role holding both `refund.approve` and `refund.release` (`finance_executive` holds `refund.prepare` only). In single-manager deployments, `finance_manager` (`FIN-201`) can both approve and release a refund; `finance_executive` (`FIN-202`) prepares/reviews.
- **COD Manual Refunds (ASSUMPTION – client to confirm):** COD refunds are paid manually by Finance via UPI/bank transfer and require a `utrReference` at `refund.release`. Customer payout details (`payoutUpiId`) are stored Fernet-encrypted and revealed only via an audited Finance endpoint.
- **Support Replacements (ASSUMPTION – client to confirm):** `POST /api/v1/support/cases/{case_code}/request-replacement` logs an internal case note, audit entry, and Operations notification rather than creating a zero-value order directly.
- **Support Refund Source:** Goodwill/complaint refunds requested from Support cases now use `refund_source="complaint"` or `refund_source="goodwill"` (updated in Phase 5F migration `0012_phase5f_refund_sources`).
- **Optional Refund Separation of Duties (`finance.require_different_approver`, client to confirm):** Defaults to `false` for single-Finance-Manager shops. When `true` in `settings`, `refund.release` rejects (`403 SAME_APPROVER`) if `actor.employee_id == refund.approved_by`.


### Phase 5F Reports, Admin & Sample Orders Decisions

- **IST Report Day Boundaries:** All transactional timestamps are stored in UTC (`timestamptz`), while Finance & KPI reports (`sales`, `gst`, `payments`, `refunds`, `cod`, `dashboard`) group and filter `from`/`to` dates by `Asia/Kolkata` (IST, UTC+05:30) calendar day boundaries.
- **Sample Orders Replay (`S1`–`S5`):** `POST /api/v1/admin/samples/load` replays `seed/sample-orders.json` through the real checkout, payment, fulfilment, QC, delivery, COD, return, refund, and support services using PostgreSQL master prices and server-side `quote_cart` evaluated at `seed/master-data.json`'s `exportedAt` timestamp (matching the frontend's active offer window for exact `2,625,500` / `500` / `138,700` paise parity). Sample management and activity reset endpoints return `404` when `APP_ENV=production`.


### Phase 7 Notifications, SSE & Jobs Assumptions

- **Quiet Hours & Rate Limits (ASSUMPTION – client to confirm):** Non-urgent customer SMS/email notifications defer during `22:00`–`07:00` IST; urgent delivery/OTP/cancellation alerts bypass quiet hours. Default per-recipient per-channel rate limit is `20/hour`.
- **Optional Customer Email (ASSUMPTION – client to confirm):** Order confirmation, refund processed, and invoice-ready emails send via Resend only if the customer has an email on file and `email_enabled = true`.
- **Data Retention Defaults (ASSUMPTION – client to confirm):** Cleanup job purges expired sessions/OTPs immediately, idempotency keys > `24h`, read notifications > `90` days, and processed webhook events > `30` days.


### Phase 8 Security Hardening Limits (Chosen Defaults)

- **Global Rate Limits (`RATE_LIMIT_*_PER_MIN`):** Auth/OTP `30/min`, Checkout/Payments `20/min`, Public Catalogue/Locations `120/min`, Staff APIs `240/min`, Default `120/min`.
- **Abuse Caps:** OTP `10/phone/day` & `40/IP/day` (on top of `3/10m` phone & `10/h` IP), Checkout `6/customer/min`, Returns `10/customer/day`, SSE `3/session` & `10/IP`.
- **Request & Upload Limits:** JSON body max `1 MB` (`413`), JSON depth max `20`, JSON array len max `500`, image upload max `5 MB` (`JPEG`/`PNG`/`WebP` magic bytes only).

### Real-Mode Readiness (Make-It-Real)
- **Customer Onboarding:** New OTP logins start with `profileCompleted = false`; full name and Terms/Privacy acceptance (`terms_accepted_version`, `terms_accepted_at`) are required via `PATCH /api/v1/customer/profile` before checkout.
- **Staff Credentials & TOTP:** Production refuses `DEV_STAFF_PASSWORD` / `DEV_STAFF_PIN`. Each staff member uses their own password (Tier 1/2: >=10 chars with letters + digits; Tier 1: >=12 chars) or 6-digit PIN (Tier 3), forced change on first login, and Tier 1 in-browser Google Authenticator QR enrollment + Super Admin reset.
- **Tunnel Safety:** `/api/v1/dev/*` and `/api/v1/admin/samples/*` respond only when `Host` and `X-Forwarded-Host` are local (`localhost`, `127.0.0.1`, `[::1]`, `testserver`), returning `404` through public tunnels while `/api/v1/payments/webhooks/razorpay` stays reachable.

## Reporting & Net Revenue Definition
- **Net Revenue (`netRevenuePaise`):** `SUM(order.final_payable_paise)` for active orders (`status NOT IN ('cancelled', 'returned_to_warehouse')`) minus `SUM(refund.amount_paise)` for released/processing refunds (`status IN ('successful', 'processing')`) on those orders. Both the Finance Sales Report (`/api/v1/reports/sales`) and the Admin KPI Dashboard (`/api/v1/reports/dashboard`) use this exact formula. Gross active order payable before refunds is exposed separately as `activeOrderPayablePaise`.
