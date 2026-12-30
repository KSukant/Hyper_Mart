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
