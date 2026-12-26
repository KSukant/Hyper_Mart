# Round 2 Solutions

## §0. What exists today vs. what Round 2 decides

| Topic | Exists today (file → behaviour) | Conflict / gap vs Round 2 |
|---|---|---|
| Order edit / qty / variant | None. `order_actions_service.py` has only `change_order_slot` and `change_order_address`. | Build: `order_edits`, edit preview/apply, payment adjustments. |
| Change / cancel window | `order_actions_service.compute_order_actions` allows change/cancel until order status leaves `PRE_PACK_CHANGE_STATUSES` / `cancel_statuses` ("until Packed"). | **Conflicts**: replace with 5-min window + picking-start cutoff. Add `edit` and `addItems` to the `actions` object. |
| Add items to open order | None. | Build (90 min prepaid / 5 min COD). |
| Substitution preference | `orders.substitution_pref` (`models/orders.py:106`) and `checkout_v2` model (`models/checkout_v2.py:67`): order-level only. | Gap: needs a per-line `order_items.substitution_pref` and the checkout chooser. |
| Substitution during picking | `fulfilment_service.py` ~425–625: the picker marks short; if the order pref is `substitute_similar` they pass `substitute_sku_code`, which is rejected if pricier (`SUBSTITUTE_PRICE_TOO_HIGH`). No candidates, no customer ask, no timer. | **Conflicts/gap**: build `substitution_requests`, candidate ranking, the 10-min customer card and the expiry job. |
| Return policies | `return_policies` (`models/catalogue.py:26`): code, type, window_days/hours, label, conditions[], evidence_required[], refund_method, integer `version`. One mutable row per policy; no history. | **Conflicts**: need append-only `return_policy_versions` and snapshots on order items. |
| Return request flow | `returns_service.py` (`get_order_return_eligibility`, `create_return_request`, `cancel_customer_return`). `returns` has a single free-text `reason` and one `evidence_object_key`. | Gap: reason codes, evidence[], resolution, size exchange, pickup slot. |
| Return pickup | `assign_return_pickup`, `record_return_pickup`, `handover_return_to_warehouse`. No QR, checklist or customer handover tap. | Build: `return_pickup_codes`, `return_pickup_checks`. |
| Return QC | `inspect_return`. | Gap: `refund_hold`, QC queue, SLA alerts, fail path. |
| Custody serials | `stock_serials`, `custody_checkpoints`, `swap_suspected` (custody_service). | Reuse for the pickup serial match. |
| Accessory compatibility | Frontend only: `src/components/pdp/modals/CompatibilityModal.tsx` with fake data from `src/lib/electronicsData.ts` and the text "Guaranteed 100% plug-and-play match" (line ~269). `batch4_electronics_fit_service.py` is a separate electronics-fit service. No device or compatibility tables. | **Conflicts**: remove fake data and the "100%" text; build real tables and the Fit UI. |

Latest migration: `0036_order_share_links.py`, so Round 2 migrations start at 0037.

---

## Part 1. Edit order, add to open order, live substitution

### Tables (migration `0037_round2_order_edits`)
`order_edits`, `order_payment_adjustments`, `substitution_requests`, `ops_call_tasks`, plus `order_items.substitution_pref`. All four tables grant `SELECT, INSERT, UPDATE` to `hypermart_app`. Edits and adjustments are state tables, not append-only. The refund-source check gained `order_edit`. Codes use the existing `next_business_code` (`OE-00001`, `PA-00001`, `SR-00001`, `CALL-00001`) rather than the dated format in the brief.

### Routes
Customer (`require_customer`; another customer's order returns 404):
- `POST /me/orders/{code}/edit-preview`, `POST /me/orders/{code}/edit`, `POST /me/orders/{code}/edit/verify-payment`
- `GET /me/open-orders/eligible`, `POST /me/orders/{code}/add-items/preview`, `POST /me/orders/{code}/add-items`
- `PUT /me/orders/{code}/substitution-prefs`, `GET /me/orders/{code}/changes`
- `GET /me/substitutions/active`, `POST /me/substitutions/{id}/decide`, `POST /me/substitutions/{id}/verify-payment`

Warehouse (`fulfilment.substitution.offer`; Picker on their own assigned task, Warehouse Manager within their warehouse):
- `POST /fulfilment/pick-lines/{id}/short`, `POST /fulfilment/pick-lines/{id}/offer-substitution`, `GET /fulfilment/substitution-requests/{id}`
- `{id}` is a pick-line UUID or the order line code that the picker screen already uses.

Ops: `GET /admin/substitutions`, `POST /admin/substitutions/{id}/decide` (audited), `GET /admin/ops-call-tasks`, `PATCH /admin/ops-call-tasks/{id}`.

Checkout v2 `PATCH /checkout/sessions/{code}` accepts `substitutionPref` (legacy and new values) and `substitutionPrefs` (skuCode → pref).

### Jobs (ARQ, every minute)
`revert_unpaid_order_edits` and `expire_substitution_requests`. Both are idempotent and row-locked (`skip_locked`).

### Settings (Admin → Settings)
Group `orderEdit`: `windowMinutes=5`, `addItemsPrepaidMinutes=90`, `addItemsCodMinutes=5`, `extraPaymentMinutes=10`.
Group `substitution`: `replyMinutes=10`, `priceBandPct=15`, `candidates=3`, `defaultPref=remove_refund`.

### Notification templates
`order_edit_applied`, `order_edit_refund`, `order_edit_payment_needed`, `order_edit_reverted`, `items_added`, `substitution_requested`, `substitution_result`. The payment-needed, reverted and substitution templates are `urgent`, so they bypass quiet hours.

### Files touched
Backend: `services/order_edit_service.py`, `services/substitution_service.py`, `api/v1/order_edits.py`, `models/order_edits.py`, `order_actions_service.py` (the `actions` object now has `edit`, `addItems`, `slot` and `address`, and change/cancel follow the edit window), `order_service.py` (cancel gate, `variants`, `pendingEdit`, timeline), `payment_service.py` (webhook falls through to adjustments), `checkout_v2_service.py`, `worker.py`, `permission_matrix.py`, `verify_access.py`.
Frontend: `EditOrderSheet`, `AddToDelivery`, `SubstitutionCard`, `SubstitutionBanner`, `OrderChangesCard`, `SubstitutionChooser`, `hub/SubstitutionOffer`, `pages/portal/substitutions`, and the Admin settings groups.

### Rules as built
- `edit_until = placed_at + windowMinutes`. Both windows close early once any pick task is `in_progress`, `completed` or `blocked`. This replaces "until Packed" and gives 423 `EDIT_WINDOW_CLOSED` / `ADD_WINDOW_CLOSED`.
- The delivery fee is never recomputed. `delta = items(new) − items(old)`, both quoted now through `quote_cart`, so offers are re-evaluated and any price drift on untouched lines shows up in `changes[]`.
- `quoteVersion` is a CRC of the new line set and delta. A stale version gives 409 `QUOTE_CHANGED` with the fresh preview.
- Delta below zero is applied at once. The refund goes to the original payment, capped at the captured amount, and any remainder goes to the wallet. Wallet-paid orders get wallet credit. COD lowers `cod_due_paise`, and a risky customer's 20% advance is recomputed with any excess refunded.
- Delta above zero on a prepaid order is paid from the wallet if the balance covers it. Otherwise the edit becomes `pending_payment`, the extra stock is reserved, and a Razorpay order is created for the delta. Payment through verify, webhook or the late path applies the edit. If it isn't paid before `expires_at`, or picking starts, the job sets it to `reverted` and releases the stock. A payment that arrives after the revert is credited to the wallet and the customer is notified. On COD, a customer with an advance pays the extra 20% online.
- Add-items uses the same machinery, with a separate-delivery check (van or heat rule, via `shipment_service`) and no fee change. An eligible order is one of the customer's own orders whose add window is open.
- Substitution candidates:
  - same leaf category, in stock for the short quantity, same sold-by-weight mode and veg flag
  - pack size within ±25% and price within ±`priceBandPct`
  - ranked by same brand, then closest price, then rating; the original SKU is excluded
- The picker can only remove candidates. A request has `replyMinutes` to answer. An empty candidate list applies the preference at once. `call_me` also opens an ops call task.
- Expiry: `remove_refund` removes the item and refunds it. `best_match` takes the top candidate only if it costs no more than the original, otherwise it removes and refunds. A swap that needed extra money and was never paid is treated as a skip and refund.

### Edge cases handled
The window ends while the sheet is open: save returns 423 and the sheet shows its closed state. Two tabs editing at once: the row lock plus the partial unique index on `pending_payment` give 409 `EDIT_PENDING_PAYMENT`, and a stale version gives 409 `QUOTE_CHANGED`. Picking starts during `pending_payment`: the job reverts the edit. Payment arrives after the revert: wallet credit plus a notification. An offer lost by an edit shows in `changes[]`. Removing the last item runs the cancel flow. A decision after the timer returns 410 `SUBSTITUTION_EXPIRED` with what was applied. Weighted lines are edited in 250 g steps and are not offered swaps or add-to-delivery.

### Known limits
- (Fixed in the cleanup) Weighted lines are now re-reserved in grams on edit and remove. Edits on split orders re-plan the bike and van shipments from the remaining lines and refuse a change that touches a shipment that already left (`SHIPMENT_LOCKED`).
- The sheet, add-to-delivery button and swap cards use the existing design tokens but have not been checked visually, per the no-screenshots rule.

### How to demo
1. Customer: place a prepaid order, open **Orders → the order → Edit order** (a countdown chip shows), raise a quantity and tap **Save & pay**. The order and **Changes to your order** update.
2. Customer: open a product page or card while an order is in its add window and tap **Add to … delivery**.
3. Checkout: **If something is out of stock** has the three choices plus **Set per item**.
4. Picker (WH-411): in **Picking now**, tap **Short · offer a swap**, choose the missing quantity, remove any unsuitable candidates and tap **Ask customer**.
5. Customer: a banner appears on any page and a card on the order page. Pick a swap or **Skip & refund**.
6. Operations Manager: **Portal → Substitutions** (Waiting / Auto-applied / Call tasks).
7. Admin → Settings → **Order edits** and **Substitutions**.

## Part 2. Versioned return policy, pickup QR checklist, size exchange

Migration `0038_round2_returns`. New returns carry `returns.flow = 'v2'`. The older request → approve → assign → inspect flow is untouched and still works for its own rows.

### Tables
| Table / column | Purpose |
|---|---|
| `return_policy_versions` | Append-only versions (`RPV-xxxxx`): `rules` JSON, customer summary text, `effective_from`. Grants `SELECT, INSERT` only. |
| `return_policies.current_version_id` | Current version. Every existing policy was backfilled as version 1. The master seed also creates version 1 for any new policy. |
| `order_items.return_policy_version_id`, `return_policy_snapshot` | The rules the customer bought under. Eligibility and QC always read this snapshot. |
| `orders.return_rules_ack_at`, `return_rules_ack_lines`, `checkout_sessions.return_rules_ack_lines` | The checkout tick for special-rule items. |
| `returns` (new columns) | `flow`, reason, resolution, refund method, exchange SKU / reservation / state, `mismatch`, `swap_suspected`, `refund_hold`, QC result, notes, photos, due and alert times, pickup slot, refund link, partial refund. |
| `return_items.reason_code`, `evidence_keys` | Per-line reason and photos. |
| `return_pickup_codes` | Only hashes of the QR token and 6-digit code. The raw values are re-derived by HMAC from the return code and a nonce, so the customer can see them again. |
| `return_pickup_checks` | Append-only (`INSERT, SELECT`). The newest row is the current checklist. The handover writes a new row. |

### Routes
- **Customer:** `GET /me/orders/{code}/returns/eligibility`, `POST /me/orders/{code}/returns` (Idempotency-Key), `GET /me/returns`, `GET /me/returns/{id}`, `GET /me/returns/{id}/pickup-code?refresh=`, `POST /me/returns/{id}/handover-confirm`, `GET /me/returns/{id}/receipt.pdf`, `POST /me/returns/{id}/cancel`, `POST /me/returns/{id}/qc-choice`.
- **Rider** (`returns.pickup.check`, assigned only): `GET /delivery/returns/mine`, `POST /delivery/returns/scan`, `POST .../{id}/check`, `.../handover-otp`, `.../exchange-handover`, `.../complete`.
- **Warehouse QC** (`returns.qc`, own warehouse): `GET /warehouse/returns/qc-queue`, `POST /warehouse/returns/{id}/qc`.
- **Support** (`returns.partial_refund`): `GET /support/returns-v2[/{id}]`, `POST /support/returns/{id}/partial-refund`.
- **Admin** (`returns.policy.manage`): `GET/POST /admin/return-policies`, `GET/POST /admin/return-policies/{id}/versions`.
- The product detail response now carries `returnRule`, and the checkout session carries `returnRules`, `ackRequired`, `ackLines` and `returnRulesAcked`. `PATCH` takes `returnRulesAck`.

### Jobs
`expire_return_pickup_codes` (hourly, :05) and `qc_sla_alerts` (hourly, :35).

### Settings (Admin → Settings → Returns)
`returns.photoRequiredAbovePaise` (₹2,000), `qcSlaHours` (48), `pickupCodeTtlHours` (72), `maxPhotos` (5).

### Rules as built
- A new policy version never touches an existing order. Eligibility, QC and the support desk read the order line's snapshot.
- Checkout asks for a tick only when the cart holds a not-returnable or exchange-only item. Pay returns 422 `RETURN_ACK_REQUIRED` until the tick is saved.
- A not-returnable item with a defect reason opens a quality complaint instead of a return.
- A size exchange reserves the new size under `{return_code}-EX`. A failed checklist or a mismatch releases it and refuses the new-size handover. If the size just sold out, the error carries `offerRefund` so the sheet can switch to refund.
- A pickup with a mismatch is still collected, but with `refund_hold`. QC pass restocks the item and creates a refund (original payment, or wallet when there was no online payment). QC fail needs notes and a photo and creates no refund.
- After a QC fail the customer can have the item sent back or accept a partial refund offered by support.
- Quiet hours are skipped for the handover prompt.

### Edge cases handled
Customer offline during handover: the rider uses the OTP. Code expired or already used: the customer gets a new code with "Get a new code". Cancel is allowed only before the rider has started the check. A rider who isn't assigned gets 404 on scan. Another customer's return gives 404.

### Known limits
- (Fixed in the cleanup) A return pickup now uses the same rider slot capacity as deliveries: full slots are hidden and a cancelled return frees its slot.
- (Fixed in the cleanup) A size exchange may pick a different-price size. A dearer size is paid online before the new size is handed over (a paid extra goes to the wallet if the exchange is cancelled or fails). A cheaper size is refunded after QC passes.
- There is no separate `picked_up` status. `picked_up_at` is set and **Complete** moves straight to `qc_pending`. Sending an item back is the status `returned_to_customer`.
- Custody checkpoints are simplified to expected and seen serial numbers.
- The screens use the existing design tokens but have not been checked visually, per the no-screenshots rule.

### How to demo
1. Admin → **Return Policies**: open Fashion, change the window and save a new version. Older orders keep their old text.
2. Customer: add a packaged-food item and check out. The amber rules card has to be ticked before **Pay**.
3. Customer: on a delivered fashion order, **Return / exchange** → reason → resolution (**Exchange size**) → slot → confirm. The order shows the timeline and the **Return QR** card.
4. Rider: **Delivery → Return pickups (QR)**. Enter the 6-digit code, tick the checklist (try **Not as described**), save the check. The customer sees "… is checking your item" and taps **Confirm handover**. The rider taps **Complete pickup**.
5. Warehouse: **Returns → Return QC queue** → Pass or Fail (fail needs notes and a photo).
6. Portal → **Returns Desk**: see the snapshot and checklist, and offer a partial refund on a failed return.

## Part 3. Accessory fit ("Fits your phone")

Migration `0039_round2_accessory_fit`. The answer always comes from a row in the compatibility matrix. **No row means "Not confirmed"** everywhere (listing, product page, cart). Nothing is inferred, and no text says "100%" or "guaranteed".

### Tables
| Table / column | Purpose |
|---|---|
| `device_models` | Phones, tablets, laptops, watches, earbuds. Business code `DM-xxxxx` (this is the `id` the API shows), brand, model, variant, release year, `aliases` (GIN index). Unique on (brand, model, variant). |
| `customer_fit_devices` | A customer's saved devices (nickname ≤ 30). A partial unique index allows exactly one primary. Separate from warranty. |
| `accessory_compatibility` | `compatible` or `not_compatible` per product, optionally per SKU, with a note ≤ 120. Two partial unique indexes replace `coalesce(sku_id,'')`. Deleting a row makes the pair unknown. |
| `compat_requests` | "Ask us to confirm", deduped per (customer, product, model). `notified_at` is set when a rule is added. |
| `products.accessory_type` | Marks products that use fit checks. Must be one of `compat.categories`. |
| `cart_items.compat_ack_other_device`, `checkout_sessions.compat_ack_skus` | The "It's for another device" acknowledgement. |
| `order_items.compat_result`, `compat_device_model_id`, `compat_ack_other_device` | Saved at placement. Later rule changes never change an old order. |

### Routes
- **Public:** `GET /device-models?q=&type=` (max 20), `GET /products/{slug}/compatibility?device=`, `GET /products/{slug}/compatible-models`.
- **Customer:** `GET/POST /me/fit-devices`, `PATCH/DELETE /me/fit-devices/{id}`, `POST /products/{slug}/compat-requests`.
- **Catalogue:** `GET /catalogue/products?device=` adds `compat` to accessory products. `fitsDevice=` keeps only `compatible` ones and returns `fitHidden`.
- **Cart:** `PATCH /cart/items/{sku}` accepts `compatAckOtherDevice`. The cart response carries `compat` on accessory lines.
- **Checkout:** the session carries `compat` and `compatAckRequired`. `PATCH` takes `compatAck: {skuCode: true}`. Paying with an unacknowledged not-compatible line gives `422 COMPAT_ACK_REQUIRED`. The older `POST /checkout` refuses such lines with the same code.
- **Admin** (`compat.manage`): `GET/POST/PATCH /admin/device-models`, `POST /admin/device-models/import`, `GET/PUT /admin/compatibility`, `POST /admin/compatibility/import`, `PUT /admin/compatibility/accessory-type`, `GET /admin/compatibility/settings`. `GET /admin/compat-requests` also needs only `compat.requests.view`.
- Permissions: `fitdevice.manage.self`, `compat.manage`, `compat.requests.view`.

### Settings (Admin → Settings → Accessory fit)
`compat.categories` (7 default types) and `compat.maxDevicesPerCustomer` (5).

### Rules as built
- Lookup order: SKU row, then product row, then unknown. The listing uses the product's default SKU.
- The badge device is the main device unless the customer switches it with the chip (local UI state). `fitsDevice` hides unknown and not-compatible items and says how many are hidden, with "Show them".
- Adding a rule (or changing it) sends `compat_confirmed` to everyone who asked for that product and model, once.
- Device model edits, imports, rule edits and accessory-type changes are audited.
- A customer's device list is own-records: another customer's device returns 404.

### Edge cases handled
No saved device: badges hidden and a prompt chip says "Add your phone to see what fits". Device limit reached: friendly error asking to remove one. Removing the main device promotes the oldest remaining one. A SKU rule beats a product rule. A rule deleted by Admin makes the pair unknown again. An earlier order keeps its saved result.

### Known limits
- `variant` is stored as an empty string (not NULL) so the unique key works. The API shows `null`.
- Search uses `ILIKE` plus an alias array index (no trigram index), which is enough for a few thousand models.
- Cart acknowledgements are kept in the browser and copied to the checkout session. The cart PATCH route also stores them for the server cart.
- (Fixed in the cleanup) Edits, add-to-delivery and substitutions now get the accessory fit check: `COMPAT_ACK_REQUIRED` unless the request carries `compatAck`. Previews return `compatWarnings`. The edit and add-to-delivery screens do not yet send `compatAck` (the cart-style "it's for another device" step is not on those screens).

### How to demo
1. Admin → **Device Models**: add or import models. Admin → open an accessory product → **Compatibility**: set the accessory type, then set rules (try "Mark all compatible" for a series).
2. Customer: **Account → My devices** → **Add my device** → pick "Galaxy S23" as main.
3. Electronics listing: **Showing fit for: Galaxy S23** chip, badges on accessory cards, and **Show only what fits**.
4. Product page: the **Does it fit?** card. Try "Check another model" and **Ask us to confirm**. Then set a rule in Admin and watch the notification arrive.
5. Add a "Doesn't fit" item to the cart: the amber row offers **Remove** or **It's for another device**. Checkout then allows payment.
6. Admin → **Fit: Asked For** shows the counts and a **Set rule** shortcut.

## Part W. Demo data and cleanup

`npm run backend:seed:round2-demo` (idempotent; **refuses to run on any database except `hypermart_test` and `hypermart_e2e`** unless `--allow-dev` is passed with approval). It creates:
- **Part 1:** a prepaid order inside the add window, a COD order inside its 5-minute window, and an order mid-picking with a `waiting` substitution request (up to 3 candidates). The three orders use different substitution preferences.
- **Part 2:** a second version for the fashion, beauty, electronics and packaged-food policies, a delivered fashion order for a size exchange, and a return at `qc_pending` with a pickup check, 2 photos and a mismatch flag.
- **Part 3:** 40 device models, fit rules for 15 accessory products (some SKU-level, some "not compatible"; demo accessory products are added when the catalogue has fewer than 15), 3 "asked for" requests and a customer with 2 saved devices.
- Everything belongs to the demo customer `+919876509900`. Orders use `source = 'real'` so `verify-samples` (5 sample orders, 37 checks) is untouched.

`samples_service.reset_all_activity` and `remove_sample_orders` now also clear `ops_call_tasks`, `substitution_requests`, `order_payment_adjustments`, `order_edits`, `return_pickup_checks`, `return_pickup_codes`, `compat_requests` and `customer_fit_devices` in foreign-key-safe order (the circular `order_edits` ↔ `order_payment_adjustments` link is cleared first).

### How to demo (by part)
- **Part 1:** sign in as the demo customer → **Orders** → the newest order → **Edit order** / **Add items**. Warehouse picker: short a line to create the substitution; the customer sees the three options in the app.
- **Part 2:** Admin → **Return Policies** → a policy → **New version**. Customer → delivered order → **Return or exchange**. Rider → **Return pickups** → scan the QR. Warehouse → **Returns QC**.
- **Part 3:** see the Part 3 steps above.
