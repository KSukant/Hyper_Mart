# Round 3A: Bank Transfer Matching · Sale/Offer Limits · Business (B2B) Orders

## §0. Existing Codebase Inventory (Step 0)

1. **Bank transfer & payment matching:**
   - `Payment` / `PaymentAttempt` (`backend/app/models/payments.py`, `backend/app/services/payment_service.py`) handle Razorpay online payments (`upi`, `card`, `netbanking`, `wallet`) and COD (`cod`).
   - `PAYMENT_METHODS` in `backend/app/models/enums.py` does **not** yet include `bank_transfer`, and `ORDER_STATUSES` does **not** yet include `awaiting_bank_transfer`.
   - `WalletLedger` (`backend/app/models/wallet.py`) exists as an append-only closed-loop wallet ledger; `refund_service.py` handles refunds.
   - `PaymentLink` + `/pay/{token}` (`backend/app/models/phone_orders.py`, `src/pages/pay/[token]/page.tsx`) exist from Phone Orders and can be reused for bank-transfer shortfall links.
   - **Missing (Part 1):** `bank_transfer_expectations`, `bank_statement_imports`, `bank_statement_lines`, `payment_matches`, CSV import/matching engine, UTR submission, shortfall/overpay handling, expiry/followup ARQ jobs, Finance Bank Matching Board UI, and Order page Bank Transfer hero card.
2. **Offers (fields & how they apply):**
   - `Offer` (`backend/app/models/catalogue.py`) already has `offer_code`, `product_code`, `city_codes`, `offer_type`, `label`, `discount_pct`, `member_extra_pct`, `starts_at`, `ends_at`, `stock_limit`, `claimed_count`, `per_customer_limit`, `stackable`, `active`.
   - **Missing (Part 2):** `deal_stock_cap` / `deal_claimed` / `status` (`exhausted`), `offer_claims` table for atomic per-customer & per-offer tracking across phone-linked accounts, split-line normal-price overflow in `checkout_v2_service.py`/`pricing_engine.py`, `offers.forecast` / Sale Simulator, and Deal Meter UI.
3. **Slot capacity → delivery promise:**
   - `DeliverySlot` and `SlotBooking` (`backend/app/models/locations.py`) track per-warehouse, per-date slot capacities (`GET /api/v1/locations/slots`).
   - **Missing (Part 2):** `next_available_promise(sku_ids, address/zone)` with 60s zone cache and promise badges ("Arrives tomorrow 7–9 AM" / "Arrives Fri, 2 Jan" + tooltip) across catalogue/product/cart/checkout.
4. **Purchase orders & reorder suggestions:**
   - `backend/app/models/inventory.py` has `Bin`, `StockLevel`, `StockBatch`, `StockMovement`, `StockAdjustment`, `StockReservation` — **no** `PurchaseOrder` table exists yet in backend models (only a placeholder `/portal/purchase-orders` UI page).
   - **Missing (Part 2):** `reorder_suggestions` table, daily 6:00 IST ARQ job, Inventory Officer "Reorder radar" UI (with "Mark ordered" / "Dismiss").
5. **Business / GSTIN fields, quotes, and `/bulk`:**
   - `Warehouse` (`backend/app/models/locations.py`) has a seller `gstin` field; `invoice_pdf.py` renders B2C PDF invoices (`render_invoice_pdf_bytes`).
   - `src/pages/bulk/page.tsx` currently renders `<ComingSoon title="Bulk and business orders" />`.
   - **Missing (Part 3):** `business_accounts`, `b2b_quotes`, `b2b_quote_events`, `orders` B2B buyer GSTIN/legal name/billing address/invoice_type/quote_id columns, GSTIN mod-36 checksum validation, B2B Tax Invoice in `invoice_pdf.py`, `/bulk` Business Orders landing, `/account/business` Business Hub, and Staff Approvals + Quote Desk UIs.
