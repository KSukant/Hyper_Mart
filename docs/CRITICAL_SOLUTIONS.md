# HyperMart Critical Solutions (Parts 1–6)

## §0 Reuse Inventory

Before adding new tables or services, the following existing modules and tables are reused across Parts 1–6:

- **Shared Time & Settings:**
  - `app/core/time.py` (`IST`, `now_ist()`, `today_ist()`, `to_ist()`, `format_ist()`)
  - `admin_settings` + `get_effective_settings()` (`app/services/pricing_engine.py`)
  - `audit_log` + `next_business_code()` (`app/core/ids.py`)
- **Part 1 (Morning Basket Subscriptions):**
  - `wallet_ledger` (`app/models/wallet.py`) for prepaid wallet balance, top-up credits, and per-order delivery debits
  - `RazorpayGateway` + `payment_service.py` (`start_online_payment`, `verify_browser_payment`, `apply_webhook_event`) for wallet top-ups
  - `inventory_service.py` (`reserve_stock`, `release_reservation`, `restock_return`)
  - `delivery_slots` & `slot_bookings` (`app/models/locations.py`) with a new `subscription_morning` slot type (`05:00–07:00`)
  - `/api/v1/uploads/pod` & `ProofOfDelivery` for morning drop photos
  - `invoice_pdf.py` for monthly subscription statements (`?format=pdf`)
  - `notification_service.py` (`enqueue_event`) + ARQ worker (`app/jobs/worker.py`)
- **Part 2 (Fake COD Protection):**
  - `checkout_v2_service.py` + `payment_service.py` for 20% advance online split + COD remainder
  - `delivery_attempts` (`app/models/delivery.py`) for failed-attempt reason chips
  - `support_cases` (`app/models/support.py`) for `cod_appeal` cases
  - Batch 4 COD→UPI switch (`pay-online` on order)
  - `notification_service.py` + ARQ worker (`cron` every 5 min for auto-cancel)
- **Part 3 (Transit Damage Proof):**
  - `/api/v1/uploads/staff` & `/api/v1/uploads/support-photo` (magic bytes, EXIF strip, resize)
  - `fulfilment_service.py` (`packages`, packing flow) & `delivery_service.py` (pickup, open-box at door, POD)
  - `support_cases` (`transit_damage`) & `inventory_service.py` (`stock_movements`, `damaged` marking, `reserve_stock` for ₹0 replacement)
- **Part 4 (Warranty & Brand Claims):**
  - `invoice_pdf.py` for warranty claim pack PDF (`/me/claims/{wc}/pack.pdf`)
  - `delivery_service.py` (`delivered` / `opened_ok` hook) to auto-create `warranty_records`
  - `support_cases` / `/portal/warranty-repair` + `notification_service.py` + ARQ daily job
- **Part 5 (Phone Exchange):**
  - `checkout_v2_service.py` (`checkout_sessions` quote summary & `pay_checkout_session`)
  - `delivery_service.py` + Batch 4 COD→UPI flow for doorstep revision difference collection
  - `invoice_pdf.py` for handover receipt PDF + `notification_service.py`
- **Part 6 (Restricted Goods & Split Shipments):**
  - `products.handling` (`catalogue.py`), `delivery_slots` (`locations.py`), `delivery_partners` (`delivery.py`)
  - `checkout_v2_service.py` (`_build_session_quote`, `patch_checkout_session`, `pay_checkout_session`)
  - `fulfilment_service.py` (package grouping), `delivery_service.py` (vehicle-validated assignment)

---

## Part 1 — Morning Basket Subscriptions (5–7 AM Daily Essentials)
- **Migration:** `0029_critical_part1_subscriptions` (`products.subscribable`, `delivery_slots.slot_type`, `s-sub-05` `5 AM – 7 AM`, `subscriptions`, `subscription_items`, `subscription_day_overrides`, `subscription_pauses`, `subscription_runs` [append-only], `wallet_topups`).
- **Backend:** `app/models/subscriptions.py`, `app/services/subscription_service.py`, `app/api/v1/subscriptions.py`, `app/jobs/worker.py` (`run_subscription_cutoff` 22:00 IST, `run_low_balance_alerts` 18:00 IST), `app/services/delivery_service.py` (morning drop skips OTP, requires drop photo, smart-pause prompt after consecutive door-locked failures).
- **Permissions:** `subscriptions.view` (`super_admin`, `operations_manager`).
- **Frontend:** `src/lib/api/subscriptions.ts`, `src/components/product/SubscribeMorningSheet.tsx`, `src/pages/account/subscriptions/page.tsx` (`/account/subscriptions`), `src/pages/admin/subscriptions/page.tsx` (`/admin/subscriptions`), Morning Run section in `DeliveryHubPanel`, `subscribable` checkbox in Admin product editor, `SubscriptionGroup` in `AdminSettingsForm`.

## Part 2 — Fake COD Protection (Trust Score, 20% Advance, Confirm Window)
- **Migration:** `0030_part2_fake_cod` (`customer_trust`, `trust_events` [append-only], `cod_confirm_tokens`, `orders` COD confirmation & advance/due columns, `delivery_attempts.reason_code`).
- **Backend:** `app/models/trust.py`, `app/services/cod_protection_service.py`, `app/api/v1/cod_protection.py`, hooks in `checkout_v2_service.py` (20% advance split on `caution` or > ₹3,000, `prepaid_only` block, COD confirm token on > ₹1,500) and `delivery_service.py` (+10 on COD delivered, -25 on `no_show` / `fake_refusal` / `cash_not_ready`), ARQ jobs in `app/jobs/worker.py` (`cancel_unconfirmed_cod_orders` every 5 min, `nightly_trust_recovery` daily).
- **Permissions:** `cod.protection.manage` (`super_admin`, `operations_manager`).
- **Frontend:** `src/lib/api/codProtection.ts`, Checkout v2 20% advance / prepaid-only banner (`src/pages/checkout/[code]/page.tsx`), Order detail COD confirm card (`src/pages/orders/[id]/page.tsx`), Rider no-show chip (`src/components/hub/HubPanels.tsx`), Operations COD Protection portal (`src/pages/portal/cod-protection/page.tsx`).

## Part 3 — Transit Damage Proof (Chain of Proof)
- **Migration:** `0031_part3_damage_proof` (`products.requires_serial`, `open_box_required`, `pack_photo_required`; `order_items.open_box_status`; `stock_serials`, `custody_checkpoints` [append-only], `damage_cases`).
- **Backend:** `app/models/custody.py`, `app/services/custody_service.py`, `app/api/v1/custody.py` (pack proof, rider pickup proof, open-box decision, 24h customer damage claim with serial mismatch detection, support custody timeline & decision, inventory serial registration).
- **Permissions:** `damage.decide` (`super_admin`, `support_lead`, `operations_manager`).
- **Frontend:** `src/lib/api/custody.ts`, Support Transit Damage Cases portal (`src/pages/portal/damage-cases/page.tsx`).

## Part 4 — Warranty & Brand Claims
- **Migration:** `0032_part4_warranty` (`warranty_templates`, `warranty_records`, `warranty_claims`, `warranty_claim_events` [append-only]).
- **Backend:** `app/models/warranty.py`, `app/services/warranty_service.py`, `app/api/v1/warranty.py`, auto-create on `delivered` in `delivery_service.py`, daily expiry/reminder ARQ job `daily_warranty_reminders`, ReportLab claim pack PDF (`/me/claims/{code}/pack.pdf`).
- **Permissions:** `warranty.manage` (`super_admin`, `support_lead`, `support_agent`).
- **Frontend:** `src/lib/api/warranty.ts`, `/account/devices` (`src/pages/account/devices/page.tsx`), Support Warranty Claims Queue (`src/pages/portal/warranty-repair/page.tsx`).

## Part 5 — Phone Exchange (Fair Price + Safe Handover)
- **Migration:** `0033_part5_phone_exchange` (`exchange_rate_cards`, `exchange_deductions`, `exchange_quotes`, `exchange_handover_receipts`, `checkout_sessions.exchange_quote_code` & `exchange_credit_paise`).
- **Backend:** `app/models/exchange.py`, `app/services/exchange_service.py` (Luhn IMEI check, 5-question deduction quote, 48h expiry, rider inspect + SSE `exchange.revised`, customer accept/reject, reset checklist + handover receipt PDF), `app/api/v1/exchange.py`, wired into `checkout_v2_service.py` and `worker.py` (`expire_exchange_quotes`).
- **Frontend:** `src/lib/api/exchange.ts`.

## Part 6 — Restricted Goods & Split Shipments (Bikes + Vans)
- **Migration:** `0034_part6_shipments` (`delivery_slots.vehicle_type`, `s-van-10` & `s-van-16` van slots, `staff.vehicle_type`, `courier_rules`, `order_shipments`).
- **Backend:** `app/models/shipments.py`, `app/services/shipment_service.py` (bike/van split planner, 12–4 PM heat block, separate-bag flag, vehicle-validated assignment), `app/api/v1/shipments.py`, wired into `checkout_v2_service.py`.
- **Frontend:** `src/lib/api/shipments.ts`, split shipment badges & timeline on order detail.

## How to Demo (Parts 1–6)
1. **Morning Basket Subscriptions (Part 1):** Open a subscribable food product (e.g. `/product/fresh-tomatoes`) → click **Subscribe · Morning Basket (5–7 AM)** → manage wallet, tomorrow's basket, calendar, and statement PDF at `/account/subscriptions`; Ops/Admin overview at `/admin/subscriptions`.
2. **Fake COD Protection (Part 2):** `GET /api/v1/me/cod-trust` + Checkout v2 `/checkout/{code}` shows 20% advance split for `caution` / > ₹3,000 orders or prepaid-only block for `prepaid_only`; Ops override at `/portal/cod-protection`.
3. **Transit Damage Proof (Part 3):** Pack photos + serial scan (`POST /fulfilment/packing/{code}/custody-proof`), customer 24h claim + serial mismatch check on `/orders/{id}`, Support decision at `/portal/damage-cases`.
4. **Warranty & Brand Claims (Part 4):** Auto-created on electronics delivery; customer views cards, opens claims, and downloads Claim Pack PDF at `/account/devices`; Support queue at `/portal/warranty-repair`.
5. **Phone Exchange (Part 5):** Rate cards & Luhn IMEI quote via `POST /me/exchange/quotes`, apply `exchangeQuoteCode` in Checkout v2, doorstep inspect/revise & handover receipt PDF.
6. **Restricted Goods & Split Shipments (Part 6):** Checkout v2 `shipmentPlan` splits `heavy`/`restricted_flammable` items onto van slots (`s-van-10`, `s-van-16`) with single delivery fee; `POST /operations/shipments/{code}/assign` enforces `vehicle_type`.
