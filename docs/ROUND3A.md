# Round 3A: Bank Transfer Matching · Sale/Offer Limits · Business (B2B) Orders

## §0. Existing Codebase Inventory (Step 0)

1. **Bank transfer & payment matching:**
   - `Payment` / `PaymentAttempt` (`backend/app/models/payments.py`, `backend/app/services/payment_service.py`) handle Razorpay online payments (`upi`, `card`, `netbanking`, `wallet`) and COD (`cod`).
   - `WalletLedger` (`backend/app/models/wallet.py`) provides an append-only closed-loop wallet ledger; `refund_service.py` handles refunds.
   - `PaymentLink` + `/pay/{token}` (`backend/app/models/phone_orders.py`, `src/pages/pay/[token]/page.tsx`) exist from Phone Orders and are reused for bank-transfer shortfall links.
2. **Offers & slot capacity:**
   - `Offer` (`backend/app/models/catalogue.py`), `DeliverySlot`, and `SlotBooking` (`backend/app/models/locations.py`) exist and were extended with atomic deal caps/claims and honest delivery promises.
3. **Business / GSTIN & quotes:**
   - `Warehouse` (`backend/app/models/locations.py`) had seller GSTIN; `invoice_pdf.py` was extended to render B2B Tax Invoices with buyer GSTIN, legal name, and billing address.

---

## §1. Data Model & Migrations

- **Migration `0043_round3a_bank_transfer`:**
  - Extended `ORDER_STATUSES` with `awaiting_bank_transfer` and `PAYMENT_METHODS` with `bank_transfer` across `orders`, `payments`, `checkout_sessions`, and `refunds`; made `payment_links.created_by_staff_id` nullable for automated shortfall links.
  - `bank_transfer_expectations`: `order_id` (unique), `reference` (`order_code`), `expected_paise`, `received_paise`, `status` (`awaiting | partially_paid | paid | overpaid | expired | cancelled`), `customer_utr`, `customer_utr_at`, `hold_expires_at`.
  - `bank_statement_imports`: `import_code` (`BSI-…`), `file_key`, `file_sha256` (unique), `profile`, `uploaded_by`, `row_count`, `credit_count`, `auto_matched`, `suggested`, `unmatched`, `skipped_duplicates`.
  - `bank_statement_lines`: `import_id`, `txn_date`, `value_date`, `amount_paise`, `narration`, `utr` (unique partial index where not null), `dedupe_hash` (unique partial index where `utr IS NULL`), `payer_name`, `raw` (JSONB), `status` (`auto_matched | suggested | unmatched | manually_matched | ignored | pending_approval`), `matched_expectation_id`.
  - `payment_matches` (append-only, `INSERT/SELECT` only): `line_id`, `expectation_id`, `method` (`auto_code | auto_utr | suggested_confirmed | manual`), `amount_paise`, `actor`, `reason`, `approved_by`.
- **Migration `0044_round3a_offers_reorder`:**
  - `offers` extended with `deal_stock_cap`, `deal_claimed`, `per_customer_limit`, `status` (`active | paused | exhausted | expired`).
  - `offer_claims`: `offer_id`, `order_id`, `customer_id`, `sku_id`, `qty`, `status` (`reserved | confirmed | released`), unique `(offer_id, order_id, sku_id)`.
  - `reorder_suggestions`: `sku_id`, `avg_daily_sales`, `days_left`, `suggested_qty`, `status` (`open | ordered | dismissed`), `decided_by`, `decision_reason`, `decided_at`.
- **Migration `0045_round3a_b2b_quotes`:**
  - `business_accounts`: `account_code` (`BA-…`), `customer_id` (unique), `gstin`, `legal_name`, `trade_name`, `billing_address` (JSONB), `state_code`, `contact_name`, `contact_phone`, `doc_key`, `status` (`pending | approved | rejected | suspended`), `reviewed_by`, `reviewed_at`, `reject_reason`; partial unique index on `gstin` where `status = 'approved'`.
  - `b2b_quotes`: `quote_code` (`QT-…`), `business_account_id`, `status` (`requested | priced | accepted | expired | declined | cancelled | converted`), `requested_lines` (JSONB), `preferred_date`, `delivery_address_id`, `customer_note`, `priced_lines` (JSONB), `delivery_fee_paise`, `staff_note`, `priced_by`, `priced_at`, `valid_until`, `accepted_at`, `order_id`, `source_quote_id`.
  - `b2b_quote_events` (append-only): `quote_id`, `event`, `actor_type`, `actor_id`, `note`.
  - `orders` extended with `business_account_id`, `quote_id`, `buyer_gstin`, `buyer_legal_name`, `buyer_billing_address`, `invoice_type` (`b2c | b2b`); `checkout_sessions` extended with `quote_id` (`source = 'quote'`).

---

## §2. API Routes (`/api/v1`)

- **Bank Transfer & Matching:**
  - Customer: `GET /me/orders/{order_code}/bank-transfer`, `POST /me/orders/{order_code}/bank-transfer/utr`.
  - Finance (`bank.import`, `bank.match`, `bank.view`, `bank.match.approve` for Finance Manager only): `POST /finance/bank-statements`, `GET /finance/bank-statements`, `GET /finance/bank-lines`, `GET /finance/bank-expectations`, `POST /finance/bank-lines/{id}/confirm`, `POST /finance/bank-lines/{id}/manual-match`, `POST /finance/bank-lines/{id}/ignore`, `POST /finance/bank-matches/{id}/approve`, `POST /finance/bank-matches/{id}/reject`, `GET /finance/bank-reconciliation`.
- **Offers, Honest Promise & Reorder:**
  - Public: `GET /catalogue/delivery-promise`.
  - Admin/Inventory: `POST /admin/offers/forecast` (`promotions.manage`), `GET /inventory/reorder-suggestions`, `POST /inventory/reorder-suggestions/{id}/mark-ordered`, `POST /inventory/reorder-suggestions/{id}/dismiss` (`reorder.manage`).
- **Business (B2B) Accounts & Quotes:**
  - Customer: `POST/PATCH /me/business-account`, `GET /me/business-account`, `POST /me/quotes`, `GET /me/quotes`, `GET /me/quotes/{quote_code}`, `POST /me/quotes/{quote_code}/accept`, `POST /me/quotes/{quote_code}/decline`, `POST /me/quotes/{quote_code}/reorder`.
  - Staff: `GET /b2b/applications` (`b2b.view`), `POST /b2b/applications/{id}/approve|reject|suspend` (`b2b.approve`), `GET /b2b/quotes` (`b2b.view`), `PUT /b2b/quotes/{code}/price` (`b2b.quote.price`), `POST /b2b/quotes/{code}/send|cancel` (`b2b.quote.price`).

---

## §3. Admin Settings & Background Jobs (ARQ)

- **Settings groups (`admin_settings`):**
  - `Bank transfer`: `bankTransfer.enabled`, `minOrderPaise` (₹10,000), `holdHours` (24), `accountName`/`accountNumber`/`ifsc`/`bankName`/`branch`, `closeMatchDays` (2), `managerApprovalAbovePaise` (₹50,000), `shortfallLinkHours` (24), `csvProfiles`.
  - `Offers & capacity`: `offers.defaultPerCustomerLimit` (2), `offers.forecastUpliftPct` (300), `capacity.packOrdersPerDay` (300), `reorder.lookbackDays` (7), `reorder.leadTimeDays` (3), `reorder.safetyDays` (2), `reorder.alertWhenDaysLeftBelow` (3).
  - `B2B`: `b2b.enabled`, `quoteValidHours` (48), `deepDiscountWarnPct` (25), `maxQuoteLines` (100).
- **ARQ Jobs (`backend/app/jobs/worker.py`):**
  - `expire_bank_transfer_holds` (every 10 min): cancels expired `awaiting` / `partially_paid` holds, releases stock, creates manual bank-transfer refund task for partial payments.
  - `bank_shortfall_followups` (hourly): reminds customers 6h before shortfall payment link expiry.
  - `compute_reorder_suggestions` (daily 06:00 IST): computes 7-day average sales & days-left per SKU, creates `reorder_suggestions`.
  - `expire_b2b_quotes` (hourly): marks `priced` quotes past `valid_until` as `expired`.

---

## §4. Edge Cases & Security Invariants

1. **Duplicate CSV & UTR protection:** `file_sha256` unique rejects re-uploading the same statement (`409`); `utr` unique partial index skips already-imported UTRs cleanly (`skippedDuplicates`).
2. **Overpay & Underpay:** Overpayment credits the customer's closed-loop `WalletLedger`; underpayment generates a 24h `PaymentLink` for the shortfall and holds picking until paid.
3. **Manual match > ₹50,000:** Enters `pending_approval` and requires `bank.match.approve` (**Finance Manager only**; Finance Executive gets `403`).
4. **Atomic deal caps:** `offer_claims` row locks `Offer` `FOR UPDATE` at checkout pay; excess quantity splits onto the normal price on the same line; phone-linked accounts share per-customer limit.
5. **GSTIN mod-36 & B2B checkout:** Validated on both client (`validateGstinClient`) and server (`validate_gstin`); quote checkout sessions lock quoted prices and block COD (`codEligible = false`).

---

## §5. How to Demo (Click Paths)

1. **Bank Transfer & Matching:**
   - Sign in as customer `+919876500301` → open `/orders/HM-261229-9001` → view **Bank transfer** card (copy reference/details, submit 12–22 char UTR).
   - Sign in as Finance Executive (`FIN-202`) → `/portal/bank-matching` → upload `backend/app/seed/samples/bank_statement_demo.csv` → inspect Auto-matched, Needs a look (confirm suggested), and Unmatched (link to order).
2. **Deal Caps, Honest Promise & Reorder Radar:**
   - Browse `/shop` or `/deals` → see `DealMeter` ("70% claimed · 15 left") and `DeliveryPromiseBadge` ("Arrives tomorrow…").
   - Sign in as Catalogue Manager / Admin → `/admin/promotions` → open Sale Simulator (`POST /admin/offers/forecast`).
   - Sign in as Inventory Officer → `/portal/inventory/reorder` → review 3 seeded reorder suggestions → Mark ordered or Dismiss.
3. **Business (B2B) Orders:**
   - Customer `+919876500302` has a pending application on `/bulk`; Finance Manager (`FIN-201`) approves on `/portal/b2b/approvals`.
   - Customer `+919876500303` opens `/account/business` → views `QT-DEMO-0001` → clicks **Accept & pay** → checks out via Bank transfer (COD disabled) → sees **GST invoice (B2B)** badge on `/orders/{orderCode}`.
   - Operations Manager (`OPS-301`) opens `/portal/b2b/quotes` → prices `QT-DEMO-0002` (bulk % off, >25% amber warning requiring note) → Save & Send quote.
