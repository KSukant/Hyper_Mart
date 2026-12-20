# Batch 4: Experience Polish — Implementation Notes

**Started from:** `before-batch4` (after `phase-10-complete` + `docs: solution audit`)

## Part F: Profile & Feedback Engines
- **DB:** `0020_batch4_profile_feedback.py` (`customer_profiles`, `product_feedback` + `hypermart_app` grants).
- **Backend:** `app/models/batch4.py`, `app/services/batch4_profile_feedback_service.py`, `app/api/v1/batch4.py` (`GET/PUT /me/profile`, `GET /me/feedback/pending`, `POST /me/feedback`, `GET /products/{slug}/insights` cached 10m in Redis), `POST /uploads/feedback-photo`, delivery `feedback_prompt` notification linking to `/feedback?order=CODE`.
- **Frontend:** `src/lib/api/batch4.ts` (`useMeProfileStore`, feedback & insights APIs), `/account/me` page, `/account` Profile Strength ring, `<ProfileInvite />` component, `/feedback` 10-second chip sheet, `"Rate items (10 sec)"` banner on `/orders/[id]`.

## Part 1: Storefront Media, Makers, Product Q&A
- **DB:** `0021_batch4_media_makers_qa.py` (`makers`, `products.maker_id`, `product_media`, `product_questions` + `hypermart_app` grants).
- **Backend:** `Maker`, `ProductMedia`, `ProductQuestion` models; `POST /uploads/product-video` + `GET /uploads/product-video/{filename}` (MP4/WebM up to 25 MB); `batch4_media_makers_qa_service.py` + endpoints in `batch4.py` (makers CRUD, product media + maker assignment, search-as-you-type Q&A, helpful vote, Support `POST /support/cases/{case_code}/publish-qa`).
- **Frontend:** `src/pages/admin/makers/page.tsx` (`/admin/makers` + sidebar link), Admin product editor video upload + maker assignment, Support `"Publish as public answer"` box, PDP `ProductMakerAndQa.tsx` (`"Made by"` card + search-as-you-type Q&A) and vertical `<video>` playback in `ProductMediaGallery.tsx`.

## Part 2: Beauty "People like you"
- **Backend:** `get_product_insights` in `batch4_profile_feedback_service.py` aggregates `bySkinType`, `byUndertone`, and `topReasons` with `MIN_CONFIDENCE_N = 5` guard.
- **Frontend:** `src/components/pdp/BeautyPeopleLikeYou.tsx` (`"Your fit"` card, skin-type horizontal bars, undertone check, top reasons, `<ProfileInvite domain="beauty" />`), wired into `ProductPageShell.tsx`; `BeautyProductCard.tsx` shows `"Suited to [skin type]"` chip when customer profile matches.

## Part 3: Fashion "Fit Twin" + Colour Truth
- **Backend:** `get_product_insights` adds `fitComplaintFlag` (`runs_small + runs_large >= 40%`, `n >= 8`) & `colourComplaintFlag` (`different_shade >= 30%`, `colourN >= 8`); `GET /me/fit-twin/{slug}` recommends size from ±5cm height peers; `GET /admin/catalogue/quality-flags` lists flagged products.
- **Frontend:** `src/components/pdp/FashionFitTwin.tsx` (`Fit Twin` size recommendation, `<ProfileInvite domain="fit" />`, `True to size` & `Colour truth` bars) wired into `ProductPageShell.tsx`; `src/pages/admin/products/page.tsx` displays Fit/Colour alert badges.

## Part 4: Electronics "Made for your day"
- **DB:** `0022_batch4_use_case_rules.py` (`use_case_rules` table + seeded defaults for `study`, `office`, `gaming`, `editing`, `streaming`, `calls` + `hypermart_app` grants).
- **Backend:** `UseCaseRule` model; `batch4_electronics_fit_service.py` + endpoints in `batch4.py` (`GET /electronics/use-case-rules`, `PUT /admin/electronics/use-case-rules/{use_case}`, `POST /electronics/fit`).
- **Frontend:** `ElectronicsMadeForDay.tsx` on PDP (`<ProfileInvite domain="device" />` + verdict), `ElectronicsProductCard.tsx` fit chip, `TechStudioView.tsx` batch evaluation + `"Best for me"` sort, `/admin/use-case-rules` editor.

## Part 5: True Cost Meter + Unit Price
- **Backend:** `batch4_ownership_service.py` + `GET /products/{slug}/ownership?years=&hours=`, `GET/PUT /admin/ownership-rate` (TN electricity rate in `settings`, default 750 paise/kWh).
- **Frontend:** `TrueCostMeter.tsx` interactive ownership calculator on Electronics PDP; unit-price (`₹/100g`, `₹/kg`) on `GroceryProductCard.tsx` and `Cost per use` chip on `BeautyProductCard.tsx`.

## Part 6: Beauty Routine Builder
- **DB:** `0023_batch4_routines.py` (`beauty_routines` table + `hypermart_app` grants).
- **Backend:** `BeautyRoutine` model; `batch4_routine_service.py` (AM/PM steps, active ingredient clash detection, run-out countdowns, `GET/PUT /me/routine`, `POST /me/routine/check-cart`); ARQ daily cron `scan_beauty_routine_low_stock`.
- **Frontend:** `src/pages/account/routine/page.tsx` (`/account/routine`), `+ AM / + PM routine` buttons on Beauty PDP, and routine clash notice on Cart (`/cart`).

## Part 7: Freshness Promise (Produce)
- **DB:** `0024_batch4_freshness_promise.py` (`grade_photo_key`, `packed_grade`, `packed_ripeness`, `packed_at` on `order_items`).
- **Backend:** `POST /uploads/grade-photo`, `POST /fulfilment/orders/{order_code}/items/{item_id}/grade-photo` (saves & notifies customer), `GET /me/orders/{order_code}/freshness`, `POST /me/orders/{order_code}/items/{item_id}/freshness-claim` (24h window -> high-priority SupportCase), 35% max grade-C discount cap in `pricing_engine.py`, weekly ARQ `scan_freshness_spot_check`.
- **Frontend:** `WorkerDesk.tsx` packer grade-photo + grade/ripeness capture; `OrderFreshnessCard.tsx` (`"Packed for you"` + `"Not as promised?"` claim) on `/orders/[id]`.

## Part 8: Rider Arrival Handshake + Guard Pass + Map Pin
- **DB:** `0025_batch4_arrival_map_pin.py` (`customer_addresses.lat/lng`, `delivery_assignments.arrived_at`, `arrival_note`, `customer_arrival_response`, `customer_arrival_note`, `guard_pass_token`, `guard_pass_expires_at`).
- **Backend:** `batch4_arrival_service.py` + endpoints in `batch4.py` (`POST /delivery/{code}/arrived`, `POST /me/orders/{code}/arrival-response`, `GET /me/orders/{code}/guard-pass`, `GET /pass/{token}` public PII-safe pass, `PUT /me/addresses/{id}/pin` Coimbatore radius check).
- **Frontend:** `HubPanels.tsx` `"I'm at the gate"` button, `OrderArrivalBanner.tsx` sticky 1-tap response banner on `/orders/[id]`, `src/pages/pass/[token]/page.tsx` (`/pass/:token`) Guard Pass page.

## Part 9: Smart Slot Nudge + COD to UPI
- **DB:** `0026_batch4_slot_nudge.py` (`slot_confirmation`, `slot_nudge_sent_at`, `slot_confirmed_at` on `orders`).
- **Backend:** `batch4_slot_nudge_service.py` + endpoints in `batch4.py` (`POST /me/orders/{code}/slot-action`, `POST /me/orders/{code}/pay-online` idempotent payment intent); ARQ cron `send_smart_slot_nudges` every 10 minutes.
- **Frontend:** `OrderSlotNudgeCard.tsx` on `/orders/[id]` (`"I'll be home"`, `"Reschedule"`, `"Pay online / UPI"`).

## Part 10: Heavy Load Card
- **DB:** `0027_batch4_heavy_load_earnings.py` (`heavy_bonus_paise`, `decline_reason` on `delivery_assignments`; `partner_earning_entries` table + `hypermart_app` grants).
- **Backend:** `PartnerEarningEntry` model; `batch4_heavy_load_service.py` + endpoints in `batch4.py` (`GET /delivery/assignments/{code}/load`, `POST /delivery/assignments/{code}/load-decision`, `GET /delivery/earnings`); `delivery_service.py` credits `PartnerEarningEntry` on delivery completion.
- **Frontend:** `DeliveryPartnerEarningsPage` (`/delivery-partner/earnings` + sidebar link), Heavy Load badge in `HubPanels.tsx`.

## Part W: Demo Seed, Docs & Final Verification
- **Demo Seed:** `backend/app/seed/seed_batch4_demo.py` + `npm.cmd run backend:seed:batch4-demo` in `package.json` (creates makers, product media, answered Q&A, electronics use-case rules, customer profiles, feedback, beauty routines, and delivery partner earnings idempotently; not run on dev `hypermart` without user confirmation).
- **Sample Reset Compatibility:** `backend/app/services/samples_service.py` updated so `reset_all_activity` clears `partner_earning_entries` and `product_feedback` before `orders`, and `remove_sample_orders` deletes `partner_earning_entries` for sample orders before `orders`.
- **Docs:** Updated `docs/API_CONTRACT.md` (Batch 4 endpoints) and `docs/SOLUTION_AUDIT.md` (Batch 4 status updates).
- **Verification Results:**
  - `ruff check .`, `ruff format --check .`, `mypy app`: 0 errors.
  - `npm.cmd run backend:seed:verify-permissions`: passed (`roles: 14, permissions: 43, grants: 56, errors: []`).
  - `npm.cmd run backend:security`: passed (`bandit` + `pip_audit`).
  - `npm.cmd run backend:migrate` (`0027` head on dev `hypermart`) + `npm.cmd run backend:seed:verify-samples`: 37/37 passed (`netRevenuePaise: 2625000`).
  - `npm.cmd run build`: passed.
  - `npm.cmd run backend:verify-access`: 406 checks, 0 mismatches (includes Batch 4 endpoints: profile, feedback, insights, questions, routine, freshness claim, arrival, guard pass, slot-action, pay-online, heavy load decision, earnings).
  - `npm.cmd run backend:test`: **152 passed, 0 failed** (fixed `Asia/Kolkata` timezone handling in `src/lib/format.ts`, `src/lib/delivery.ts`, `src/lib/api/checkout.ts`, `src/lib/api/mappers.ts`, `tests/e2e/helpers/api.ts`, and `test_catalogue_locations.py` / `test_customer_profile.py` / `test_sold_by_weight.py`).
  - `npx.cmd playwright test tests/e2e/batch4-experience.spec.ts --reporter=list`: 2/2 passed.
  - Full `npx.cmd playwright test`: 60 passed, 32 failed, 12 did not run (16.4m) — 1 `01:58 AM IST` same-day slot `s-09` failure in `api-customer.spec.ts`, and `net::ERR_CONNECTION_REFUSED at http://localhost:3000/...` after the Playwright webServer exited partway through (`api-staff.spec.ts`, `batch4-experience.spec.ts`, `support-complaint-flow.spec.ts`, plus `homepage-snapping.spec.ts` and `mobile-responsiveness.spec.ts`).
