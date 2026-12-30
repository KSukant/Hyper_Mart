# Beauty & Personal Care: Turn Every Fake Into Real

## §0 Step 0 Audit & Existing Codebase Inventory

### Architecture Notes
- **Beauty Product & SKU Data:** `Product.attrs_json` and `Sku.attrs_json` (`backend/app/models/catalogue.py`), serialized via `catalogue_service.py` and mapped in `src/lib/api/mappers.ts`.
- **Brands Table:** `brands` (`Brand` in `backend/app/models/catalogue.py`) exists with `brand_code`, `name`, `active`.
- **Reviews Table:** `product_feedback` (`ProductFeedback` in `backend/app/models/batch4.py`) stores verified-purchase feedback (`suited_result`, `reasons_json`, `note`, `profile_snapshot`), plus `CustomerProfile` (`beauty_json`) and `BeautyRoutine` (`items_json`).
- **Stock Allocation:** `inventory_service.py` orders `StockBatch` by `StockBatch.expiry_date.asc().nullslast()` (FEFO). Currently no `minShelfLifeDays` exclusion for beauty batches or `order_item_batches` table exists.
- **Cart Line SKU Change:** `cart_service.py` (`update_cart_item`) updates quantity/variant; we will extend it to support switching `skuCode` on an existing cart line (re-checking price & stock) and clean up legacy `sample:*` fake variant strings.

### Audit Rows (#1–#13)
| # | Feature | Existing DB Data | Hardcoded Frontend Values | Planned Fix |
|---|---|---|---|---|
| 1 | Beauty department page | `products`, `skus`, `stock_batches` | `BeautyProductCard.tsx:161` (`price / 60`), `/account/beauty-routine` Coming soon, tile popups using 1 product | Link to `/account/routine`, product picker for tile popups, real `usesPerPack`, real `batch_qc_checks` badge |
| 2 | Shade & suitability | `Sku.attrs_json` (partial) | `ShadeAndSuitabilityModal.tsx` 10 hardcoded shades, photo upload, Model preview, Indoor light, fake review | Shades from product's own SKUs (`shadeHex`), hide if none, real undertone match, real cart SKU swap |
| 3 | Sample or full size | `Sku` rows | `SampleOrFullSizeModal.tsx:47,124,166,168` (`₹299`, `sample:1.5ml`, `10 ml ₹229`, serum mini) | Real `format` (`full`/`mini`/`sample`) + `sampleOfSkuId` SKUs, real `sample_credits` table + checkout auto-apply |
| 4 | Ingredients & safety | `Product.attrs_json` (`ingredients`, `allergens`, `manufacturer`) | `IngredientsAndSafetyModal.tsx:137,231,240` (`Mar 10, 2024`, `no added fragrance`, placeholder email, `coming soon`) | Explicit `fragranceFree` check, real product fields, `contentReviewedAt`, real `avoidIngredients` profile list |
| 5 | Batch & expiry | `stock_batches` (`batch_no`, `expiry_date`) | `BatchAndExpiryModal.tsx:102,130` (`RB04A7K`, `30 Jun 2027`, `Seal checked: Yes`) | Shared `batchInfo` from sellable `stock_batches` + `batch_qc_checks`, plus `order_item_batches` post-order |
| 6 | Trust & authenticity | `brands`, `product_feedback` | `BeautyTrustModal.tsx:297,320` (`3 documents`, hardcoded CDSCO/FDA/BPA & reviews) | `brand_documents` table, server-computed `trust` object with source labels (`Document on file` / `Brand claim`) |
| 7 | Delivery conditions | `delivery_slots`, `pricing_engine.py`, `heat` tag | `BeautyDeliveryModal.tsx:43,52,285` (`Tue Apr 29`, `₹49`, slot not saved) | Real `/locations/slots` + `pricing/quote`, save `preferredSlotId` on cart + pre-select in checkout v2 |
| 8 | Routine popup | `beauty_routines` | `BeautyRoutineModal.tsx` (hardcoded 3 steps, `Step 3 of 4: Moisturizer`, no save) | Show only when `routineStep` is set, real clash check, real `POST /api/v1/me/routine/items` |
| 9 | Routine builder + clash | `beauty_routines`, `batch4_routine_service.py` | Hardcoded clash list in code, `45 days`, auto-reorder checkbox does nothing | DB `active_conflicts` table (admin-editable), `estimatedDaysPerPack`, real `reminder` + `autoAddToCart` job |
| 10 | Beauty profile | `customer_profiles.beauty_json` | `/account` tile pointing to Coming soon | Link `/account` tile to `/account/me`, add `avoidIngredients` |
| 11 | People like you + feedback | `product_feedback`, `batch4_profile_feedback_service.py` | `BeautyPeopleLikeYou.tsx` (`tag` vs `code`, `suitedPct` vs `perfectPct` -> `undefined%`) | Typed `{code, label}` + exact `perfectPct` fields, hide `< 5` answers, shade match question in `/feedback` |
| 12 | Cart beauty card | `cart_items`, `stock_batches` | `BeautyCartItem.tsx:64,65,99,187` (`HM-B2409`, `Nov 2026`, `Dermatologically verified`) | Shared `batchInfo`, real `claims` with source labels, `Suits you?` sheet, real shade/format popups |
| 13 | Sealed returns | `returns_service.py` | Rule already real | Surface rule text on PDP under batch row |
| — | Dead code | — | `BeautyPanel` in `panels.tsx`, `DomainTrustCard.tsx`, `DomainAttributePanel.tsx` | Port honest labels, then delete dead files |

## 1. Architecture & Implementation Summary

- **Migrations:**
  - `0049_beauty_real_foundation`: `brand_documents`, `batch_qc_checks` (append-only), `order_item_batches`, Beauty `settings` (`beauty.sampleCreditDays`, `beauty.minShelfLifeDays`, `beauty.runningLowDays`, `beauty.defaultDaysPerPack`, `beauty.statsMinAnswers`, `beauty.requireBatchQcBeforeSale`).
  - `0050_beauty_real_sample_credits`: `sample_credits` table.
  - `0051_beauty_real_part3`: `carts.preferred_slot_code`, `carts.preferred_slot_date`.
  - `0052_beauty_real_conflicts`: `active_conflicts` table with seeded general-guidance pairs.
- **Backend Endpoints:**
  - `PUT /api/v1/admin/products/{product_id}/beauty` (`beauty.content.edit`)
  - `PUT /api/v1/admin/skus/{sku_id}/beauty` (`beauty.content.edit`)
  - `GET/POST /api/v1/admin/brand-documents`, `POST /api/v1/admin/brand-documents/{doc_id}/verify`, `POST .../reject` (`brand.documents.manage`, `brand.documents.verify`)
  - `GET/POST/DELETE /api/v1/admin/beauty/conflicts` (`beauty.content.edit`)
  - `POST/GET /api/v1/warehouse/batches/{batch_id}/qc-check` / `qc-checks` (`batch.qc.record`)
  - `GET /api/v1/me/sample-credits` (customer)
  - `GET/PUT /api/v1/me/beauty-profile/avoid-ingredients` (customer)
  - `PATCH /api/v1/cart/items/{sku_code}` with optional `newSkuCode` (customer)
  - `PATCH /api/v1/cart/preferred-slot` (customer)
  - `POST /api/v1/me/routine/items` (customer)
- **Jobs & Services:**
  - `expire_brand_documents_in_session` & `expire_sample_credits_in_session` (ARQ daily cron)
  - `allocate_beauty_batches_for_order` (FEFO excluding `< beauty.minShelfLifeDays`) & `reserve_stock` shelf-life guard
  - `issue_sample_credits_for_delivered_order` & `apply_sample_credits_to_quote`
  - `process_routine_low_stock_notifications` (respects per-step `remind` and `autoAddToCart`, never auto-pays)
- **Frontend:**
  - `ShadeAndSuitabilityModal`, `SampleOrFullSizeModal`, `IngredientsAndSafetyModal`, `BatchAndExpiryModal`, `BeautyTrustModal`, `BeautyDeliveryModal`, `BeautyRoutineModal`
  - `BeautySanctuaryView`, `BeautyProductCard`, `BeautyCartItem`, `BeautyPeopleLikeYou`, `/account/me`, `/account/routine`, `/feedback`, `/admin/brand-documents`
- **Demo Seed:** `backend/app/seed/seed_beauty_real_demo.py` (wired into `reset_e2e_database`, never dev).

