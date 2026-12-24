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
- Stock for weighted lines is not re-reserved on a weight edit.
- The `shipment_id` column exists, but edits are not split per shipment.
- The sheet, add-to-delivery button and swap cards use the existing design tokens but have not been checked visually, per the no-screenshots rule.

### How to demo
1. Customer: place a prepaid order, open **Orders → the order → Edit order** (a countdown chip shows), raise a quantity and tap **Save & pay**. The order and **Changes to your order** update.
2. Customer: open a product page or card while an order is in its add window and tap **Add to … delivery**.
3. Checkout: **If something is out of stock** has the three choices plus **Set per item**.
4. Picker (WH-411): in **Picking now**, tap **Short · offer a swap**, choose the missing quantity, remove any unsuitable candidates and tap **Ask customer**.
5. Customer: a banner appears on any page and a card on the order page. Pick a swap or **Skip & refund**.
6. Operations Manager: **Portal → Substitutions** (Waiting / Auto-applied / Call tasks).
7. Admin → Settings → **Order edits** and **Substitutions**.
