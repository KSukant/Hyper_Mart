# Checkout v2 Architecture & Flow Comparison

## 1. Current Flow Audit (Before Checkout v2)

### Screens & Step Flow
1. **Product Detail Page (`src/components/pdp/ProductPageShell.tsx`)**
   - Clicking **Buy now** mutates the main shopping cart (`addToCartAction(cartItem)`) and navigates to `/checkout` (leaving other cart items mixed into the Buy Now purchase).
   - Guests are interrupted by `SignInModal` before the item is even added.
2. **Cart Page (`src/pages/cart/page.tsx`)**
   - Line items + `CartCheckoutSidebar.tsx` → **Proceed to Checkout** navigates to `/checkout`.
   - Uses frontend `getCartCharges` instead of server `quote_cart`.
3. **5-Step Checkout Wizard (`src/pages/checkout/page.tsx`)**
   - **Step 1 — Address:** Choose saved address or open `AddressDrawer` (all fields shown upfront, not pincode-first). Tap **Continue to Delivery**.
   - **Step 2 — Delivery:** Pick day + slot chip per shipment group, optional installation slot, optional gift wrap. Tap **Continue to Review**.
   - **Step 3 — Review:** Static review card (even shows hardcoded `"Tomorrow, 10:00 AM – 12:00 PM"` in one summary block). Tap **Continue to Payment**.
   - **Step 4 — Payment:** Pick UPI / Card / Netbanking / Wallet / COD, then tap **Pay ₹X** → calls `POST /api/v1/checkout` (`execute_checkout`) → opens Razorpay or verifies COD OTP.
   - **Step 5 — Confirmation:** Inline confirmation or redirects to `/orders/[id]`.

### Tap Counts (Before)
| User Type | Path | Taps | Notes |
|---|---|---:|---|
| **Returning customer** | Buy Now | **6–7 taps** | Buy Now → Continue (Address) → Pick slot → Continue (Delivery) → Continue (Review) → Pay |
| **Returning customer** | Cart → Checkout | **6–7 taps** | Checkout → Continue (Address) → Pick slot → Continue (Delivery) → Continue (Review) → Pay |
| **New customer** | Cart / Buy Now | **15–18 taps** | Sign-in modal (channel + identifier + OTP + profile name/email/terms) + Add address form + 4 wizard steps |
| **Guest** | Buy Now / Cart | **Blocked** | Cannot preview checkout or build a session before signing in; `/checkout` opens sign-in modal over empty state |

### Where Prices Can Jump or Users Can Get Stuck
1. **Frontend vs Server Quote Drift:** Cart and Checkout Steps 1–3 compute fees locally via `getCartCharges()` (`src/lib/delivery.ts`), whereas `POST /api/v1/checkout` computes the authoritative bill via `quote_cart()` (`backend/app/services/pricing_engine.py`). Price/offer/threshold differences only surface when clicking **Pay**.
2. **COD Fee Surprise:** Selecting COD on Step 4 adds the ₹25 COD fee only at the final step.
3. **No Best-Offer Auto-Apply:** Customers do not see the best eligible offer auto-applied with a breakdown of why other offers are locked.
4. **Lost State on Refresh/Back:** Step progress, selected slot, gift options, and payment method live only in React component state on `/checkout`.
5. **Buy Now Pollutes Cart:** Buy Now adds to the customer's persistent cart instead of isolating a single-item checkout session.
6. **Stale Hold / Payment Edge Cases:** Stock hold is created only at `POST /api/v1/checkout` (not when entering checkout), and Razorpay webhook delays rely on manual polling without a unified session reconciliation job.

---

## 2. New Flow (Checkout v2)

### Architecture & Routes
- **Tables (`0028_checkout_v2.py`):** `checkout_sessions` (`CS-…`, hold timer, quote snapshot, `quote_version`, status) and `checkout_events` (funnel telemetry).
- **Backend APIs:** `GET /checkout/smart-defaults`, `POST /checkout/sessions`, `GET /checkout/sessions/latest-open`, `GET/PATCH /checkout/sessions/{code}`, `POST /checkout/sessions/{code}/pay`, `POST /checkout/sessions/{code}/verify`, `GET /checkout/sessions/{code}/status`, `POST /checkout/sessions/{code}/confirmed-viewed`, `POST /auth/inline/start`, `POST /auth/inline/verify`, `GET /orders/{code}/calendar.ics`, `GET /admin/reports/checkout-funnel`.
- **ARQ Jobs:** `reconcile_pending_checkout_payments` (every 5 min) and `send_abandoned_checkout_reminders` (every 15 min).
- **Admin Funnel Location:** Admin → Reports (`/admin/reports`) → **Checkout Funnel** card.

### Tap Counts (Before → After)
| User Type | Before | After | Flow |
|---|---:|---:|---|
| **Returning customer (Express Buy Now)** | 6–7 taps | **2 taps** | Buy Now (opens `ExpressBuySheet` with smart defaults + best offer) → Pay ₹X |
| **Returning customer (Full Checkout)** | 6–7 taps | **3–4 taps** | Cart → Checkout (opens `/checkout/{code}` with smart defaults) → Confirm/Pay |
| **New customer** | 15–18 taps | **7–9 taps** | Single page `/checkout/{code}`: inline OTP → pincode-first address → slot chip → Pay |
| **Guest** | Blocked | **Unblocked** | Inline OTP inside `ExpressBuySheet` or Card 1 on `/checkout/{code}` preserves items & continues |

### State Screens (`PaymentStateOverlay.tsx`)
- `processing`: Calm confirmation screen with 3 progress steps, SSE + polling, back-button guard.
- `failed`: Reassuring message (`No money was taken` or 5–7 day auto-refund hint), Retry same / Try another / Switch to COD.
- `pending_long`: Bank delay screen with notification promise + link to `/orders/{code}`.
- `price_changed` (409): `QUOTE_CHANGED` sheet showing `changes[]` + Confirm & pay / Review.
- `stock_gone`: Inline per-item card (`Only X left` / `Sold out`) with reduce qty or remove.
- `expired`: `"Your items were released"` with one-tap `"Hold items again"`.
- `offline`: Network offline banner (`OfflineBanner`) disabling payment while disconnected.

### Verification Summary
- `ruff check .`, `ruff format --check .`, `mypy app`: 0 errors (141 source files, 211 files formatted).
- `npm.cmd run backend:seed:verify-permissions`: passed (`roles: 14, permissions: 43, grants: 56, errors: []`).
- `npm.cmd run backend:verify-access`: 462 checks, 0 mismatches.
- `npm.cmd run backend:security`: passed (`bandit` + `pip_audit`).
- `npm.cmd run backend:seed:verify-samples`: 37/37 passed (`netRevenuePaise: 2625000`).
- `npm.cmd run build`: passed.
- `npm.cmd run backend:test`: **155 passed, 0 failed** (including `tests/test_checkout_flow_v2.py` 3/3 passed).
- `npx.cmd playwright test tests/e2e/checkout-flow-v2.spec.ts --reporter=list`: **3 passed, 0 failed**.
- Full `npx.cmd playwright test tests/e2e --reporter=list`: **5 passed, 29 failed, 25 did not run** (after `api-admin.spec.ts:68` timed out at 150s, `vite preview` exited and subsequent specs hit `ERR_CONNECTION_REFUSED` on `:3000`).


