# Beauty Upgrades: Virtual Try-On · Genuine Proof · Heat-Safe Delivery · Routine Coach

## Part 1: Virtual Try-On ("Virtual Mirror")

### Privacy Guarantee
- All camera frames, selfies, and 478 facial landmarks are processed **strictly inside the browser** (`src/features/tryon/engine/`).
- No image, video frame, or landmark coordinate is ever sent to the backend, analytics, or logs.
- All `MediaStreamTrack`s are stopped on modal close, `visibilitychange` (tab hidden), and unmount.
- Self-hosted assets: `@mediapipe/tasks-vision` WASM in `public/mediapipe/wasm/` and `face_landmarker.task` (3.76 MB) in `public/models/face_landmarker.task`.

### Backend
- **Migration:** `0053_beauty_upgrades_tryon` (settings: `tryon.enabled`, `tryon.minLuma`, `tryon.unevenLightPct`, `tryon.selfieMaxMb`).
- **Service:** `backend/app/services/beauty_tryon.py` (`amount_levels`, `get_tryon_config`, `get_tryon_catalog`, `list_incomplete_tryon_skus`, `bulk_toggle_tryon`).
- **Routes:**
  - `GET /api/v1/beauty/try-on/config` (public)
  - `GET /api/v1/beauty/try-on/catalog` (public)
  - `GET /api/v1/admin/beauty/try-on/incomplete` (`beauty.content.edit`)
  - `POST /api/v1/admin/beauty/try-on/bulk-toggle` (`beauty.content.edit`)
- **Validation:** `BeautySkuDataIn` requires `shadeHex`, `finish`, and `coveragePct` (5–100) whenever `tryOnArea` is set.

### Frontend
- **Engine:** `src/features/tryon/engine/{types,amounts,smoothing,regions,masks,light,renderer,landmarker}.ts`
- **UI:** `src/features/tryon/VirtualMirrorModal.tsx` (lazy chunk `35.79 kB`, MediaPipe chunk `166.02 kB`), `/beauty/mirror`, `/admin/beauty/try-on`, PDP "Try on" button, Cart "Try on" link.

### How to demo (Part 1)
1. Open `/beauty/mirror` (or click **Try on** on a try-on capable beauty product or cart item).
2. Choose **Use camera** (or **Upload a selfie**).
3. Switch between **Light / Right / Bold**, test **Compare**, **Snapshot** (Save/Share locally), and **Add whole look to cart**.

---

## Part 2: Genuine Proof ("Where it came from" · QR Seals · Authenticity Claims · Batch Hold)

### Backend
- **Migration:** `0054_beauty_upgrades_genuine`
  - Extended `stock_batches`: `supplier_name`, `brand_document_id`, `received_at`, `po_ref`, `status` (`active` / `on_hold`), `hold_reason`, `held_at`, `released_by`.
  - Created `authenticity_seals`, `seal_verifications` (append-only + trigger), `authenticity_claims`.
  - Settings: `seal.minItemPricePaise` (`50000`), `seal.bagSealForCheaperItems` (`true`), `authClaim.slaHours` (`48`), `authClaim.batchHoldThreshold` (`2`).
- **Permissions:** `seal.print`, `seal.apply`, `auth_claim.manage`, `auth_claim.decide`, `batch.hold.manage`.
- **Service:** `backend/app/services/genuine_proof_service.py`
  - Crockford Base32 10-char seal codes, `print_package_seals`, `apply_package_seal`, `reprint_package_seal` (voids old + creates new), `assert_package_seals_applied` (422 `SEALS_NOT_APPLIED` on `complete_package_with_checklist` / `complete_pack_task`).
  - `build_provenance` (5-node timeline with honest missing-data labels), `verify_seal` (public summary vs full buyer provenance + repeat-scan flag).
  - `create_authenticity_claim`, `update_claim_status`, `decide_authenticity_claim` (when `fake`: creates priority refund request without auto-releasing + free pickup return + auto-holds batch if claims >= threshold), `hold_or_release_batch`.
  - `auth_claim_sla_alerts_in_session` (hourly ARQ job).
- **Routes:**
  - `GET /api/v1/seals/{code}/verify` (public)
  - `GET /api/v1/products/{slug}/provenance` (public)
  - `GET /api/v1/me/orders/{code}/items/{item_id}/provenance` (customer)
  - `POST /api/v1/me/orders/{code}/items/{item_id}/authenticity-claims` (customer)
  - `GET /api/v1/me/authenticity-claims` (customer)
  - `POST /api/v1/fulfilment/packages/{pkg_id}/seals/print` (`seal.print`)
  - `POST /api/v1/fulfilment/packages/{pkg_id}/seals/{code}/apply` (`seal.apply`)
  - `POST /api/v1/fulfilment/packages/{pkg_id}/seals/{code}/reprint` (`seal.print`)
  - `GET /api/v1/authenticity-claims` (`auth_claim.manage`)
  - `POST /api/v1/authenticity-claims/{claim_id}/status` (`auth_claim.manage`)
  - `POST /api/v1/authenticity-claims/{claim_id}/decide` (`auth_claim.decide`)
  - `POST /api/v1/admin/batches/{batch_id}/hold` & `release` (`batch.hold.manage`)

### Frontend
- **API & Components:** `src/lib/api/genuineProof.ts`, `src/components/beauty/ProvenanceTimeline.tsx`.
- **Pages & UI:**
  - Public `/v/:code` (`src/pages/verify/[code]/page.tsx`)
  - PDP "Where it came from" timeline (`ProductPageShell.tsx`)
  - Order Detail "Genuine & Origin" + "Suspect it's fake?" claim modal (`src/pages/orders/[id]/page.tsx`)
  - Packer "Genuine Seals (Beauty)" print / scan-apply / reprint (`src/components/hub/WorkerDesk.tsx`)
  - Staff Authenticity Claims Desk (`/portal/authenticity-claims`)
  - Admin/Inventory Batch Hold & Release (`src/pages/portal/inventory/page.tsx`)

### How to demo (Part 2)
1. On a beauty PDP, scroll to **Where it came from** to inspect the brand/distributor/warehouse provenance trail.
2. In the Packer screen, click **Print seals**, then **Apply seal** (or scan the code) before completing packing.
3. Visit `/v/<SEAL_CODE>` (or click **Genuine & Origin → Verify seal** on an order item) to verify authenticity, or submit a **Suspect it's fake?** claim and review it in `/portal/authenticity-claims`.
