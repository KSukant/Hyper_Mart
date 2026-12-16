# State Machines & Lifecycle Transitions (HyperMart)

Derived from `src/lib/orderFlow.ts` and `src/store/hmTypes.ts`. Every transition executes inside a single database transaction, verifies actor permission and current state, records history + audit + notifications, and updates dependent stock/ledger rows atomically.

## 1. Order Status (`HmOrderStatus`)

```mermaid
stateDiagram-v2
    [*] --> placed
    placed --> confirmed: Payment success / COD eligible
    placed --> cancelled: Customer / Support / Ops

    confirmed --> released: Ops Manager (checklist passed)
    confirmed --> on_hold: Ops Manager
    confirmed --> cancelled: Customer / Support / Ops
    on_hold --> released: Ops Manager
    on_hold --> cancelled: Customer / Support / Ops

    released --> picking: Assigned Picker starts
    picking --> picked: Picker completes (no unresolved shortage)
    picking --> exception: Picker reports shortage / damage
    exception --> picking: WH Manager resolves (replace / partial_cancel)

    picked --> packing: Assigned Packer starts
    packing --> qc_pending: Packer completes (packages, checklists, labels)
    packing --> sent_back: Packer sends back to picking
    sent_back --> picking: WH Manager re-queues

    qc_pending --> ready_for_dispatch: QC passes (serials verified)
    qc_pending --> qc_failed: QC fails
    qc_pending --> qc_hold: QC holds
    qc_failed --> qc_pending: WH Manager resolves -> new QC task
    qc_hold --> qc_pending: WH Manager resolves -> new QC task

    ready_for_dispatch --> assigned_to_partner: Ops assigns Delivery Partner
    assigned_to_partner --> handed_over: WH Manager scans & confirms handover
    handed_over --> out_for_delivery: Delivery Partner starts delivery
    out_for_delivery --> delivered: 4-digit code verified + POD
    out_for_delivery --> delivery_failed: Delivery Partner records failure reason
    delivery_failed --> reattempt_scheduled: Ops schedules reattempt
    delivery_failed --> returned_to_warehouse: Ops marks RTO (stock restored)
    reattempt_scheduled --> out_for_delivery: Delivery Partner retries
    reattempt_scheduled --> returned_to_warehouse: Ops marks RTO
```

### Cancellation & Side Effects
- **Pre-release (`placed`, `confirmed`, `on_hold`):** Customer (own order), Support, or Operations. Releases `reserved -> available`.
- **Pre-pack (`released`, `picking`, `exception`, `picked`, `packing`, `sent_back`):** Support or Operations with reason. Releases `reserved`/`picked -> available`.
- **Post-pack (`packed` through `reattempt_scheduled`):** Operations only with reason. Releases `packed -> available` (post-handover returns routed via warehouse inspection).
- **Prepaid cancellation:** Auto-creates a `refund` record (`requested`) for Finance processing.

## 2. Sub-Entity Status Machines

### Order Item (`HmItemStatus`)
`normal` → `weight_adjusted` (loose produce weighed within ±10% at pick; lowers `finalPayable` & creates `weight_adjustment` refund if lower) | `short_picked` | `damaged` | `substituted` | `cancelled` (via partial cancel or order cancel).

### Payment (`HmPaymentStatus`) & Webhook
```mermaid
stateDiagram-v2
    [*] --> initiated
    initiated --> pending: UPI collect / COD due
    initiated --> successful: Prepaid gateway verified
    pending --> successful: Gateway webhook / COD delivered
    initiated --> failed: Gateway decline / 15m expiry
    pending --> failed: Gateway decline
    successful --> partially_refunded: Partial weight/shortage refund released
    successful --> refunded: Full refund released
```

### Picking, Packing, QC & Package
- **Picking task (`HmPickingTask`):** `unassigned` → `assigned` (WH Mgr assigns) → `in_progress` (Picker starts) → `completed` | `blocked` (shortage reported).
- **Packing task (`HmPackingTask`):** `pending` → `assigned` → `in_progress` (Packer starts) → `completed` | `sent_back`.
- **Package (`HmPackage`):** Created during `packing` (`<orderId>-P1`, `-P2`…); requires items assigned, domain checklist complete, `labelPrinted = true`, `sealed = true` at completion.
- **QC task (`HmQcTask`):** `pending` → `assigned` → `passed` | `failed` | `hold` (failing/holding creates a `HmException` for WH Manager; resolution spawns a linked new `HmQcTask`).

### Delivery Assignment (`HmDeliveryAssignment`) & 4-Digit Code
```mermaid
stateDiagram-v2
    [*] --> assigned
    assigned --> accepted: Partner accepts
    assigned --> rejected: Partner rejects (returns order to ready_for_dispatch)
    accepted --> out_for_delivery: Partner starts (after WH handover)
    out_for_delivery --> delivered: Correct 4-digit code (attempts <= 5) + POD
    out_for_delivery --> failed: Attempt logged with reason
    failed --> reattempt_scheduled: Ops disposition = reattempt
    failed --> returned_to_warehouse: Ops disposition = rto
```
- **Delivery code lock:** `deliveryCodeAttempts` increments on wrong code; at `5` failed attempts, `deliveryCodeLocked = true` and requires Operations intervention.

### COD Collection & Deposit
```mermaid
stateDiagram-v2
    [*] --> recorded: Partner delivers COD order
    recorded --> deposit_submitted: Partner submits deposit batch
    deposit_submitted --> verified: Fin Exec / Mgr verifies (dep.amount == expectedTotal)
    deposit_submitted --> mismatch: Fin Exec / Mgr flags variance
    verified --> settled: Fin Mgr approves settlement
    mismatch --> settled: Fin Mgr resolves & settles
```

### Returns (`HmReturnStatus`) & Refunds (`HmRefundStatus`)
```mermaid
stateDiagram-v2
    [*] --> requested: Customer within category window
    requested --> approved: Support Lead / Agent
    requested --> rejected: Support Lead / Agent
    approved --> pickup_assigned: Support assigns partner
    pickup_assigned --> collected: Delivery Partner collects
    collected --> handed_to_warehouse: Partner hands to WH
    handed_to_warehouse --> inspected_accepted: QC restocks good item -> creates refund
    handed_to_warehouse --> inspected_damaged: QC quarantines damaged item
```
- **Refund (`HmRefundStatus`):** `requested` → `under_review` (`finance_executive` / `finance_manager`) → `approved` (`finance_manager`) | `rejected` (`finance_manager`) → `processing` → `successful` (or `failed`) via `releaseRefund` (`finance_manager` only).

### Support Cases, Exceptions & Stock Adjustments
- **Support Case (`HmSupportStatus`):** `open` → `in_progress` (customer/staff reply) → `routed` (to team/role) → `resolved` → `closed`.
- **Exception (`HmException`):** `open` → `resolved` (WH Manager `re_pick` / `partial_cancel` / `qc_requeue` or Operations).
- **Stock Adjustment (`HmStockAdjustment`):** `pending` (Inventory Officer submits delta + reason) → `approved` (WH Manager updates `onHand` + appends `stockMovement`) | `rejected`.

## 3. Code Gaps & Recommended Backend Fixes

1. **`packing -> qc_pending` (Resolved in Phase 0 Section I):** Backend orders transition `packing -> qc_pending` directly when packing completes (with `packages[].sealed = true`), removing the separate `"packed"` order status.
2. **Delivery Partner `acceptDeliveryAssignment` Skip:** Currently `startDelivery` allows `accepted` or `assigned` directly without forcing `accept`. Recommend keeping `accept` optional or explicit in FastAPI so partner UX does not break.
3. **15-Minute Unpaid Order Expiry:** `orderFlow.ts` lacks a timer for `placed` unpaid orders; Phase 7 ARQ worker must transition stale `placed` orders (>15 min) to `cancelled` (`system` actor) and release `reserved -> available`.
4. **Post-Pack Customer Order Edits:** Backend should reject any address/slot/item modification once status reaches `released` (currently only checkout prevents modification).


### Phase 5D Delivery & COD Transitions

- **Dispatch & Delivery:** `ready_for_dispatch` -> `assigned_to_partner` -> `handed_over` -> `out_for_delivery` -> `delivered` (idempotent on double-complete).
- **Failed Delivery & RTO:** `out_for_delivery` -> `delivery_failed` -> (`reattempt_scheduled` -> `out_for_delivery` | `returned_to_warehouse` -> `cancelled` on warehouse RTO receive).
- **COD Collection & Deposit:** `CodCollection` (`recorded` -> `deposit_submitted` -> `verified` | `mismatch` -> `settled`); `CodDeposit` (`submitted` -> `verified` | `mismatch` -> `settled`).


### Phase 5E Returns, Refunds & Support Transitions

- **Return:** `requested` -> `approved` -> `pickup_assigned` -> `collected` -> `handed_to_warehouse` -> (`inspected_accepted` | `inspected_damaged` | `rejected`). Customer cancel before pickup maps to `rejected`.
- **Refund:** `requested` -> `under_review` -> (`approved` | `rejected`) -> (`processing` | `successful` | `failed`).
- **Support Case:** `open` -> (`in_progress` | `routed`) -> `resolved` -> `closed` (reopening `closed -> open` requires `case.escalate`).
