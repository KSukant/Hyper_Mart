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
