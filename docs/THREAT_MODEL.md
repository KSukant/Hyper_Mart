# Security Threat Model (STRIDE — `docs/THREAT_MODEL.md`)

## 1. Protected Assets

| Asset | Sensitivity | Store / Location |
|---|---|---|
| Customer Personal Data (phone, email, address) | High (DPDP PII) | `customers`, `addresses`, `orders.address_snapshot` |
| Payments & Razorpay Credentials | Critical | `payments`, `webhook_events`, env secrets |
| Closed-Loop Wallet & Refunds | Critical | `wallet_ledger`, `refunds` |
| COD Cash Collections & Deposits | High | `cod_collections`, `cod_deposits` |
| Inventory Stock & Reservations | High | `stock_levels`, `stock_movements` |
| Audit Log | Critical (Compliance) | `audit_log` (append-only) |
| Staff Accounts, Passwords, PINs, TOTP Secrets | Critical | `staff`, `sessions` |
| Operational & Tax Settings | High | `settings`, `tax_rates` |
| GST Invoices & Credit Notes | High | `orders` / invoice sequence |
| 4-Digit Delivery Verification Codes | High | `delivery_codes` (hashed + encrypted) |

---

## 2. STRIDE Threat Matrix (Flows, Insiders & Abuse)

| Threat / Scenario | STRIDE | Likelihood | Impact | Mitigation & Doc Reference | Automated Verification Test |
|---|---|---|---|---|---|
| **OTP SMS Pumping:** Attacker floods `/auth/customer/otp/send` to exhaust MSG91 credits | D (DoS) | High | Medium | Redis rate limit 3/10m per phone + 10/10m per IP; 5m single-use hashed OTP (`API_CONTRACT.md` §1, `DATA_MODEL.md` §1.1) | `test_otp_send_rate_limited_429` |
| **Customer OTP Brute-Force:** Attacker guesses 6-digit OTP | S (Spoofing) | Medium | High | Max 5 attempts per OTP (`otp_codes.attempts`), Argon2/HMAC hash, immediate invalidation on limit (`API_CONTRACT.md` §1) | `test_otp_lockout_after_5_attempts` |
| **Staff Brute-Force / Tier 1 TOTP Bypass:** Guessing PIN or skipping TOTP for Super Admin / Finance | S / E | Medium | Critical | Mandatory `pyotp` TOTP for Tier 1 (`DECISIONS.md` §C), 5-fail 15m lockout (`staff.locked_until`), pending TOTP session state (`API_CONTRACT.md` §2) | `test_tier1_cannot_access_portal_without_totp` |
| **Deactivated Staff Retains Access:** Switched-off employee keeps using old cookie | E | Medium | High | Session middleware checks `staff.active = true` & `revoked_at IS NULL`; `toggleStaffActive(false)` revokes all active sessions (`ARCHITECTURE.md` §2, `API_CONTRACT.md` §4) | `test_deactivated_staff_sessions_immediately_revoked` |
| **Price / Fee / Qty Tampering at Checkout:** Client posts fake unit prices or negative qty | T (Tampering) | High | Critical | Server ignores client prices; recomputes prices, offers (`NOW()`), GST, and fees from `prices` + `offers` + `settings` (`DECISIONS.md` §D); Pydantic `qty > 0` | `test_checkout_ignores_client_price_tampering` |
| **Inventory Overselling Race:** Two customers buy the last unit concurrently | T / D | High | High | Transaction opens `SELECT ... FOR UPDATE` on `stock_levels` ordered by `sku_id` + `CHECK (available >= 0)` (`DATA_MODEL.md` §2) | `test_concurrent_checkout_last_unit_allows_only_one` |
| **15-Min Reservation Hoarding:** Bots place unpaid orders to lock stock indefinitely | D | Medium | Medium | ARQ job `expire_unpaid_reservations` runs every 1m, cancels `placed` orders >15m, releases `reserved` stock (`DECISIONS.md` §B5, `ARCHITECTURE.md` §5) | `test_unpaid_order_expires_and_releases_stock` |
| **Spoofed / Replayed Razorpay Webhook:** Attacker crafts fake capture or replays event | S / T / R | Medium | Critical | Verify `X-Razorpay-Signature` HMAC-SHA256 on raw body + primary-key deduplication in `webhook_events.event_id` (`DATA_MODEL.md` §1.6, `API_CONTRACT.md` §3) | `test_razorpay_webhook_rejects_bad_sig_and_replays` |
| **Weighing & Credit Abuse:** Picker enters fabricated low weight to trigger excessive refund/credit | T / E | Low | High | ±10% tolerance enforced (`STATE_MACHINES.md` §2), `weight_override_by` requires manager, every weight update audited (`PERMISSIONS.md` §2) | `test_weight_beyond_10pct_blocked_without_manager` |
| **Unauthorized / Late Cancellation:** Customer cancels order after `released` or triggers double refund | T / E | Medium | High | Stage rules enforced server-side (`orderFlow` rules in `STATE_MACHINES.md` §1); single `refund` per cancel checked inside transaction | `test_customer_cannot_cancel_after_release` |
| **Delivery Code Brute-Force / Partner IDOR:** Partner guesses 4-digit code or marks another partner's order delivered | S / E | High | High | `assignment.partner_id == actor.id` check (`PERMISSIONS.md` §2); max 5 attempts locks `delivery_codes.locked = true` (`API_CONTRACT.md` §1) | `test_delivery_code_locks_after_5_wrong_attempts` |
| **Delivery Partner Keeping COD Cash (Insider):** Partner marks COD delivered with lower/zero cash or skips deposit | T / R | Medium | High | `cod_collections.expected_paise` set from `final_payable_paise`; deposit mismatch flagged (`mismatch` status) and requires `finance_manager` settlement (`STATE_MACHINES.md` §2) | `test_cod_short_deposit_flags_mismatch` |
| **Finance Executive Self-Releasing Refund (Insider):** `finance_executive` calls `/refunds/{id}/release` or replays payout twice | E / T | Medium | Critical | Strict RBAC blocks `finance_executive` (`PERMISSIONS.md` §2–3); `Idempotency-Key` + `status == 'approved'` check prevents double release (`API_CONTRACT.md` §1) | `test_finance_exec_cannot_release_refund_or_double_pay` |
| **Support Approving Fake Return & Restocking (Insider):** `support_agent` alters inventory or issues direct refund | E | Medium | High | Support can only approve `return`; restock requires `quality_checker` (`return.inspect`), refund release requires `finance_manager` (`PERMISSIONS.md` §2–3) | `test_support_cannot_modify_stock_or_release_refund` |
| **Warehouse Worker Inflating Stock (Insider):** `inventory_officer` adds ghost inventory | T / E | Medium | High | `inventory_officer` can only create `pending` adjustment; `warehouse_manager` approval required (`PERMISSIONS.md` §2, `STATE_MACHINES.md` §2) | `test_inventory_officer_cannot_self_approve_adjustment` |
| **PII Harvesting via Support Lookup (Insider):** Unauthorized staff exports unmasked customer phones/addresses | I (Info Disc.) | Medium | High | Non-Support/Delivery serializers mask phones (`******0001`); unmasked `support/lookup` calls emit mandatory `audit_log` entry (`DATA_MODEL.md` §2) | `test_warehouse_order_response_masks_customer_phone` |
| **IDOR on Orders / Addresses / Invoices:** Customer A reads Customer B's order, invoice, or delivery code | I / E | High | Critical | `order.customer_id == current_customer.id` enforced on `/orders/{id}`, `/returns`, `/support/cases` (`API_CONTRACT.md` §4) | `test_customer_cannot_read_other_customer_order_or_code` |
| **Admin Tampering with Audit Logs (Insider):** Compromised admin modifies/deletes `audit_log` or `wallet_ledger` | R (Repudiation) | Low | Critical | App DB role has `REVOKE UPDATE, DELETE` on `audit_log`, `stock_movements`, `wallet_ledger`, `order_status_history` + DB triggers (`DATA_MODEL.md` §2) | `test_append_only_tables_reject_update_and_delete` |
| **Sample / Reset Endpoints Triggered in Production:** Mass data wipe or fake sample injection in prod | D / T | Low | Critical | `ENABLE_SAMPLE_ENDPOINTS=false` in prod returns `403/404`; gated to `super_admin` in dev/staging (`DECISIONS.md` §H, `ARCHITECTURE.md` §5) | `test_sample_and_reset_endpoints_disabled_in_prod` |
| **Razorpay Webhook Spoofing, Replay & Amount Tampering:** Forged webhook, replayed `event_id`, or altered amount | S / T | High | Critical | Raw-body `X-Razorpay-Signature` HMAC-SHA256 verified (`400`), `webhook_events.event_id` unique deduplication, gateway `fetch_payment()` amount/currency/order verification (`400 PAYMENT_MISMATCH`) | `test_payments_refunds.py` |
| **Malicious File Upload (POD / Return Evidence):** Executable HTML/SVG/script uploaded or public bucket read | T / I | Medium | Medium | Presigned R2 upload restricts MIME (`image/jpeg`, `image/png`, `image/webp`) + max size `5 MB`; private bucket served via short-lived signed URLs (`ARCHITECTURE.md` §1) | `test_upload_rejects_non_image_mime_and_oversize` |

---

## 3. Phase 10 Security Test Checklist

| # | Control Area | Required Automated Verification |
|---|---|---|
| 1 | Auth & Sessions | OTP expiry/attempt lockout; Tier 1 mandatory TOTP; deactivated staff session revocation; CSRF check on cookie mutations |
| 2 | RBAC & Ownership | Deny-by-default matrix across all 14 roles; `finance_executive` blocked from refund release & COD settle; `customer` IDOR blocked |
| 3 | Concurrency & Integrity | `SELECT ... FOR UPDATE` oversell race test; 15m reservation expiry ARQ test; double-submit `Idempotency-Key` test |
| 4 | Payments & Webhooks | Client price tampering ignored; Razorpay HMAC verification & duplicate `event_id` replay ignored |
| 5 | Delivery & COD | 4-digit delivery code lock after 5 failures; COD variance forces `mismatch`; private signed URL for POD photos |
| 6 | Governance & Prod Safety | Append-only DB trigger/privilege test on `audit_log`/`stock_movements`/`wallet_ledger`; PII phone masking; sample/reset blocked when `ENVIRONMENT=production` |
