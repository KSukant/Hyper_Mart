# HyperMart — Problem-by-Problem Solution Audit

**Baseline:** Tag `phase-10-complete` (`D:/hypermart-web/hypermart-web`)  
**Current status:** as of 2026-12-25 (tag `round2-solutions-complete`): 26 `REAL`, 12 `PARTIAL`, 2 `FRONTEND-ONLY`, 0 `MISSING`. Plain-words summary: `PROJECT_STATUS.md`. Go-live steps: `DEPLOY_CHECKLIST.md`. Team decisions (skipped for now, on hold, kept as is) are shown as **Decision** labels next to the code status; they do not change the code status.  
**Business Model:** Single-seller e-commerce + retail management, Coimbatore only, single warehouse (`wh-cbe-01`).  
**Domains:** Food & Groceries, Fashion & Apparel, Beauty & Personal Care, Electronics & Appliances.  
**Stack:** React 19 + TypeScript + Vite (`src/`) | FastAPI + PostgreSQL 16 + Redis 7 + ARQ (`backend/`).

---

## Status Counts (40 Groups)

Current status is as of 2026-12-25. The last column is the original Phase 10 audit.

| Status | Now | Phase 10 baseline |
|---|---:|---:|
| `REAL` | 26 | 6 |
| `PARTIAL` | 12 | 22 |
| `FRONTEND-ONLY` | 2 | 9 |
| `SIMULATED` | 0 *(SMS inside Group 8 is still simulated via the dev inbox)* | 0 *(same note)* |
| `MISSING` | 0 | 3 |
| **Total** | **40** | **40** |

These counts describe the **code**. Team decisions do not change them. Decision labels as of 2026-12-25:

| Decision label | Group | Code status |
|---|---|---|
| Skipped for now (needs client accounts) | 1 Seller presence & listing sync | `FRONTEND-ONLY` |
| Kept as is (team decision: legal/real reviews handled by team; judged on UX only) | 5 Shop trust & credentials | `FRONTEND-ONLY` |
| Partial — WhatsApp/SMS skipped for now (needs client accounts) | 8 Customer messaging | `PARTIAL` |
| Partial — solution under discussion | 9 Checkout + assisted/multichannel orders | `PARTIAL` |
| On hold (owner decision) | 39 Cold chain | `PARTIAL` |
| On hold (owner decision) | 40 Usable quantity (produce) | `PARTIAL` |

---

## 1. Summary Table

| # | Group | Label | Status | Solution weak? (Y/N) | Effort | Priority |
|---:|---|---|---|---|---|---|
| 1 | Seller presence & listing sync | Mandatory | FRONTEND-ONLY — Skipped for now (needs client accounts) | Y | M | Mandatory |
| 2 | Local-intent discovery | Mandatory | PARTIAL | Y | M | Mandatory |
| 3 | Storefront media, contact & maker profile | Mandatory | REAL (was PARTIAL) | N | S | Mandatory |
| 4 | Serviceability, shipping & price quote | Mandatory / Medium | REAL | N | S | Mandatory |
| 5 | Shop trust & credentials | Mandatory / High | FRONTEND-ONLY — Kept as is (team decision: legal/real reviews handled by team; judged on UX only) | Y | M | Mandatory |
| 6 | Beauty safety, suitability & trial | Mandatory / High / Medium / Low | REAL (was PARTIAL) | Y | M | Mandatory |
| 7 | Saleable inventory ledger | Mandatory / Low | REAL | N | S | Mandatory |
| 8 | Customer messaging | Mandatory / High | PARTIAL — WhatsApp/SMS skipped for now (needs client accounts) | Y | M | Mandatory |
| 9 | Checkout + assisted/multichannel orders | Mandatory / Medium | PARTIAL — solution under discussion | N | M | Mandatory |
| 10 | Return pickup verification | Mandatory | REAL (was PARTIAL) | N | M | Mandatory |
| 11 | Payment ledger | High | PARTIAL | N | M | High |
| 12 | Repeat customers & subscriptions | Medium | REAL (was FRONTEND-ONLY) | Y | L | Medium |
| 13 | Packing list & variant check | Mandatory | REAL | N | S | Mandatory |
| 14 | Address & access | High / Low | REAL (was PARTIAL) | N | S | High |
| 15 | Special orders: B2B, gifts, rental | Low | PARTIAL | N | M | Low |
| 16 | Pickup readiness | Mandatory / Medium | PARTIAL | N | M | Mandatory |
| 17 | Delivery slot & COD first attempt | High | REAL (was PARTIAL) | N | M | High |
| 18 | Promotion capacity, reorder & special sizes | High / Medium | PARTIAL | N | M | High |
| 19 | Refund tracker | Medium | REAL | N | S | Medium |
| 20 | Cancel/modify & substitution | High / Medium | REAL (was PARTIAL) | Y | M | High |
| 21 | Advance-payment trust & fake COD | High | REAL (was PARTIAL) | Y | M | High |
| 22 | Return policy matrix | Mandatory / Medium | REAL (was PARTIAL) | Y | S | Mandatory |
| 23 | Protective packing & heat-sensitive | High / Medium | PARTIAL | N | M | High |
| 24 | Batch, expiry & shelf life | Medium | REAL | N | S | Medium |
| 25 | Invoice & complaints hub | Mandatory | REAL | N | S | Mandatory |
| 26 | Courier-restricted goods | Medium | REAL (was MISSING) | Y | S | Medium |
| 27 | Heavy items | Medium | REAL (was PARTIAL) | N | S | Medium |
| 28 | Exchange value & phone data privacy | Medium | REAL (was FRONTEND-ONLY) | Y | M | Medium |
| 29 | Fit, feel, colour & shade | High / Medium | REAL (was FRONTEND-ONLY) | N | M | High |
| 30 | Electronics "Best for" | High | REAL (was FRONTEND-ONLY) | Y | S | High |
| 31 | Appliance fit & installation | Medium / High | PARTIAL | N | M | High |
| 32 | Warranty evidence | Medium | REAL (was MISSING) | Y | M | Medium |
| 33 | Transit damage chain of custody | High | REAL (was MISSING) | Y | M | High |
| 34 | Repair tracking | Medium | PARTIAL | N | M | Medium |
| 35 | Accessory compatibility | High | REAL (was FRONTEND-ONLY) | Y | S | High |
| 36 | Ownership cost & beauty claims | Low / Medium | REAL (was FRONTEND-ONLY) | Y | S | Medium |
| 37 | Usage & routine conflicts | Medium | REAL (was FRONTEND-ONLY) | Y | S | Medium |
| 38 | Produce grading & ripeness | High | REAL (was PARTIAL) | N | S | High |
| 39 | Cold chain | High | PARTIAL — On hold (owner decision) | Y | M | High |
| 40 | Usable quantity (produce) | Low | PARTIAL — On hold (owner decision) | N | S | Low |

---

## 2. Detailed Audit by Group (1–40)

*Written at the Phase 10 baseline and kept for history. Where a group has changed since, its **Status** line shows the current status and a **Now** line says what was built. The other bullets are the original audit text. A **Decision** line marks a team decision (skipped, on hold, kept as is, under discussion); the text under it is kept for history.*

### 1. Seller presence & listing sync
- **Files:** `src/components/layout/Footer.tsx`, `src/pages/help/page.tsx`; no backend channel-sync models or routes.
- **Status:** `FRONTEND-ONLY`
- **Decision (2026-12-25):** Skipped for now (needs client accounts).
- **Gap vs target:** No verified single-seller profile/QR mini-store generator, no Google Business / ONDC / social feed export or publish-status (`Draft/Submitted/Published/Rejected/Needs Action`) exception queue.
- **Solution weak?** **Yes** — Multi-seller marketplace connectors aren't needed for a single-seller shop, but having zero store QR / Google Business feed / ONDC catalog export leaves local discovery disconnected.
- **Improvement:** Add a single-seller `seller_profile` settings record + QR code generator and downloadable ONDC/Google Merchant feed export in Admin.
- **Effort:** M | **Priority:** Mandatory

### 2. Local-intent discovery
- **Files:** `src/pages/search/page.tsx`, `src/pages/category/[department]/page.tsx`, `src/components/services/ElectronicsServicesView.tsx`; `backend/app/api/v1/catalogue.py`, `backend/app/api/v1/locations.py`.
- **Status:** `PARTIAL`
- **Gap vs target:** Product search and Coimbatore pincode serviceability are real, but repair/exchange/refurbished discovery (`ElectronicsServicesView.tsx`) is static frontend and there are no controlled service/regional-food tags or area+service ranking.
- **Solution weak?** **Yes** — Customers searching for local repair/refurbished/homemade regional food see static tabs rather than live Coimbatore availability.
- **Improvement:** Add controlled service/regional tags on `products` and back `ElectronicsServicesView` with live serviceability/catalogue queries.
- **Effort:** M | **Priority:** Mandatory

### 3. Storefront media, contact & maker profile
- **Files:** `src/components/pdp/ProductMediaGallery.tsx`, `src/pages/product/[slug]/panels.tsx`, `src/pages/help/page.tsx`, `src/pages/help/complaint/page.tsx`; `backend/app/api/v1/uploads.py`, `backend/app/models/catalogue.py` (`product_images`).
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4: product video, "Made by" maker card and product Q&A with Support "publish as public answer" (migration `0021`; see `BATCH4_NOTES.md`).
- **Gap vs target:** Multi-image product gallery, admin image upload, and Help Center complaints are real; video support, maker photo/story DB fields, and FAQ-to-seller-question routing are missing/static.
- **Solution weak?** No.
- **Improvement:** Add `maker_story`, `video_url`, and `faqs` JSON fields to `products` + an "Ask a question" button routing unanswered questions to `support_cases`.
- **Effort:** S | **Priority:** Mandatory

### 4. Serviceability, shipping & price quote
- **Files:** `src/pages/checkout/page.tsx`, `src/lib/pricing.ts`, `src/lib/delivery.ts`, `src/pages/admin/locations/page.tsx`; `backend/app/api/v1/locations.py`, `pricing.py`, `admin_locations.py`, `admin_catalogue.py`, `backend/app/services/pricing_engine.py`.
- **Status:** `REAL`
- **Gap vs target:** Coimbatore pincode check, fee breakdown, server-side `quote_cart`, and bulk/approval price updates are real; bulk supplier-margin CSV import and explicit Pickup-Only quote mode are minor gaps.
- **Solution weak?** No.
- **Improvement:** Add bulk supplier CSV import with margin validation into `price_approval_requests`.
- **Effort:** S | **Priority:** Mandatory

### 5. Shop trust & credentials
- **Files:** `src/components/pdp/ReviewsPanel.tsx`, `src/components/pdp/DomainTrustCard.tsx`, `src/components/pdp/modals/BeautyTrustModal.tsx`; no `reviews` or `seller_documents` tables in `backend/app/models/`.
- **Status:** `FRONTEND-ONLY`
- **Now (2026-12-25):** Status unchanged. Delivered-order feedback chips now exist (Batch 4), but they feed fit and skin insights, not shop reviews. The reviews panel and trust badges are still static; there are no seller documents or expiry alerts.
- **Decision (2026-12-25):** Kept as is (team decision: legal/real reviews handled by team; judged on UX only).
- **Gap vs target:** Reviews, FSSAI/GST badges, and beauty authenticity certificates are static UI/toasts; no post-delivery review collection, document upload/verification workflow, or expiry alerts.
- **Solution weak?** **Yes** — Displaying static "verified" / "3 documents on file" trust claims without real stored documents or expiry checks is a compliance and trust risk.
- **Improvement:** Add `reviews` (gated to delivered `orders`) and `seller_documents` (type, number, expiry, file key, staff-verified badge) tables + Admin verification UI.
- **Effort:** M | **Priority:** Mandatory

### 6. Beauty safety, suitability & trial
- **Files:** `src/pages/product/[slug]/panels.tsx`, `src/components/pdp/modals/SuitabilityModal.tsx`, `IngredientsAndSafetyModal.tsx`, `SampleOrFullSizeModal.tsx`; `backend/app/models/catalogue.py`.
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4: customer profile, delivered-order feedback chips and the "People like you" insight (shown only when at least 5 answers exist), plus the "Suited to" chip on beauty cards (migration `0020`).
- **Gap vs target:** Patch-test steps and `"HyperMart does not certify any product as allergen-free"` disclaimer exist, but suitability/match claims (`SuitabilityModal`, `ShadeAndSuitabilityModal`) are static, lack brand-stated wording/OCR prefill, buyer `"suited me / didn't suit me"` tags, and trial-size SKU linkage.
- **Solution weak?** **Yes** — Confirmed known issue: personal/routine match claims risk over-promising without brand-stated source backing.
- **Improvement:** Replace personal match scores with brand-stated suitability fields on `products.attrs` and add buyer `"suited me / didn't suit me"` feedback tags on delivered orders.
- **Effort:** M | **Priority:** Mandatory

### 7. Saleable inventory ledger
- **Files:** `src/pages/portal/inventory/page.tsx`, `src/pages/warehouse/inventory/*`; `backend/app/models/inventory.py` (`stock_levels`, `stock_batches`, `stock_movements`, `stock_adjustments`, `stock_reservations`), `backend/app/services/inventory_service.py`.
- **Status:** `REAL`
- **Gap vs target:** Append-only `stock_movements`, row-locked `stock_reservations`, damaged/adjustment approvals, and non-saleable exclusion work end-to-end; WhatsApp/CSV bulk adjustment intake is a minor gap.
- **Solution weak?** No.
- **Improvement:** Add CSV bulk stock-adjustment upload in Inventory Officer workspace.
- **Effort:** S | **Priority:** Mandatory

### 8. Customer messaging
- **Files:** `src/pages/admin/outbox/page.tsx`, `src/components/admin/AdminOutboxPanel.tsx`; `backend/app/services/notification_service.py`, `backend/app/integrations/msg91.py`, `email_resend.py`, `backend/app/models/governance.py` (`notification_outbox`, `notification_preferences`).
- **Status:** `PARTIAL`
- **Decision (2026-12-25):** Partial — WhatsApp/SMS skipped for now (needs client accounts).
- **Gap vs target:** In-app notifications, SSE, and SMTP email outbox are real, but SMS order updates go to `hm:dev:sms_inbox` (`SIMULATED`), WhatsApp Business messaging is missing, and language switching only translates menu labels (not product data or messages).
- **Solution weak?** **Yes** — Confirmed known issue: simulated SMS/WhatsApp order updates and untranslated messages fail non-English Coimbatore shoppers.
- **Improvement:** Wire WhatsApp Business template dispatch into `notification_outbox` with customer `preferred_language` templates and business-hours/quiet-hours routing.
- **Effort:** M | **Priority:** Mandatory

### 9. Checkout + assisted/multichannel orders
- **Files:** `src/pages/checkout/[code]/page.tsx`, `src/pages/portal/phone-orders/new/page.tsx`, `src/pages/portal/phone-orders/page.tsx`, `src/pages/pay/[token]/page.tsx`; `backend/app/api/v1/checkout_v2.py`, `backend/app/api/v1/phone_orders.py`, `backend/app/services/phone_orders_service.py`.
- **Status:** `REAL` *(was `PARTIAL` at baseline)*
- **Now:** Web checkout v2, Razorpay/COD, and "Order on call" phone-order desk (`order_assistant` role, masked lookup, customer OTP confirmation, COD trust gate, payment links `/pay/{token}`, duplicate detection, 5-min cancel window, ARQ draft/link expiry) are all `REAL`. See `docs/PHONE_ORDERS.md`.

### 10. Return pickup verification
- **Files:** `src/pages/delivery-partner/returns/page.tsx`, `src/pages/warehouse/returns/*`; `backend/app/models/returns.py`, `backend/app/api/v1/returns.py`.
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Round 2 Part 2: pickup QR and 6-digit code, rider checklist with photos and serial check, customer handover tap or OTP, mismatch hold, warehouse QC queue (migration `0038`).
- **Gap vs target:** Reverse pickup assignment and condition selection exist, but lack QR scan, customer handover confirmation, and mandatory photo evidence on high-value/damaged/disputed returns.
- **Solution weak?** No.
- **Improvement:** Require `upload_pod_photo` + checklist fields (`countOk`, `sealIntact`, `accessoriesOk`) on `collectReturnPickup` for high-value/damaged returns.
- **Effort:** M | **Priority:** Mandatory

### 11. Payment ledger
- **Files:** `src/components/portal/FinancePanels.tsx`, `src/pages/portal/payment-ledger/page.tsx`, `cod-settlement/page.tsx`; `backend/app/models/payments.py`, `cod.py`, `backend/app/services/payment_service.py`, `cod_service.py`.
- **Status:** `PARTIAL`
- **Gap vs target:** Gateway-confirmed idempotent ledger, duplicate-payment block, and COD collection/deposit/settlement are `REAL`; direct bank-transfer/UPI CSV & SMS UTR auto-matching with an unmatched queue is `MISSING`.
- **Solution weak?** No.
- **Improvement:** Add bank-statement CSV import in Finance to match UTRs against pending orders and flag unmatched entries.
- **Effort:** M | **Priority:** High

### 12. Repeat customers & subscriptions
- **Files:** `src/components/pdp/modals/SubscribeAndRepeatModal.tsx`, `src/pages/account/[slug]/page.tsx` (`<ComingSoon>` for `subscriptions`); no `subscriptions` table in `backend/app/models/`.
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Critical Part 1: Morning Basket subscriptions with wallet, pause and skip, a 22:00 cutoff job and the rider morning run (migration `0029`).
- **Gap vs target:** Modal is static/toast-only and `/account/subscriptions` is a placeholder; no pause/resume/skip before cutoff, packing integration, or delivered-day billing.
- **Solution weak?** **Yes** — Daily milk/produce subscriptions are a core grocery retention workflow and currently do nothing.
- **Improvement:** Add `subscriptions` + `subscription_skips` tables and a daily ARQ cron generating confirmed orders before cutoff.
- **Effort:** L | **Priority:** Medium

### 13. Packing list & variant check
- **Files:** `src/components/hub/WorkerDesk.tsx`, `src/pages/warehouse/worker/packer/*`, `picker/*`; `backend/app/models/fulfilment.py`, `backend/app/services/fulfilment_service.py`.
- **Status:** `REAL`
- **Gap vs target:** Daily pick/pack tasks, barcode/SKU scan checks, shortage handling, and multi-package labels are real; optional packing photo for high-value/look-alike SKUs is a minor gap.
- **Solution weak?** No.
- **Improvement:** Add optional `packing_photo_key` on `packages` for high-value SKUs.
- **Effort:** S | **Priority:** Mandatory

### 14. Address & access
- **Files:** `src/pages/checkout/page.tsx`, `src/pages/account/page.tsx`; `backend/app/models/identity.py` (`customer_addresses` with `floor`, `lift`, `doorstep_handover`, `gate_note`).
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 8: rider "I'm at the gate" tap, customer 1-tap reply, public Guard Pass `/pass/:token`, Coimbatore map pin on addresses (migration `0025`).
- **Gap vs target:** Reusable address profile and access fields are real; map-pin vs pincode cross-check and delivery partner "Arrived" tap notification + reschedule are missing.
- **Solution weak?** No.
- **Improvement:** Add `POST /delivery/{code}/arrived` to notify customer (with retry/reschedule fallback) and optional lat/lng bounds check against Coimbatore pincodes.
- **Effort:** S | **Priority:** High

### 15. Special orders: B2B, gifts, rental
- **Files:** `src/pages/checkout/page.tsx` (gift fields), `src/pages/bulk/page.tsx` (`<ComingSoon>`), `src/pages/product/[slug]/panels.tsx` (`RentDialog` toast-only).
- **Status:** `PARTIAL`
- **Gap vs target:** Gift recipient/message/hide-price in checkout is `REAL`; B2B quantity tiers + GSTIN auto-quote (`/bulk`) and WhatsApp-prefilled rental enquiry are `MISSING`/`FRONTEND-ONLY`.
- **Solution weak?** No.
- **Improvement:** Wire `RentDialog` to a pre-filled WhatsApp enquiry link and add GSTIN + tiered B2B pricing on `quotes`.
- **Effort:** M | **Priority:** Low

### 16. Pickup readiness
- **Files:** `src/pages/portal/warehouse-readiness/page.tsx`, `src/pages/warehouse/courier/*`; `backend/app/models/delivery.py`, `backend/app/services/delivery_service.py`.
- **Status:** `PARTIAL`
- **Gap vs target:** Dispatch queue and handover ledger are real; automated ready-by prep-time calculation and missed-pickup alerts/rescheduling for external couriers are missing.
- **Solution weak?** No.
- **Improvement:** Add `ready_by_at` on orders and an ARQ check alerting Operations if `ready_for_dispatch` is uncollected past window.
- **Effort:** M | **Priority:** Mandatory

### 17. Delivery slot & COD first attempt
- **Files:** `src/pages/checkout/page.tsx`, `src/pages/delivery-partner/tasks/*`; `backend/app/models/locations.py` (`delivery_slots`, `slot_bookings`), `delivery.py` (`delivery_attempts`).
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 9 and Critical Part 2: smart slot nudge ("I'll be home" / "Reschedule" / "Pay online") and the COD confirm window (migrations `0026`, `0030`).
- **Gap vs target:** Slot picker and failed-attempt reattempt/RTO are real; pre-delivery reminder with "Confirm / Change time / Can't receive" hold before dispatch is missing.
- **Solution weak?** No.
- **Improvement:** Add a pre-slot reminder notification with customer hold/reschedule action that pauses dispatch before partner departure.
- **Effort:** M | **Priority:** High

### 18. Promotion capacity, reorder & special sizes
- **Files:** `src/pages/admin/promotions/page.tsx`, `src/components/pdp/modals/NotifyMeModal.tsx`; `backend/app/models/catalogue.py` (`offers`), `backend/app/jobs/scheduled_jobs.py` (`scan_low_stock_alerts_in_session`).
- **Status:** `PARTIAL`
- **Gap vs target:** Offers and low-stock cron alerts are real; daily promo capacity cap/queue and "Request this size" counter (`NotifyMeModal` is toast-only) are missing.
- **Solution weak?** No.
- **Improvement:** Persist `stock_waitlist` requests (SKU/size + customer) in DB and expose demand counts in Admin/Inventory.
- **Effort:** M | **Priority:** High

### 19. Refund tracker
- **Files:** `src/pages/orders/[id]/page.tsx`, `src/components/portal/FinancePanels.tsx`; `backend/app/models/refunds.py`, `backend/app/services/refund_service.py`, `backend/app/jobs/worker.py`.
- **Status:** `REAL`
- **Gap vs target:** Refund states (`requested` → `under_review` → `approved` → `processing` → `successful`/`failed`), automatic retry job, and customer visibility are real; SMS/WhatsApp state pushes depend on Group 8.
- **Solution weak?** No.
- **Improvement:** Trigger WhatsApp/SMS template messages alongside existing in-app/email refund notifications.
- **Effort:** S | **Priority:** Medium

### 20. Cancel/modify & substitution
- **Files:** `src/pages/orders/[id]/page.tsx`, `src/components/pdp/modals/EditSizeModal.tsx`; `backend/app/services/order_service.py`, `fulfilment_service.py`.
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Round 2 Part 1 (migration `0037`). Locked rule: edit, remove item, change variant, cancel, slot and address changes have a 5-minute window for every order; add items has 90 minutes for prepaid and 5 minutes for COD. Both windows close early once picking starts. Live 3-option substitution with a 10-minute customer reply.
- **Gap vs target:** Backend allows customer cancel before release and stores `substitution_pref`, but UI still shows a **"5-Minute Pre-Fulfillment Edit Countdown"** banner (`orders/[id]/page.tsx:280,311`), `EditSizeModal` is a toast stub, and customer approval of 3 substitution alternatives during picking is not wired.
- **Solution weak?** **Yes** — Confirmed known issue: edit/cancel must be gated by order state (`until Packed`), not an arbitrary 5-minute timer.
- **Improvement:** Remove the 5-minute timer UI, allow state-gated qty/variant/slot/address edits up to `picking`/`packing`, and add live 3-alternative substitution approval via SSE.
- **Effort:** M | **Priority:** High

### 21. Advance-payment trust & fake COD
- **Files:** `src/pages/checkout/page.tsx`, `src/lib/delivery.ts`; `backend/app/services/pricing_engine.py`, `checkout_service.py`.
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Critical Part 2: trust score, 20% advance for risky or large COD orders, COD confirm window and an appeal path (migration `0030`).
- **Gap vs target:** Pincode/amount/category COD rules exist, but there is no per-COD-order confirmation OTP/WhatsApp check before packing and no transparent refusal-based risk score with appeal path.
- **Solution weak?** **Yes** — Without COD confirmation before packing or refusal-history signals, fake COD orders waste warehouse/rider capacity.
- **Improvement:** Add pre-pack COD confirmation flag + simple customer delivery-refusal counter requiring partial advance with visible reason and Support appeal.
- **Effort:** M | **Priority:** High

### 22. Return policy matrix
- **Files:** `src/pages/product/[slug]/panels.tsx`, `src/pages/checkout/page.tsx`, `src/pages/orders/[id]/page.tsx`; `backend/app/models/catalogue.py` (`return_policies`).
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Round 2 Part 2: versioned policies, a snapshot on each order line, the checkout "I understand the return rules" tick and size exchange (migration `0038`).
- **Gap vs target:** Confirmed known issue: return policy is shown as a label from `return_policies`, but is not versioned, not accepted via `"I understand"` checkbox at checkout, and not snapshotted onto `orders`/`order_items`.
- **Solution weak?** **Yes** — Changing a category return policy later could retroactively alter an existing buyer's return rights.
- **Improvement:** Add `version` + `policy_snapshot_json` on `return_policies`/`order_items` and require `"I understand"` acceptance at checkout.
- **Effort:** S | **Priority:** Mandatory

### 23. Protective packing & heat-sensitive
- **Files:** `src/pages/product/[slug]/panels.tsx`, `src/components/hub/WorkerDesk.tsx`; `backend/app/services/pricing_engine.py` (`coldChainFee`), `fulfilment_service.py`.
- **Status:** `PARTIAL`
- **Now (2026-12-25):** Status unchanged, partly improved: 12 to 4 PM heat block and separate-bag flag (Critical Part 6), and a packing proof photo and serial for flagged products (Critical Part 3). Still missing: per-product packing checklists in the packer view.
- **Gap vs target:** `handling` tags (`chilled`, `frozen`, `fragile`) trigger `coldChainFee`, but packing lacks SKU-profile checklists (glass/liquid/heat), morning/evening dispatch cutoffs for heat-sensitive items, and first-time/high-value packing photos.
- **Solution weak?** No.
- **Improvement:** Surface `handling` packing checklist items in `WorkerDesk` packer view and enforce heat-sensitive slot restrictions.
- **Effort:** M | **Priority:** High

### 24. Batch, expiry & shelf life
- **Files:** `src/pages/warehouse/inventory/*`, `src/pages/portal/inventory/alerts/page.tsx`; `backend/app/models/inventory.py` (`stock_batches`), `backend/app/services/inventory_service.py`, `backend/app/jobs/scheduled_jobs.py` (`send_near_expiry_digest_in_session`).
- **Status:** `REAL`
- **Gap vs target:** Batch ledger, FEFO ordering, minimum shelf-life checks, and near-expiry digest cron are real; OCR invoice batch ingestion is a minor gap.
- **Solution weak?** No.
- **Improvement:** Add CSV/OCR batch import helper for Inventory Officer receiving.
- **Effort:** S | **Priority:** Medium

### 25. Invoice & complaints hub
- **Files:** `src/pages/orders/[id]/page.tsx`, `src/components/portal/FinancePanels.tsx`, `src/pages/help/complaint/page.tsx`, `src/components/portal/SupportPanels.tsx`; `backend/app/api/v1/reports.py` (`invoice.pdf`, `invoices.zip`), `support.py`, `backend/app/services/invoice_pdf.py`, `support_service.py`.
- **Status:** `REAL`
- **Gap vs target:** Digital GST PDF invoices, bulk ZIP export, and order-linked complaint hub with photo upload, SLA timers, and escalation are real; WhatsApp invoice push depends on Group 8 (and seller GSTIN placeholder is in `KNOWN_ISSUES.md`).
- **Solution weak?** No.
- **Improvement:** Replace placeholder seller GSTIN/address in `invoice_pdf.py` with client's legal details.
- **Effort:** S | **Priority:** Mandatory

### 26. Courier-restricted goods
- **Files:** None found in `src/` or `backend/`.
- **Status:** `REAL` *(was `MISSING` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Critical Part 6: heavy and restricted items go to van slots, courier rules table, 12 to 4 PM heat block, separate-bag flag (migration `0034`).
- **Gap vs target:** No restricted-goods tags (perfume, aerosol, nail polish, power bank, battery), courier rule table, dispatch block, or rule-update date.
- **Solution weak?** **Yes** — Shipping hazmat/lithium/aerosol items without courier rules risks carrier rejection and regulatory penalties.
- **Improvement:** Add `courier_restriction_tag` on `products` + `courier_rules` check before dispatch handover.
- **Effort:** S | **Priority:** Medium

### 27. Heavy items
- **Files:** `src/pages/checkout/page.tsx`; `backend/app/services/pricing_engine.py` (`heavy`/`two_person` surcharges), `backend/app/models/identity.py` (`floor`, `lift`).
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 10: heavy-load card for the rider and the partner earnings ledger (migration `0027`), plus the van split from Critical Part 6.
- **Gap vs target:** Floor/lift prompt and pre-payment heavy/two-person surcharges are real; partner load-acceptance step and partner compensation rule are missing.
- **Solution weak?** No.
- **Improvement:** Show item weight/floor/lift summary on `delivery_assignments` before partner `accept` and record heavy-delivery payout bonus.
- **Effort:** S | **Priority:** Medium

### 28. Exchange value & phone data privacy
- **Files:** `src/components/services/ElectronicsServicesView.tsx`, `src/components/pdp/modals/DeviceExchangePrepModal.tsx`; no backend exchange/wipe models.
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Critical Part 5: rate cards, IMEI check, 5-question quote, rider inspection at the door, handover receipt PDF (migration `0033`).
- **Gap vs target:** Exchange calculator uses hardcoded base values (`18000`/`11000`) and `DeviceExchangePrepModal` only fires a `toast`; no rate card, handover mismatch approval, or staff-confirmed wipe receipt.
- **Solution weak?** **Yes** — Promising a "Digital privacy clearance receipt" via a client-side toast without staff wipe verification creates DPDP/privacy liability.
- **Improvement:** Add `exchange_quotes` + `device_wipe_checklists` linked to `delivery_assignments` with customer mismatch confirmation.
- **Effort:** M | **Priority:** Medium

### 29. Fit, feel, colour & shade
- **Files:** `src/components/pdp/modals/FitAndFabricModal.tsx`, `ShadeAndSuitabilityModal.tsx`, `SeeOnMeModal.tsx`; `backend/app/models/catalogue.py` (`products.attrs`).
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 3: Fit Twin size advice, colour-truth bars and admin quality flags on products.
- **Gap vs target:** Static size charts, shade swatches, and mock fit recommendations exist in UI; no buyer fit tags or automated listing flags on repeated colour/fit returns.
- **Solution weak?** No.
- **Improvement:** Add buyer fit/colour feedback tags on return/review flow and flag SKUs exceeding return-reason thresholds.
- **Effort:** M | **Priority:** High

### 30. Electronics "Best for"
- **Files:** `src/pages/product/[slug]/panels.tsx`; static `attrs` data.
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 4: use-case rules table with an admin editor and the "Made for your day" verdict (migration `0022`).
- **Gap vs target:** UI shows Best For / Suitable With Limits / Not Recommended from static product attributes, without an Admin-verified model-family rule table or `Unknown` fallback when specs are missing.
- **Solution weak?** **Yes** — Hardcoded verdicts can misadvise buyers when a spec is missing instead of showing `Unknown`.
- **Improvement:** Add a deterministic spec-threshold evaluator returning `Unknown` for missing specs and an Admin verification flag.
- **Effort:** S | **Priority:** High

### 31. Appliance fit & installation
- **Files:** `src/components/pdp/modals/HomeFitModal.tsx`, `src/components/services/ElectronicsServicesView.tsx`; `backend/app/services/pricing_engine.py` (`installationFee`).
- **Status:** `PARTIAL`
- **Gap vs target:** Installation fee calculation is real, but `HomeFitModal` is toast-only and there is no technician availability slot table, pre-dispatch clearance gate, or installation rescheduling flow.
- **Solution weak?** No.
- **Improvement:** Add `installation_slots` + `installation_bookings` linked to appliance orders with pre-dispatch confirmation.
- **Effort:** M | **Priority:** High

### 32. Warranty evidence
- **Files:** `src/pages/portal/warranty-repair/page.tsx` (renders `LiveSupportDeskView initialFilter="warranty"`), `src/components/pdp/modals/WarrantyModal.tsx`; no `warranties` or `serial_numbers` table.
- **Status:** `REAL` *(was `MISSING` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Critical Part 4: warranty templates, records created on delivery, claims queue and claim pack PDF (migration `0032`).
- **Gap vs target:** Confirmed known issue: no per-order/model/serial warranty registry, invoice OCR, or automatic eligibility check.
- **Solution weak?** **Yes** — Support handles warranty disputes manually without stored serials or warranty terms.
- **Improvement:** Add `order_item_serials` + `warranty_records` (auto-created on delivery from SKU warranty template).
- **Effort:** M | **Priority:** Medium

### 33. Transit damage chain of custody
- **Files:** `src/pages/delivery-partner/proof-of-delivery/*` (POD photo exists); no pre-dispatch serial/sealed-box photo or handover condition ledger.
- **Status:** `REAL` *(was `MISSING` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Critical Part 3: pack proof photos and serial, rider pickup proof and open-box check, 24-hour damage claim, support timeline (migration `0031`).
- **Gap vs target:** Confirmed known issue: no mandatory pre-dispatch photo of serial + sealed box at packing/handover and no partner condition sign-off at pickup.
- **Solution weak?** **Yes** — High-value electronics disputes cannot be resolved without pre-dispatch box/serial proof.
- **Improvement:** Add `dispatch_photo_key` + `handover_condition` on `packages` / `handover_ledger` before dispatch handover.
- **Effort:** M | **Priority:** High

### 34. Repair tracking
- **Files:** `src/pages/portal/warranty-repair/page.tsx`, `src/components/services/ElectronicsServicesView.tsx`; `backend/app/models/support.py` (`support_cases`).
- **Status:** `PARTIAL`
- **Now (2026-12-25):** Status unchanged. Warranty claims now have their own queue and event timeline (Critical Part 4, `/portal/warranty-repair`). Still missing: repair job steps and a QR status page.
- **Gap vs target:** Confirmed known issue: generic `support_cases` exist, but there is no QR-linked repair workflow with `Received → Diagnosing → Awaiting Approval → Repairing → Waiting for Parts → Ready → Closed` states or milestone notifications.
- **Solution weak?** No.
- **Improvement:** Add `repair_jobs` table + QR status page and staff milestone buttons in `/portal/warranty-repair`.
- **Effort:** M | **Priority:** Medium

### 35. Accessory compatibility
- **Files:** `src/components/pdp/modals/CompatibilityModal.tsx`; no backend compatibility matrix.
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Round 2 Part 3 (migration `0039`): device models, saved devices, compatibility matrix, fit badges and cart/checkout acknowledgement. The false "100%" text is gone.
- **Gap vs target:** Confirmed known issue: `CompatibilityModal.tsx:269` promises `"Guaranteed 100% plug-and-play match"` from mock data; no DB model × accessory matrix, no `Unknown` state in modal, and no checkout block for incompatible items.
- **Solution weak?** **Yes** — Guaranteed 100% claims without verified matrix data cause returns and trust loss.
- **Improvement:** Add `accessory_compatibility` table (`Compatible / Not Compatible / Unknown`), remove `"100%"` claim, and block `Not Compatible` combinations at checkout.
- **Effort:** S | **Priority:** High

### 36. Ownership cost & beauty claims
- **Files:** `src/pages/product/[slug]/panels.tsx`, `src/components/pdp/modals/ProductOwnershipModal.tsx`, `BeautyTrustModal.tsx`; static `attrs`.
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 5: True Cost meter with the electricity-rate setting, unit price and cost per use.
- **Gap vs target:** Confirmed known issue: ownership cost and beauty clinical claims are static frontend figures without verified live source/date or `"brand claim – not independently verified"` labelling.
- **Solution weak?** **Yes** — Unsourced cost and clinical numbers risk misleading-advertising compliance issues.
- **Improvement:** Require `source` + `asOf` on ownership costs and label all unverified beauty claims `"brand claim – not independently verified"`.
- **Effort:** S | **Priority:** Medium

### 37. Usage & routine conflicts
- **Files:** `src/components/pdp/modals/BeautyRoutineModal.tsx`, `src/pages/product/[slug]/panels.tsx`; no backend conflict matrix.
- **Status:** `REAL` *(was `FRONTEND-ONLY` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 6: routine builder, active-ingredient clash notice in the cart and a daily low-stock job (migration `0023`).
- **Gap vs target:** Confirmed known issue: `BeautyRoutineModal` manages a local toast-only routine instead of checking manufacturer-stated cart conflicts with `"not provided"` when absent.
- **Solution weak?** **Yes** — Personal routine advice crosses into pseudo-medical guidance; only manufacturer-stated conflicts are allowed.
- **Improvement:** Add `stated_conflicts` on beauty `products.attrs`, check cart pairs on `/cart`, and remove personal routine advice.
- **Effort:** S | **Priority:** Medium

### 38. Produce grading & ripeness
- **Files:** `src/components/pdp/DomainAttributePanel.tsx`, `src/pages/product/[slug]/panels.tsx`; `backend/app/services/pricing_engine.py` (grade A/B/C discounts), `order_items`.
- **Status:** `REAL` *(was `PARTIAL` at the Phase 10 baseline)*
- **Now (2026-12-25):** Built in Batch 4 Part 7: grade and ripeness photo at packing, "Packed for you" card, 24-hour claim, 35% grade-C discount cap and a weekly spot-check job (migration `0024`).
- **Gap vs target:** Grade A/B/C pricing and ripeness selection work end-to-end; lacks pre-dispatch grade/ripeness photo capture and automatic spot-check triggers on repeated mismatch complaints.
- **Solution weak?** No.
- **Improvement:** Enforce max 35% grade-C discount cap in `pricing_engine.py` and flag SKUs with ≥ 3 mismatch complaints/week.
- **Effort:** S | **Priority:** High

### 39. Cold chain
- **Files:** `src/pages/checkout/page.tsx`, `src/components/hub/WorkerDesk.tsx`; `backend/app/services/pricing_engine.py` (`coldChainFee`).
- **Status:** `PARTIAL`
- **Decision (2026-12-25):** On hold (owner decision).
- **Gap vs target:** `chilled`/`frozen` handling tags and `coldChainFee` exist, but there is no cold-pack photo + packing timestamp, max transit-time cap, `"Arrived warm"` photo-refund flow, or disclaimer that photos are proxies (not temperature proof).
- **Solution weak?** **Yes** — Charging a cold-chain fee without transit-time caps or cold-pack verification leaves perishable quality unprotected.
- **Improvement:** Add `cold_pack_photo_key` + `packed_at` + max transit-minutes check on dispatch/delivery and an `"Arrived warm"` complaint auto-refund path.
- **Effort:** M | **Priority:** High

### 40. Usable quantity (produce)
- **Files:** `src/pages/help/complaint/page.tsx`, `src/pages/orders/[id]/page.tsx`; `backend/app/services/support_service.py`, `returns_service.py`.
- **Status:** `PARTIAL`
- **Decision (2026-12-25):** On hold (owner decision).
- **Gap vs target:** Customers can file a fresh-produce quality complaint with photo within 24 h, but there is no spoiled-quantity input calculating a proportional partial refund/replacement or a weekly SKU spoilage report.
- **Solution weak?** No.
- **Improvement:** Add `spoiledWeightGrams` to fresh-produce complaint/return requests to auto-compute proportional refund and add a weekly SKU spoilage view in Reports.
- **Effort:** S | **Priority:** Low

---

## 3. "Claimed vs Real" List

*Baseline snapshot (Phase 10). Current status is in Section 1.*

Groups where the earlier sheet claimed **"yes / Included"** (`Old claim: yes`), yet code inspection found **`FRONTEND-ONLY`**, **`SIMULATED`**, or **`PARTIAL`**:

| # | Group | Old Claim | Actual Status | Key Reality Gap |
|---:|---|---|---|---|
| 2 | Local-intent discovery | yes | `PARTIAL` | Repair/exchange/refurbished UI is static; no area+service index |
| 3 | Storefront media, contact & maker profile | yes | `PARTIAL` | Maker story/video & FAQ-to-seller queue are static/missing |
| 5 | Shop trust & credentials | yes | `FRONTEND-ONLY` | No `reviews` or `seller_documents` DB tables; static badges |
| 9 | Checkout + assisted/multichannel orders | yes | `PARTIAL` | Assisted WhatsApp/voice/screenshot draft orders missing |
| 10 | Return pickup verification | yes | `PARTIAL` | No QR scan, customer handover tap, or mandatory damage photo |
| 11 | Payment ledger | yes | `PARTIAL` | Direct bank CSV / SMS UTR matching queue missing |
| 12 | Repeat customers & subscriptions | yes | `FRONTEND-ONLY` | Modal is toast-only; `/account/subscriptions` is `<ComingSoon>` |
| 14 | Address & access | yes | `PARTIAL` | No map-pin pincode check or rider "Arrived" notification |
| 15 | Special orders: B2B, gifts, rental | yes | `PARTIAL` | `/bulk` is `<ComingSoon>`; `RentDialog` is toast-only |
| 16 | Pickup readiness | yes | `PARTIAL` | No courier ready-by alert or missed-pickup reschedule flow |
| 17 | Delivery slot & COD first attempt | yes | `PARTIAL` | No pre-slot "Confirm / Change / Can't receive" hold |
| 18 | Promotion capacity, reorder & special sizes | yes | `PARTIAL` | No promo capacity cap/queue or persisted size waitlist |
| 20 | Cancel/modify & substitution | yes | `PARTIAL` | UI still shows 5-min countdown; no 3-option mid-pick approval |
| 21 | Advance-payment trust & fake COD | yes | `PARTIAL` | No pre-pack COD confirmation or refusal-history risk score |
| 23 | Protective packing & heat-sensitive | yes | `PARTIAL` | No SKU packing checklists or heat-sensitive slot cutoffs |
| 26 | Courier-restricted goods | yes | `MISSING` | No restricted-goods tags or courier rule table |
| 27 | Heavy items | yes | `PARTIAL` | No partner load-acceptance step or compensation rule |
| 28 | Exchange value & phone data privacy | yes | `FRONTEND-ONLY` | Hardcoded exchange values; toast-only wipe receipt |
| 29 | Fit, feel, colour & shade | yes | `FRONTEND-ONLY` | Static modals; no buyer fit tags or return-rate flags |
| 30 | Electronics "Best for" | yes | `FRONTEND-ONLY` | Static attrs; no seller-verified model-family rules |
| 31 | Appliance fit & installation | yes | `PARTIAL` | `HomeFitModal` toast-only; no installer availability slots |
| 38 | Produce grading & ripeness | yes | `PARTIAL` | No pre-dispatch photo or repeated-mismatch spot-check alert |
| 39 | Cold chain | yes | `PARTIAL` | No cold-pack photo/timestamp or "Arrived warm" refund flow |
| 40 | Usable quantity (produce) | yes | `PARTIAL` | No spoiled-quantity proportional refund or weekly SKU report |

---

## 4. Top 12 Improvements (Ranked by Priority × Impact ÷ Effort)

*Baseline ranking (Phase 10). Built since: items 1, 2, 4, 5, 6, 8, 10 and 11. Still open: items 3, 7, 9 and 12. By team decision: item 3 (group 5) is kept as is; item 7 (WhatsApp/SMS, group 8) is skipped for now; item 9 (group 39) is on hold; item 12 (group 9) is under discussion.*

1. **Remove 5-minute cancel/edit countdown & enable state-based edits up to Packed (Group 20):** Fixes a core customer-trust promise (`orders/[id]/page.tsx`) using existing order states.
2. **Versioned Return Policy snapshot + checkout `"I understand"` checkbox (Group 22):** Eliminates consumer-protection disputes with one small schema/checkout addition.
3. **Real `reviews` (delivered-order gated) & `seller_documents` with expiry alerts (Group 5):** Replaces fake static FSSAI/GST/authenticity badges with auditable compliance records.
4. **Accessory compatibility DB matrix + `Unknown` fallback + checkout block (Group 35):** Removes false `"100%"` guarantee and prevents incompatible accessory orders.
5. **Replace Beauty `"96% match"` / personal routine advice with brand-stated suitability & manufacturer conflicts (Groups 6, 37):** Removes medical/personal-advice liability with minimal schema changes.
6. **Pre-pack COD confirmation & refusal-history risk gate (Group 21):** Cuts fake COD RTO losses using existing OTP + order history.
7. **WhatsApp Business + regional-language order/refund templates in `notification_outbox` (Groups 8, 19):** Unlocks real Coimbatore customer messaging on top of the existing outbox.
8. **Transit damage chain of custody: pre-dispatch serial + sealed-box photo (Group 33):** Protects high-value electronics shipments using the existing `uploads/pod` pipeline.
9. **Cold-pack photo + timestamp + `"Arrived warm"` complaint auto-refund (Group 39):** Makes cold-chain fees defensible for chilled/frozen groceries.
10. **Return pickup QR + checklist + mandatory photo for damaged/high-value returns (Group 10):** Closes reverse-logistics leakage on existing `returns` tables.
11. **Warranty & serial registry auto-created on delivery (Group 32):** Eliminates manual warranty lookups in `/portal/warranty-repair`.
12. **Assisted Order creation in Operations for WhatsApp/phone shoppers (Group 9):** Captures offline/senior-citizen orders directly into the single `orders` ledger.

---

## 5. Cannot Do Without Client / Outside Service

| Capability | What we can build now (UI + DB + queue, connector off) | What needs client / external service |
|---|---|---|
| **WhatsApp & SMS order updates** (Groups 8, 17, 19, 21) | Template engine, `preferred_language` routing, `notification_outbox` retries, quiet hours | **Meta WhatsApp Business API** account/templates + **MSG91 DLT** entity & template approvals |
| **Live Razorpay & GST invoices** (Groups 4, 11, 25) | Checkout, idempotent webhook ledger, PDF invoice generation | Client **Razorpay KYC live keys**, registered **GSTIN**, legal name, and Coimbatore address |
| **Google Business / ONDC / Maps pin** (Groups 1, 14) | `seller_profile` QR mini-store, ONDC/Google Merchant JSON/CSV feed export, lat/lng address fields | **Google Business Profile** verification, **ONDC** seller NP onboarding, **Google Maps Geocoding API** key |
| **Courier API & restricted goods** (Groups 16, 26) | `ready_by_at` alerts, `courier_rules` dispatch block table | Third-party **courier aggregator API** (Shiprocket/Delhivery) if moving beyond own riders |
| **Production object storage & OCR** (Groups 3, 6, 24, 32, 33) | `S3Storage` adapter stub, `uploads.py` image pipeline | **S3 / Cloudflare R2** bucket credentials + OCR provider (for label/invoice prefill) |
| **Legal & FSSAI disclosures** (Groups 5, 22, 28) | `seller_documents` upload/expiry tracking, versioned return policy acceptance | Client **FSSAI licence**, **Terms/Privacy/DPDP** legal sign-off, Grievance Officer details |

**Decision (2026-12-25):** Group 1 and the WhatsApp/SMS part of group 8 are skipped for now because they need the client accounts in the rows "WhatsApp & SMS order updates" and "Google Business / ONDC / Maps pin". Group 5 is kept as is (legal/real reviews handled by the team).

---

## 6. Batch 4 Experience Polish Status Update
- **Implemented (`REAL`):** Group 3 (Product Video, Makers, Q&A + Support publish-QA), Group 6 (Beauty "People like you" + `Me` Profile), Group 29 (Fashion Fit Twin + Colour Truth + Admin quality flags), Group 30 (Electronics "Made for your day" + Use-Case Rules), Group 36 (True Cost Meter + Unit Price / Cost per use), Group 37 (Beauty Routine Builder + clash warnings + daily low-stock job), Group 38 (Produce Freshness Promise + grade photo + 35% grade-C cap + 24h claim), Group 14 (Rider Arrival Handshake + public Guard Pass `/pass/:token` + Coimbatore address map pin), Group 17 (Smart Slot Nudge + COD-to-UPI switch), Group 27 (Heavy Load Card + Partner Earnings ledger).

---

## Critical Solutions Update (Parts 1–6)
All 6 Critical Solutions are now implemented (`REAL` end-to-end with migrations `0029`–`0034`):
- **Part 1 (Morning Basket Subscriptions):** `/api/v1/me/subscriptions*`, `/me/wallet*`, `/delivery/morning-run`, `/admin/subscriptions*`
- **Part 2 (Fake COD Protection):** `/api/v1/me/cod-trust`, `/me/orders/{code}/confirm-cod`, `/me/cod-appeal`, `/operations/cod-protection*`
- **Part 3 (Transit Damage Proof):** `/api/v1/me/orders/{code}/custody`, `/me/orders/{code}/damage-claim`, `/fulfilment/packing/{code}/custody-proof`, `/delivery/{code}/pickup-proof`, `/delivery/{code}/open-box`, `/support/damage-cases*`, `/inventory/serials`
- **Part 4 (Warranty & Brand Claims):** `/api/v1/me/warranties*`, `/me/claims/{code}/pack.pdf`, `/support/warranty-claims*`, `/admin/warranty-templates`
- **Part 5 (Phone Exchange):** `/api/v1/exchange/rate-cards`, `/me/exchange/quotes*`, `/me/exchange/receipts/{code}.pdf`, `/delivery/{code}/exchange/*`, `/admin/exchange/*`
- **Part 6 (Restricted Goods & Shipments):** `/api/v1/me/orders/{code}/shipments`, `/operations/shipments/{code}/assign`, `/admin/courier-rules`

## Round 2 Solutions Update (groups 10, 20, 22, 35)
| Group | Was | Now | Where |
|---|---|---|---|
| 10 Return pickup verification | PARTIAL | `REAL` | Pickup QR + 6-digit code, rider checklist with photos and serial check, customer handover tap or OTP, mismatch flag, QC queue (migration `0038`) |
| 20 Cancel/modify & substitution | PARTIAL | `REAL` | Edit, remove, variant, cancel, slot and address changes have a 5-minute window for every order; add items has 90 min prepaid and 5 min COD; add to open delivery, live 3-option substitution with price difference settled by refund or pay-now (migration `0037`) |
| 22 Return policy matrix | PARTIAL | `REAL` | Versioned policies per category, snapshot on each order line, checkout acknowledgement, size exchange (migration `0038`) |
| 35 Accessory compatibility | FRONTEND-ONLY | `REAL` | Device models, saved devices, compatibility matrix with SKU rules, "Ask us to confirm", fit badges and cart/checkout acknowledgement (migration `0039`) |

Remaining limits are listed per part in `ROUND2_SOLUTIONS.md`.

## Project status pointers (2026-12-25)
Current status of all 40 groups is in Section 1 above. A plain-words summary with tags, client to-dos and known issues is in `PROJECT_STATUS.md`. Everything needed before going live is in `DEPLOY_CHECKLIST.md`.

### Round 3A additions (2026-12-29)
- **Bank Transfer & Statement Matching:** `REAL` (migrations `0043`, customer UTR + copy details, Finance CSV matching board, overpay wallet credit, underpay shortfall link, >₹50k manager approval).
- **Offer Deal Caps, Honest Promise & Reorder:** `REAL` (migration `0044`, atomic `offer_claims`, split-line normal overflow, 60s zone delivery promise, Sale Simulator forecast, daily 06:00 IST Reorder Radar).
- **Business (B2B) Accounts & Quote-Only Bulk Orders:** `REAL` (migration `0045`, mod-36 GSTIN verification, `/bulk`, `/account/business`, `/portal/b2b/approvals`, `/portal/b2b/quotes`, B2B GST Tax Invoice PDF).
