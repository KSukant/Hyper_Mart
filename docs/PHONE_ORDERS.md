# Phone Orders ("Order on call")

HyperMart's assisted phone-ordering channel operated by the `order_assistant` staff role from the Operations Portal (`/portal/phone-orders/new` and `/portal/phone-orders`).

## 1. Tables & Columns (Migration `0042_phone_orders`)

- **`orders`:** `source` (`real | sample | phone`), `created_by_staff_id` (FK `staff.id`), `phone_confirmed_at` (`timestamptz`), `phone_confirm_method` (`otp`), `verbal_notes` (`jsonb` — e.g. `returnRulesRead`, `fitAckOtherDevice`, `duplicateConfirmed`).
- **`checkout_sessions`:** `source` (`web | phone`), `created_by_staff_id` (FK `staff.id`); `status` supports `awaiting_otp`.
- **`customers`:** `created_via` (`self | phone_staff`), `created_by_staff_id`, `terms_ack_method` (`app | verbal_call`), `terms_ack_staff_id`.
- **`phone_order_otps`:** `id`, `session_id`, `customer_id`, `code_hash` (HMAC-SHA256 using existing OTP secret; plaintext never stored), `sent_to` (masked), `channel` (`sms | email`), `expires_at`, `attempts`, `status` (`sent | verified | failed | expired | locked`), `created_by_staff_id`, `created_at`, `verified_at`.
- **`payment_links`:** `id`, `link_code` (`PL-...`), `order_id`, `token_hash` (SHA-256 of 32-byte random token), `amount_paise`, `purpose` (`full | cod_advance`), `expires_at`, `status` (`active | paid | expired | cancelled`), `razorpay_order_id`, `created_by_staff_id`, `sent_via` (`jsonb`), `created_at`, `paid_at`.

## 2. API Routes

### Public
- `GET /api/v1/phone-orders/public-info` — returns `{ enabled, number, hours }` for storefront header/footer/help badge.
- `GET /api/v1/pay/{token}` — public payment-link summary (no PII beyond order code, amount, masked first name).
- `POST /api/v1/pay/{token}/start` — creates Razorpay order for the payment link.
- `POST /api/v1/pay/{token}/verify` — verifies Razorpay signature, marks link `paid`, releases order to `confirmed`.

### Order Assistant (`order_assistant`, `own_records` scope for sessions/orders)
- `POST /api/v1/phone-orders/customers/lookup` — masked customer lookup by E.164 phone.
- `POST /api/v1/phone-orders/customers` — create customer (`created_via=phone_staff`, `terms_ack_method=verbal_call`).
- `POST /api/v1/phone-orders/customers/{id}/reveal` — audited PII reveal with required reason.
- `GET /api/v1/phone-orders/products/search?q=` — fast debounced SKU search.
- `POST /api/v1/phone-orders/sessions` — start phone checkout session (`source=phone`).
- `POST /api/v1/phone-orders/sessions/{code}/same-as-last` — populate lines from customer's last order.
- `PATCH /api/v1/phone-orders/sessions/{code}` — update items, address, slot, payment method, substitution pref, return-rule / fit / duplicate acks.
- `POST /api/v1/phone-orders/sessions/{code}/send-otp` — places 15-min stock hold and sends 6-digit OTP (`Idempotency-Key` required).
- `POST /api/v1/phone-orders/sessions/{code}/verify-otp` — verifies OTP + `quoteVersion`, creates order (`409 QUOTE_CHANGED`, `422 OTP_INVALID`, `423 OTP_LOCKED`).
- `GET /api/v1/phone-orders/mine` & `GET /api/v1/phone-orders/{orderCode}` — own phone orders.
- `POST /api/v1/phone-orders/{orderCode}/payment-link/resend` — resend active payment link.
- `POST /api/v1/phone-orders/{orderCode}/switch-to-cod` — switch `awaiting_payment` link order to COD (if trust tier allows).
- `POST /api/v1/phone-orders/{orderCode}/cancel` — cancel within 5-minute window with reason.

### Operations / Admin
- `GET /api/v1/admin/phone-orders` — filterable list (`assistant`, `from`, `to`, `status`).
- `GET /api/v1/admin/phone-orders/report` — KPI totals and per-assistant breakdown.

## 3. Admin Settings (Group `"phone_orders"`)

- `phoneOrders.enabled` (`true`)
- `phoneOrders.number` (`""` — hidden on storefront until populated)
- `phoneOrders.hours` (`"08:00–21:00"`)
- `phoneOrders.otpTtlMinutes` (`10`)
- `phoneOrders.otpMaxAttempts` (`3`)
- `phoneOrders.otpLockMinutes` (`15`)
- `phoneOrders.draftTtlMinutes` (`30`)
- `phoneOrders.paymentLinkTtlMinutes` (`120`)
- `phoneOrders.duplicateWindowMinutes` (`120`)
- `phoneOrders.duplicateSimilarityPct` (`60`)

## 4. Background Jobs (ARQ, every 5 min)

- `expire_phone_order_drafts` — expires unconfirmed phone checkout sessions older than `draftTtlMinutes` and releases stock holds.
- `expire_payment_links` — expires unpaid `payment_links` past `expires_at`, cancels the linked `awaiting_payment` order, releases stock, and notifies customer + assistant.

## 5. Flow & Edge Cases

1. **No OTP = no order:** Customer reads the 6-digit OTP sent to their phone/email; 3 wrong attempts lock OTP verification for `otpLockMinutes`.
2. **SMS off in production:** When MSG91 is not configured and the customer has no email, the UI blocks sending the confirmation code rather than placing an unconfirmed order.
3. **Quote drift:** If prices or stock change between `send-otp` and `verify-otp`, the server returns `409 QUOTE_CHANGED` and requires a fresh OTP after reviewing the new total.
4. **COD trust:** `trusted`/`new` customers confirm COD immediately via OTP (no second COD confirm step). `risky` customers require a 20% advance payment link; the order remains `awaiting_payment` until paid.
5. **Duplicate detection:** Orders for the same phone within `duplicateWindowMinutes` with ≥ `duplicateSimilarityPct`% overlapping SKUs trigger an amber duplicate banner requiring explicit customer confirmation.
6. **Late payment after link expiry:** Handled via the payment reconciliation / refund path.

## 6. How to Demo

1. Sign in at `/login/operations` as **`OA-601`** (Order Assistant; see `DEV_LOGINS.md` for local credentials).
2. On `/portal/phone-orders/new`, look up `+919876500101` (trusted customer with 2 past orders) or `+919876500102` (risky COD customer).
3. Add items (or click **Same as last order**), pick address + delivery slot, choose **Cash on Delivery** or **Payment Link**, and click **Send confirmation code**.
4. In dev/test, read the 6-digit OTP from `GET /api/v1/dev/otp-inbox?phone=%2B919876500101`, enter it, and confirm the order.
5. View the placed order in `/portal/phone-orders` or inspect the Ops/Admin report at `/portal/phone-orders/report` / `/admin/phone-orders`.
