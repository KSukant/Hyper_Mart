# Round 3B: Warehouse Readiness + Packing Checklist · Services Hub, Refurbished, Home-made & Regional · Appliance Installation

## §0 Existing Codebase Inventory & Money Safety Check

1. **Pick/Pack Task Fields (`backend/app/models/fulfilment.py`, `backend/app/api/v1/fulfilment.py`):**
   - `PickingTask` has `task_code`, `source`, `order_id`, `warehouse_code`, `assigned_to`, `status`, `started_at`, `completed_at`, `completed_by`, `notes`. No `ready_by_at`, `packed_at`, `bay_code`, or `late_alert_sent_at` yet.
   - `PackingTask` has `task_code`, `source`, `order_id`, `warehouse_code`, `assigned_to`, `status`, `started_at`, `completed_at`, `completed_by`, `send_back_reason`, `notes`.
   - `Package` has `package_code`, `source`, `order_id`, `sequence`, `packaging_type`, `weight_kg`, `checklist_json` (freeform list, not template-enforced), `label_printed`, `label_printed_at`, `sealed`, `sealed_at`.
   - `OrderShipment` (`backend/app/models/shipments.py`) stores split bike/van shipments and slot bookings; we will add `ready_by_at`, `packed_at`, `bay_code`, and `late_alert_sent_at` to `order_shipments` (and expose on fulfilment board/tasks).

2. **Bays / Dispatch Areas:**
   - `/portal/warehouse-readiness` (`src/pages/portal/warehouse-readiness/page.tsx`) is currently a static wave UI (`INITIAL_WAVES = []`) with no backend `dispatch_bays` table or bay assignment.
   - No `zone_travel_times` table exists yet (serviceable Coimbatore pincodes live in `locations.py` / `serviceable_pincodes`).

3. **Packing Steps & Checklist:**
   - `POST /api/v1/fulfilment/packing/{task_code}/complete` completes packing without enforcing a typed checklist per item handling profile (`packing_checklist_templates` / `package_checklist_results` do not exist yet).

4. **Scan Input Handling & Worker UI (`src/components/hub/WorkerDesk.tsx`, `src/pages/warehouse/picking`, `src/pages/warehouse/packing`):**
   - `WorkerDesk.tsx` and warehouse worker pages handle manual/button scan actions, without a global keyboard-wedge scanner listener or PWA manifest/installability.

5. **Print View:**
   - Only `GET /api/v1/fulfilment/packing/{task_code}/packages/{package_code}/label` exists for package labels. No per-picker `my-pick-list.pdf` endpoint exists yet.

6. **Services Page (`src/pages/services/[...slug]/page.tsx`):**
   - Existing `/services` and `/services/:slug` pages exist in the frontend; we will upgrade `/services` into the full **Services Hub** (Refurbished Electronics, Phone Exchange, Home-made & Regional, Appliance Installation, Warranty, Bulk & Business Orders, Order on Call).

7. **Refurbished Data:**
   - `elec-refurbished` category and `attrs_json["refurbished"]` (`grade`, `warrantyMonths`, `checks`) exist as product attributes, plus `exchange_quotes` / `exchange_stock` in `backend/app/models/exchange.py`. No unit-level `refurb_units` table (serial/IMEI + 12-point inspection + 4-month `hypermart_refurb` warranty linkage) exists yet.

8. **Maker Fields (`backend/app/models/batch4.py`, `backend/app/services/batch4_media_maker_service.py`):**
   - `Maker` has `code`, `name`, `location`, `story`, `founded_year`, `photo_key`, `certs_json`, `active`. Needs `slug`, `city`, `kitchen_type`, `verified`, `fssai_no` (or `certs_json` + verification metadata) and public `/makers/:slug` + `/food/home-made` routes.

9. **Regional Tags & Search Filters (`backend/app/services/catalogue_service.py`):**
   - Products have `attrs_json` (`regional`, `refurbished`, `installation`, `handling`). No dedicated `regional_tags` or `search_synonyms` tables or `appliedFilters[]` response pill metadata exist yet.

10. **Installation Fee, `HomeFitModal`, & Installation/Technician Requests:**
    - **Money safety check:** `backend/app/services/samples_service.py` was checked and contains **zero** references to `installation` or installation fees on sample orders `S1`–`S5`.
    - `backend/app/services/pricing_engine.py` (lines 595, 650, 670) and `src/lib/delivery.ts` (lines 104–105) currently add `installation_fee` for electronics when `installation=True`. We will **stop charging any HyperMart installation fee for all new quotes** (set `installationFeePaise: 0` in new quotes while keeping any historical `orders.installation_fee_paise` untouched so `verify-samples` stays `37/37`).
    - `src/components/pdp/modals/HomeFitModal.tsx` currently only saves local `PdpSelection` state (`onSave`) and does not persist to the backend.
    - Technician visit requests (`support_cases` from cleanup) exist for after-sales/repair; no `fit_check_templates`, `fit_check_results`, `installation_terms`, `installation_requests`, or `installation_events` tables exist yet.

---

## §1 Part 1 — Warehouse Readiness & Packing Checklists
- **Migrations & Tables:** `0046_round3b_warehouse_readiness.py`
  - `order_shipments`: `ready_by_at`, `packed_at`, `bay_code`, `late_alert_sent_at`
  - `zone_travel_times`: `pincode`, `travel_minutes`, `van_travel_minutes`
  - `dispatch_bays`: `code`, `label`, `rules_json`, `active`, `sort_order`
  - `packing_checklist_templates`: `profile`, `items_json`, `version`, `active`
  - `package_checklist_results` (append-only): `package_id`, `template_profile`, `template_version`, `checked_items`, `packer_id`, `completed_at`
- **Settings (`settings` table, group "Warehouse readiness"):** `readiness.bufferMinutes` (15), `readiness.defaultTravelMinutes` (20), `readiness.lateAlertMinutesBefore` (15), `readiness.dueSoonMinutes` (30), `readiness.shifts`.
- **Routes (`backend/app/api/v1/warehouse_readiness.py`):**
  - `GET /api/v1/fulfilment/board?view=pick|pack`
  - `GET /api/v1/fulfilment/packages/{package_id}/checklist` · `POST .../checklist` · `POST .../complete`
  - `GET /api/v1/fulfilment/my-pick-list.pdf`
  - `GET /api/v1/fulfilment/bays` · `POST /api/v1/fulfilment/packages/{package_id}/bay`
  - `GET /api/v1/warehouse/reports/late-packs`
  - `GET/PUT /api/v1/admin/packing-checklists`, `/admin/dispatch-bays`, `/admin/zone-travel-times`
- **ARQ Job:** `late_pack_alerts` (every minute).
- **Frontend:** `GlobalScanInput`, `OfflineBanner`, `manifest.webmanifest`, `WorkerDesk` (Picker print + Packer checklist), `/portal/warehouse-readiness` (Mission Control), `/admin/warehouse-config`.

## §2 Part 2 — Services Hub, Refurbished Store, Home-made & Regional, Smart Search
- **Migration & Tables:** `0047_round3b_services.py` (`refurb_units`, `regional_tags`, `search_synonyms`, `makers` extensions, `products` extensions).
- **Routes (`backend/app/api/v1/services_hub.py`):**
  - Public: `GET /api/v1/services/hub`, `/api/v1/refurbished`, `/api/v1/refurbished/{unit_code}`, `/api/v1/food/home-made`, `/api/v1/makers/{slug}`, `/api/v1/search/smart`
  - Staff/Admin: `GET/POST /api/v1/staff/refurbished`, `POST /api/v1/staff/refurbished/{unit_code}/inspect`, `GET/PUT /api/v1/admin/regional-tags`, `GET/PUT /api/v1/admin/search-synonyms`
- **Frontend:** `/services`, `/services/refurbished`, `/food/home-made`, `/makers/:slug`, `/warehouse/refurb`.

## §3 Part 3 — Appliance Installation & Fit Check
- **Migration & Tables:** `0048_round3b_installations.py` (`fit_check_templates`, `fit_check_results`, `installation_terms`, `installation_requests`, `installation_events` append-only).
- **Pricing change:** HyperMart installation fee removed for all new quotes (`pricing_engine.py`, `src/lib/delivery.ts`); historical/sample orders `S1`–`S5` untouched (`verify-samples` stays 37/37).
- **Routes (`backend/app/api/v1/installations.py`):**
  - Public: `GET /api/v1/fit-check/templates/{category_code}`, `POST /api/v1/fit-check`, `GET /api/v1/installation-terms/{category_code}`
  - Customer: `GET /api/v1/me/installations`, `GET /api/v1/me/installations/{request_code}`, `POST /api/v1/me/installations/{request_code}/rate`
  - Staff/Admin: `GET /api/v1/staff/installations`, `POST .../register-brand`, `POST .../status`, `GET/PUT /api/v1/admin/fit-check-templates`, `GET/PUT /api/v1/admin/installation-terms`
- **ARQ Job:** `installation_sla_alerts` (every 15 min).
- **Frontend:** `HomeFitModal` (persists `/api/v1/fit-check`), `OrderInstallationsCard` on `/orders/:id`, `/support/installations`, `/admin/installations-config`.

## §4 How to Demo
1. **Warehouse Readiness & Packing Checklist:** Sign in as `warehouse_manager` and open `/portal/warehouse-readiness` to view the 30-min Mission Control time lanes, dispatch bay grid, and daily late-packs shift report. Sign in as `packer` on `/warehouse/worker` to tick required checklist items and seal a package into an assigned bay.
2. **Services Hub, Refurbished & Regional:** Visit `/services` -> `/services/refurbished` (filter Grade A/B/C, open 12-point report), `/food/home-made` (filter by regional tags, click maker -> `/makers/:slug`).
3. **Fit Check & Installation:** Open any electronics TV/appliance PDP -> "Will it fit?" modal saves to `/api/v1/fit-check`. On `/orders/:id` (after delivery), view the Brand Installation Tracker; sign in as `support_lead` at `/support/installations` to register a brand ticket and mark completed.
