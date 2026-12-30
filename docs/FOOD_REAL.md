# Food & Groceries: Make Every Fake Real + Fix the Money Bugs

## 0. Step 0 Audit & Current State

### 0.1 Audit #1–#20 Inventory
| # | Feature | Current tables / columns / attrs | Hardcoded / broken values | Fix plan |
|---|---|---|---|---|
| 1 | Department page | `products` (`department='food'`), `attrs_json` (`grades`, `soldByWeight`, `ripenessDefault`) | Only 8 food products in seed; grade filter checks `grades` list | Expand seed to 40+ food products; align grade filter with `gradeApplies` |
| 2 | Promise tiles + side banner | `src/components/grocery/FreshJourneyView.tsx` (~292–294), `src/mocks/content.ts` | "Substitution choice" opens subscriptions; "Best-before dates" shows toast | Wire to real cart substitution preference sheet & real batch filter/explainer |
| 3 | Grade + ripeness | `ProductPageShell.tsx`, `FreshnessModal.tsx`, `src/lib/api/cart.ts` (~136, ~175), `pricing_engine.py` (~302), `checkout_v2_service.py` | Grade/ripeness dropped in cart API & mapper; Grade C floored vs MRP (₹32.50 vs ₹30); ripeness not saved on `order_items` | Typed `LineOptions` (`grade`, `ripeness`, `weightGrams`, `substitution`) across cart→checkout→order→packer; grade discount from Grade A selling price |
| 4 | Weight-based items | `QuantityAndWeighingModal.tsx` (~193, ~209), `FreshnessModal.tsx` (~164), `fulfilment_service.py` | "Immediate" refund text; "Class-III digital scales"; overweight unhandled | Policy endpoint text ("within 24 hours of packing"); reject >+10% and <-10%, warn >+5%, free up to +10% |
| 5 | Shelf life + best-before popup | `ShelfLifeAndDeliveryModal.tsx` (~36–42, ~135, ~148, ~174, ~235) | `TM250412A`, `2–8°C`, `24-hour delivery`, `₹50`, `getDate() +`, dummy slots | Rebuild from server `freshnessInfo` + real slots API + `preferredSlotId` + real delivery fee |
| 6 | Batches + expiry (warehouse) | `stock_batches` (`batch_no`, `expiry_date`, `qty`, `status`), `inventory_service.py` | Optional expiry at receiving; no FEFO allocation or batch decrement at pick; no expired disposal task | Require expiry when `requiresExpiry=true`; FEFO allocation into `order_item_batches`; decrement on pick; daily `expiry_status_daily` + disposal tasks |
| 7 | Out-of-stock preference | `SubstitutionChooser.tsx`, `SubstitutionPreferenceModal.tsx` (~124–141) | Product/cart choices dropped; popup shows invented "Organic Tomatoes ₹75" / ₹69 | Real `GET /products/{slug}/substitute-preview` + saved `LineOptions.substitution` & `cart.substitution_default` |
| 8 | Live substitution (money bug) | `substitution_service.py` (~355, ~437), `fulfilment_service.py` (~1148–1164) | Double credit on unit items: `_skip`/`_apply_swap` reduce order payable, then packing credits `short_qty * unit_price_paise` again; allergens ignored | Single `order_adjustments.apply_item_adjustment` ledger keyed by `(order_item_id, reason)`; allergen-safe candidates; migrate `substitute_similar` |
| 9 | Grade photo + freshness claim | `OrderFreshnessCard.tsx`, `WorkerDesk.tsx` (~513), `batch4_freshness_service.py` (~151) | Packer defaults grade to `A`; no claim unless grade saved; claim sends no photo; 24h runs from `updated_at` | Empty required grade selector + ripeness enum; `delivered_at` + `complaintClass` window; photo required (`>=1`) |
| 10 | Complaints + refunds | `QualityComplaintModal.tsx` (~28–45, ~287), `returns_service.py` | Order-page popup submits nothing; prefilled `120 g`, `SR98765432`, `12 Apr 2025`, "Some tomatoes are soft" | Wire to `POST /me/orders/{code}/items/{itemId}/quality-claims` with uploaded photo(s) + countdown |
| 11 | Chilled + frozen | `serviceability.py` (~202), `pricing_engine.py` (~31, ~635) | ₹15 cold-chain fee; bike-only slot filter | Remove cold-chain fee (D2); query slots matching shipment `vehicle_type` (bike/van) |
| 12 | Nutrition + diet | `SpecificationAccordion.tsx` | `DEMO-FSSAI-*` (demo seed) | Leave demo FSSAI values; no new diet filters |
| 13 | Morning Basket subscriptions | `SubscribeMorningSheet.tsx`, `DomainPanel.tsx` (~186) | Product panel promises "Save 5%" with no backend discount | Remove "Save 5%" text |
| 14 | Subscribe & repeat popup | `SubscribeAndRepeatModal.tsx` (~242–266) | Local cart field ignored by checkout; "(demo)" actions | Delete `SubscribeAndRepeatModal.tsx`; use `SubscribeMorningSheet.tsx` for eligible items |
| 15 | Unit price, offers, member price | `src/mocks/offers.ts` (~32) | Fake "near-expiry 40% yogurt" offer | Remove fake offer |
| 16 | Delivery slots, fees, minimum | `pricing_engine.py` (~26–35, ~625), `serviceability.py` | Free ≥ ₹499 (members ₹199), cold-chain ₹15, frontend maths | Single `delivery_fee(order_value_paise, distance_km)` (free ≥ ₹300, ≤5 km ₹40, ≤10 km ₹80, >10 km ₹80+₹10×ceil(km-10)), min ₹99 |
| 17 | Food cart card | `FoodCartItem.tsx` (~76), `pages/cart/page.tsx` (~354, ~825) | Local-only popup edits; weight popup sets `qty`; "Farm fresh check under 6 hrs"; "₹15 included" | Shared `useCartLine(lineId)` API hook; show `freshnessInfo` and `useFoodPolicy()` temps |
| 18 | Buy again | `src/mocks/content.ts` (~73) | `/account/orders?tab=buy-again` Coming soon | Point to `/account/orders` |
| 19 | Regional + maker | `ProductMakerAndQa.tsx` | Check leftover hardcoded specs | Ensure data-driven from `makers` / `regional_tags` |
| 20 | Warehouse pick/pack/QC | `WorkerDesk.tsx`, `pages/warehouse/quality/page.tsx` (~304) | "Graded at arrival depot"; hardcoded `5 (11%)` chart | Change text to D13; real `GET /api/v1/inventory/expiry-summary` |

### 0.2 Architecture Snapshot Before Changes
- **Cart line storage (`cart_items`):** `cart_id`, `sku_id`, `qty`, `weight_grams`, `grade` (unique constraint `uq_cart_items_sku_grade`), `added_unit_price_paise`, `added_offer_code`, `compat_ack_other_device`. No `ripeness`, `substitution`, or `options` JSON column yet.
- **Order item storage (`order_items`):** `qty_ordered`, `unit_price_paise`, `line_total_paise`, `sold_by_weight`, `estimated_weight_grams`, `actual_weight_grams`, `picked_qty`, `short_qty`, `short_reason`, `item_status`, `batch_no`. No `grade`, `ripeness`, `substitution_pref`, or `options_json` yet.
- **Allocation/reservation (`inventory_service.py`):** `reserve_stock` locks `StockLevel` and increments `reserved_qty`, and creates `StockReservation` rows. Only checks `StockBatch.expiry_date >= cutoff` for beauty/when cutoff passed; does not write `order_item_batches` or decrement `StockBatch.qty` on pick.
- **Address lat/lng (`customer_addresses`):** Already has `lat: float | None` and `lng: float | None`, but lacks `distance_km`, `distance_source`, `distance_computed_at`, `distance_from_lat`, `distance_from_lng`, and `outside_area`.
- **Delivery fee & cold-chain fee paths:** `pricing_engine.py` (`DEFAULT_SETTINGS["deliveryRules"]`, `quote_order`), `src/lib/pricing.ts`, `ShelfLifeAndDeliveryModal.tsx` (`₹50`), `FoodCartItem.tsx` (`₹15 included`).

### 0.3 Test J.1 (Double Credit) — Failing Run Before Fix
Running `.venv\Scripts\python.exe -m pytest tests/test_food_real.py::test_01_double_credit_bug -v --tb=short` before fixing Part 1:
```
FAILED tests/test_food_real.py::test_01_double_credit_bug - AssertionError: Double credit! Expected final_payable_paise=5000, got 0 (payable=5000, credit=10000)
```
The bug is confirmed: `_skip()` subtracted ₹100 (10,000 paise) from `payable_paise`, and `complete_pack_task()` subtracted ₹100 again via `credit_paise`, dropping `final_payable_paise` to ₹0 instead of ₹50 (5,000 paise).

---

## 1. Part 1: Money Bugs & Single Item-Adjustment Ledger
- **Migration:** `0057_food_real_adjustments` — added `order_item_id`, `reason`, `qty`, `grams`, `source_ref`, `idempotency_key`, check constraint `opa_item_reason_ck`, partial unique index `uq_opa_item_reason`, and migrated legacy `substitute_similar` -> `ask`.
- **Service:** `backend/app/services/order_adjustments.py` (`apply_item_adjustment`, `already_adjusted_qty`, `recompute_order_owed`).
- **Rewritten call sites:**
  - `substitution_service.py` (`_skip`, `_apply_swap`): writes `oos_removed` / `substituted` adjustments without mutating `payable_paise`, and `build_candidates` enforces allergen-subset safety + customer avoid-list + non-short-dated stock.
  - `fulfilment_service.py` (`complete_pack_task`, `report_shortage`): credits only unhandled remaining shortages (`short_pick`) and underweight (`underweight`), never double-crediting.
- **Data repair script:** `backend/scripts/repair_double_credits.py` (report-only CSV to `backend/reports/double_credit_audit.csv`).
- **Verification:** `test_01_double_credit_bug`, all 10 `test_round2_solutions.py`, and all 3 `test_operations_warehouse_qc.py` passed (`14 passed`).


---

## 2. Part 2: Required Expiry, FEFO Allocation, Real Best-Before & Order Batches
- **Migration:** `0058_food_real_expiry` — extended `stock_batches_status_ck` (`active`, `on_hold`, `short_dated`, `expired`, `disposed`), added `disposal_tasks` table with `hypermart_app` grants, seeded `food.*` settings (`food.minShelfLifeDays`, `food.tempText.*`, `food.gradeCapPct`, `food.complaintHours.*`, etc.).
- **Service & Jobs:**
  - `backend/app/services/expiry_service.py`: `requires_expiry`, `min_shelf_life_days`, `sellable_stock`, `allocate_fefo_batches`, `decrement_batch_on_pick`, `build_freshness_info`, `run_expiry_status_daily_in_session`, `get_expiry_summary`, `list_disposal_tasks`, `complete_disposal_task`, `override_pick_batch`.
  - `backend/app/jobs/worker.py`: `expiry_status_daily` cron job at 00:15 IST (`18:45 UTC`).
  - `backend/app/services/inventory_service.py`: `receive_goods` enforces `EXPIRY_REQUIRED` (422), `EXPIRED_STOCK` (422), and `SHORT_SHELF_LIFE_CONFIRM` (422 + audit log on confirm); `reserve_stock` enforces `sellable_stock` across all batch-tracked items.
  - `backend/app/services/checkout_v2_service.py`, `fulfilment_service.py`, `catalogue_service.py`: FEFO allocation on order creation, batch decrement on pick scan, `batchNo` in picker tasks, and `freshnessInfo` in product detail.
- **Routes & Permissions (`backend/app/api/v1/expiry.py`):**
  - `GET /api/v1/inventory/expiry-summary` (`inventory.expiry.view`)
  - `GET /api/v1/inventory/disposal-tasks` (`inventory.disposal.manage`)
  - `POST /api/v1/inventory/disposal-tasks/{task_id}/done` (`inventory.disposal.manage`)
  - `POST /api/v1/fulfilment/picks/{pick_line_id}/batch-override` (`fulfilment.batch.override`)
- **Frontend:**
  - `ShelfLifeAndDeliveryModal.tsx`: displays live `freshnessInfo`, IST date options, real `/locations/slots`, saves `preferredSlotId`, and removes hardcoded `TM250412A`, `2–8°C`, `24 hours`, and `₹50`.
  - `src/pages/warehouse/quality/page.tsx`: fetches real counts from `/inventory/expiry-summary`.
  - `src/pages/orders/[id]/page.tsx`: displays real allocated `batches` / `batchNo` instead of hardcoded `TM250412A` / `12 Apr 2025`.


---

## 3. Part 3: Grade, Ripeness, Weight & Substitution E2E
- **Migration:** `0059_food_real_options` — added `carts.substitution_default`, `cart_items.{ripeness, substitution, options_json, options_key}` (replacing `uq_cart_items_sku_grade` with `uq_cart_items_sku_options`), and `order_items.{grade, ripeness, price_per_kg_paise, options_json}`.
- **Typed Schema & Pricing:**
  - `backend/app/schemas/line_options.py` (`LineOptions`, `options_key_from`).
  - `backend/app/services/pricing_engine.py`: Grade discounts (`A 0%, B -10%, C -25%`, capped at 35%) measured from Grade A selling price instead of MRP.
  - `backend/app/api/v1/catalogue.py`: `GET /catalogue/products/{slug}/option-prices`, `GET /catalogue/products/{slug}/substitute-preview`.
- **Cart → Checkout → Fulfilment → Orders:**
  - `PATCH /api/v1/cart` (`substitutionDefault`, `preferredSlotCode`, `preferredSlotDate`).
  - `cart_service.py`, `checkout_v2_service.py`, `order_service.py`, `fulfilment_service.py`: preserve `grade`, `ripeness`, `substitution`, `options`, `weightGrams` end-to-end; `record_pick_weight` returns a +5% to +10% overweight warning; `batch4_freshness_service.py` validates `packedRipeness` enum and records a `quality_claim` adjustment credit if packed grade is lower than ordered grade.
- **Frontend:**
  - `src/lib/api/cart.ts`, `src/store/index.ts`: send and map `grade`, `ripeness`, `substitution`, `patchCartApi`.
  - `SubstitutionPreferenceModal.tsx`: fetches real `/substitute-preview` candidates.
  - `QuantityAndWeighingModal.tsx` & `FreshnessModal.tsx`: removed fake `"Class-III"` and `"immediately/instantly refunded"` claims.
  - `WorkerDesk.tsx`: required empty grade selector + `raw` / `ready_to_eat` / `very_ripe` ripeness dropdown.


---

## 4. Part 4: Complaint Windows from Delivery, Photo-Required Fresh Claims & Order Page
- **Backend (`batch4_freshness_service.py`, `batch4.py`, `order_service.py`):**
  - Added `complaint_deadline(db, order, oi)` reading `food.complaintHours.fresh` (12 h) / `food.complaintHours.shortLife` (24 h) from `delivered_at` (with `updated_at` fallback).
  - Updated `submit_freshness_claim` to enforce `complaint_deadline`, require at least one photo (`422 PHOTO_REQUIRED`), and allow claims on any delivered food item regardless of whether `packed_grade` was recorded.
  - Added `POST /api/v1/me/orders/{order_code}/items/{item_id}/quality-claims`.
  - Added `itemId` and `complaintDeadline` to `order_service.py` order detail items.
- **Frontend:**
  - `QualityComplaintModal.tsx`: removed all hardcoded/prefilled fake values (`120 g`, `SR98765432`, `12 Apr 2025`, `"Some tomatoes are soft..."`, demo photos); wired real photo upload via `uploadImageApi` and submission to `POST /me/orders/{code}/items/{itemId}/quality-claims`.
  - `src/pages/help/complaint/page.tsx`: enforces photo upload when `category === "quality_complaint"`.


---

## 5. Part 5: Distance-Based Delivery Fee, No Cold-Chain Fee, Van Slots
- **Migration:** `0060_food_real_delivery_fee` — added `customer_addresses.{distance_km, distance_source, distance_computed_at, distance_from_lat, distance_from_lng, outside_area}` and seeded `warehouse.location`, `deliveryFee.freeOrderPaise` (₹300), `deliveryFee.tiers` (≤5 km ₹25, ≤10 km ₹40, ≤15 km ₹60), and `distance.*` settings.
- **Distance & Pricing (`distance_service.py`, `pricing_engine.py`):**
  - Google Routes API (`TWO_WHEELER` → `DRIVE` fallback) with `haversine * 1.3` fallback (`haversine_estimate`) + nightly `recompute_estimated_distances` cron job.
  - Single `delivery_fee_paise` rule applied across all departments: free at ₹300 for everyone (₹199 member threshold removed per locked decision D7); ₹0 cold-chain fee on all new quotes/orders.
- **Van Slots (`serviceability.py`):**
  - Returns `van` slots for shipments containing `heavy`, `two_person`, or `oversized` items, and `bike` slots otherwise.
- **Admin Endpoints (`expiry.py`):**
  - `GET/PUT /api/v1/admin/delivery-fee` (`delivery.fee.manage`), `POST /api/v1/admin/addresses/recompute-distances` (`addresses.distance.recompute`).
- **Frontend:**
  - `src/config/site.ts`, `src/mocks/rules.ts`: updated free delivery threshold to ₹300 and cold-chain fee to ₹0.
  - `src/components/maps/AddressPinPicker.tsx` (lazy Leaflet + OSM map pin picker) wired into `AddressDrawer.tsx`.


---

## 6. Part 6: Fake Popups, Tiles, Cart Cards & Dead Code Cleanup
- `FreshJourneyView.tsx`: fixed `"Substitution choice"` and `"Best-before dates"` tiles to surface real guidance instead of navigating to subscriptions or showing fake depot-grading copy.
- `SubscribeAndRepeatModal.tsx`: removed fake subscription modal (along with `"Save 5%"` in `DomainPanel.tsx` and `FoodCartItem.tsx`); eligible items use `SubscribeMorningSheet`.
- `src/mocks/offers.ts`: removed fake food near-expiry offer `of-005`.
- `FoodCartItem.tsx`: removed `"₹15 included"` and `"Farm fresh check under 6 hrs"`.
- `src/store/index.ts`: `useCart.update()` now persists `grade`, `ripeness`, `substitution`, and `weightGrams` via `updateCartItemApi`.
- Removed dead files: `SubscribeAndRepeatModal.tsx`, `src/components/grocery/categories/CategoryExplorer.tsx`, and `src/components/grocery/discovery/`.


---

## 7. Part 7: Food Details Editor & 40+ Product Seed
- **Admin Endpoints (`backend/app/api/v1/expiry.py`, permission `food.content.edit`):**
  - `GET /api/v1/admin/catalogue/food-details`: lists food products with `storage`, `complaintClass`, `typicalShelfLifeDays`, `shelfLifeAfterOpening`, `allergens`, `ingredients`, and completeness score.
  - `PUT /api/v1/admin/catalogue/products/{product_code}/food-details`: updates `attrs_json.food` and emits `catalogue.food_details_updated` audit log.
- **Seed & Cleanup (`seed_food_real_demo.py`, `reset_dev.py`, `samples_service.py`):**
  - Seeds 35 additional food products (bringing food catalogue to 40+ items) with active, short-dated, and expired `StockBatch` rows, allergens, and 3 pinned customer addresses (~3, ~7, ~13 km `haversine`). Wired into `reset_e2e_database` (refuses dev DB).
  - Added `disposal_tasks` to `samples_service.py` cleanup.
- **Frontend (`src/pages/admin/catalogue/page.tsx`):**
  - Added Food Details Editor panel with completeness meter and inline save.


---

## 8. Part 8: Single `/api/v1/policies/food` Endpoint & Consistency Scan
- Added public `GET /api/v1/policies/food` (Redis cached 5 min, busted on `PUT /admin/delivery-fee`) returning `freeDeliveryThresholdPaise`, `deliveryFeeTiers`, `coldChainFeePaise`, `maxDeliveryKm`, `complaintHours`, `minShelfLifeDays`, `weightTolerancePct`, `overweightNoExtraCharge`, and `gradeDiscounts`.
- Added `useFoodPolicy()` hook in `src/lib/api/useFoodPolicy.ts`.
- Consistency scan across `src/` and `backend/app/` for legacy fake strings (`TM250412A`, `SR98765432`, `Class-III`, `15 included`, `Farm fresh check`, `12 Apr 2025`): 0 matches.
