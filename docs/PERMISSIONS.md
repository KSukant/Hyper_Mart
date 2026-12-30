# Roles & Permissions Matrix (HyperMart)

> **Single Source of Truth:** `backend/app/auth/permission_matrix.py` is the authoritative machine-readable definition of roles, permissions, scopes, and locked safety rules. To change a permission safely: update `permission_matrix.py`, run `npm run backend:seed` (or use `PUT /api/v1/admin/rbac/roles/{role}/grants` for non-locked changes), and verify with `npm run backend:seed:verify-permissions`.

## 1. Roles in Codebase

| Role Key | Portal | Description |
|---|---|---|
| `customer` | Storefront (`/shop`, `/checkout`, `/orders*`, `/account*`) | Guest browse; OTP-authenticated checkout, COD, own orders, returns, support cases |
| `super_admin` | Admin (`/admin/**`) | Full Admin control, staff management, operational settings, sample/reset tools, audit |
| `catalogue_manager` | Admin (`/admin/catalogue/**`, `/products/**`, `/brands/**`, `/promotions/**`, `/approvals/**`) | Products, pricing, brands, promotions, stock view |
| `support_lead` | Support (`/portal/support/**`, `/returns-refunds/**`, `/escalations/**`) | All support desks, return approvals, escalations, team reports, audit |
| `support_agent` | Support (`/portal/support/**`, `/returns-refunds/**`, `/warranty-repair/**`) | Cases, complaints, returns, warranty (no escalations or team reports) |
| `finance_manager` | Finance (`/portal/payment-ledger/**`, `/cod-settlement/**`, `/refund-processing/**`, `/reconciliation-reports/**`) | Ledger, refund approval/release, COD settlement approval, reconciliation sign-off, audit |
| `finance_executive` | Finance (`/portal/payment-ledger/**`, `/cod-settlement/**`, `/refund-processing/**`, `/payment-exceptions/**`) | Ledger, refund review/prep, COD deposit verification (no payout release or settlement sign-off) |
| `operations_manager` | Operations (`/portal`, `/portal/orders/**`, `/fulfilment/**`, `/exceptions/**`) | Order release, hold, late-stage cancel, partner assignment, failed-delivery disposition |
| `order_assistant` | Operations (`/portal/phone-orders/new`, `/portal/phone-orders`) | Takes phone orders on call (`phone_orders.create`, `phone_orders.view_own`, `customers.lookup_by_phone`, `customers.create_basic`, audited `customer.view_contact`; no refunds/admin/warehouse/finance) |
| `warehouse_manager` | Warehouse (`/warehouse/dashboard`, `/assignments`, `/exceptions`, `/dispatch`, `/adjustments`) | Team allocation, exception resolution, stock-adjustment approval, dispatch handover |
| `picker` | Warehouse (`/warehouse/worker/picker/**`) | Assigned picking tasks, barcode scan, weight recording, shortage reporting |
| `packer` | Warehouse (`/warehouse/worker/packer/**`) | Assigned packing tasks, item scan, package creation, checklists, labels, send-back |
| `quality_checker` | Warehouse (`/warehouse/worker/quality-checker/**`) | Assigned QC tasks, serial check, pass/fail/hold, reverse-return inspection |
| `inventory_officer` | Warehouse (`/warehouse/inventory/**`, `/stocktake/**`) | Goods receipt (`receive_goods`), stock-adjustment requests, cycle counts |
| `delivery_partner` | Delivery (`/delivery-partner/**`) | Assigned deliveries, 4-digit code verification, POD, COD collection/deposit, reverse pickup |

*(Note: `support_lead` and `finance_manager` can also view team performance & audit history in `/portal/team-performance` and `/portal/audit-history`.)*

---

## 2. Permission Matrix (`resource.action`)

Legend: `All` = entire platform · `WH` = own warehouse (`wh-cbe-01`) · `Own` = customer's own records · `Asgn` = assigned to actor only · `—` = denied (default deny). Audited column marks whether backend must emit an `audit_log` row.

| Permission | Cust | Super Admin | Cat Mgr | Sup Lead | Sup Agent | Fin Mgr | Fin Exec | Ops Mgr | WH Mgr | Picker | Packer | QC | Inv Off | Delivery | Audited |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `order.place` | Own | — | — | — | — | — | — | — | — | — | — | — | — | — | No |
| `order.cancel.own` | Own (pre-release) | — | — | — | — | — | — | — | — | — | — | — | — | — | No |
| `order.edit.self` | Own (5-min window; add-items 90 min prepaid / 5 min COD) | — | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `substitution.decide.self` | Own | — | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `fulfilment.substitution.offer` | — | — | — | — | — | — | — | — | WH | WH (own task) | — | — | — | — | No |
| `substitution.monitor` | — | All | — | — | — | — | — | All | — | — | — | — | — | — | **Yes** |
| `ops.calltask.manage` | — | All | — | All | — | — | — | All | — | — | — | — | — | — | No |
| `order.cancel.pre_pack` | — | — | — | All | All | — | — | All | — | — | — | — | — | — | **Yes** |
| `order.cancel.post_pack` | — | — | — | — | — | — | — | All | — | — | — | — | — | — | **Yes** |
| `order.release` | — | — | — | — | — | — | — | All | — | — | — | — | — | — | **Yes** |
| `order.hold` | — | — | — | — | — | — | — | All | — | — | — | — | — | — | **Yes** |
| `task.pick.assign` | — | — | — | — | — | — | — | — | WH | — | — | — | — | — | **Yes** |
| `task.pick.complete` | — | — | — | — | — | — | — | — | — | Asgn | — | — | — | — | **Yes** |
| `task.pack.complete` | — | — | — | — | — | — | — | — | — | — | Asgn | — | — | — | **Yes** |
| `qc.decide` | — | — | — | — | — | — | — | — | — | — | — | Asgn | — | — | **Yes** |
| `exception.resolve` | — | — | — | — | — | — | — | All | WH | — | — | — | — | — | **Yes** |
| `dispatch.handover` | — | — | — | — | — | — | — | — | WH | — | — | — | — | — | **Yes** |
| `delivery.assign` | — | — | — | — | — | — | — | All | — | — | — | — | — | — | **Yes** |
| `delivery.complete` | — | — | — | — | — | — | — | — | — | — | — | — | — | Asgn | **Yes** |
| `delivery.fail_disposition` | — | — | — | — | — | — | — | All | — | — | — | — | — | — | **Yes** |
| `cod.collect` | — | — | — | — | — | — | — | — | — | — | — | — | — | Asgn | **Yes** |
| `cod.deposit.submit` | — | — | — | — | — | — | — | — | — | — | — | — | — | Own | **Yes** |
| `cod.deposit.verify` | — | — | — | — | — | All | All | — | — | — | — | — | — | — | **Yes** |
| `cod.settlement.approve` | — | — | — | — | — | All | — | — | — | — | — | — | — | — | **Yes** |
| `refund.prepare` | — | — | — | — | — | All | All | — | — | — | — | — | — | — | **Yes** |
| `refund.approve` | — | — | — | — | — | All | — | — | — | — | — | — | — | — | **Yes** |
| `refund.release` | — | — | — | — | — | All | — | — | — | — | — | — | — | — | **Yes** |
| `return.approve` | — | — | — | All | All | — | — | — | — | — | — | — | — | — | **Yes** |
| `return.pickup` | — | — | — | — | — | — | — | — | — | — | — | — | — | Asgn | **Yes** |
| `return.inspect` | — | — | — | — | — | — | — | — | — | — | — | WH | — | — | **Yes** |
| `returns.request.self` | Own | — | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `returns.pickup.check` | — | — | — | — | — | — | — | — | — | — | — | — | — | Asgn | **Yes** |
| `returns.qc` | — | — | — | — | — | — | — | — | WH | — | — | WH | — | — | **Yes** |
| `returns.partial_refund` | — | — | — | All | — | All | — | — | — | — | — | — | — | — | **Yes** |
| `returns.policy.manage` | — | All | All | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `fitdevice.manage.self` | Own | — | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `compat.manage` | — | All | All | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `compat.requests.view` | — | All | All | All | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `case.reply` | Own | — | — | All | All | — | — | — | — | — | — | — | — | — | **Yes** (staff) |
| `case.escalate` | — | — | — | All | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `stock.receive` | — | — | — | — | — | — | — | — | — | — | — | — | WH | — | **Yes** |
| `stock.adjust.request` | — | — | — | — | — | — | — | — | — | — | — | — | WH | — | **Yes** |
| `stock.adjust.approve` | — | — | — | — | — | — | — | — | WH | — | — | — | — | — | **Yes** |
| `catalogue.edit` | — | All | All | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `price.edit` | — | All | All | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `price.approve` | — | All | All | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `settings.manage` | — | All | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `staff.manage` | — | All *(Locked)* | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `staff.sessions.manage` | — | All *(Locked)* | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `staff.secret.reset` | — | All *(Locked)* | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `staff.unlock` | — | All *(Locked)* | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `rbac.manage` | — | All *(Locked)* | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `audit.view` | — | All | — | All | — | All | — | All | — | — | — | — | — | — | No |
| `subscriptions.view` | Own *(fixed)* | All | — | — | — | — | — | All | — | — | — | — | — | — | No |
| `cod.protection.manage` | — | All | — | — | — | — | — | All | — | — | — | — | — | — | No |
| `damage.decide` | — | All | — | All | — | — | — | All | — | — | — | — | — | — | No |
| `warranty.manage` | Own *(fixed)* | All | — | All | All | — | — | — | — | — | — | — | — | — | No |
| `customer.view_contact` | Own *(fixed)* | — | — | All (unmasked) | All (unmasked) | — | — | — *(masked default)* | — *(masked default)* | — | — | — | — | Asgn (active order) | **Yes** (unmasked) |
| `samples.manage` | — | All (non-prod only) | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |
| `activity.reset` | — | All (non-prod only) | — | — | — | — | — | — | — | — | — | — | — | — | **Yes** |

---

*(15th role `order_assistant` added in migration `0042_phone_orders` with `phone_orders.create`, `phone_orders.view_own`, `customers.lookup_by_phone`, `customers.create_basic`, and audited `customer.view_contact`; `operations_manager` and `super_admin` also hold `phone_orders.view_all` and `phone_orders.reports`, while `support_agent` holds `customers.lookup_by_phone`. See `backend/app/auth/permission_matrix.py` for the authoritative matrix.)*

*(Round 3A permissions added in migrations `0043`–`0045`: `bank.import`, `bank.match`, `bank.view` for Finance Executive/Manager and Admin read-only; `bank.match.approve` locked to `finance_manager` only; `reorder.manage` for Inventory Officer, Operations Manager, Warehouse Manager, Super Admin; `b2b.view` for Finance/Operations/Support Lead/Super Admin; `b2b.approve` for Finance Manager & Super Admin; `b2b.quote.price` for Operations Manager & Super Admin.)*

*(Beauty Upgrades permissions added in migrations `0054`–`0055`: `seal.print`, `seal.apply` for Packer, Warehouse Manager, Super Admin; `auth_claim.manage` for Support Agent, Support Lead, Super Admin; `auth_claim.decide` for Support Lead, Super Admin; `batch.hold.manage` for Warehouse Manager, Super Admin; `heat.manage` for Admin, Operations Manager, Super Admin; `consent.texts.manage` for Admin, Super Admin; `heat.board.view` for Admin, Operations Manager, Warehouse Manager, Super Admin.)*

*(Food Real Part 2 permissions added in `0058_food_real_expiry`: `inventory.expiry.view` for Inventory Officer, Quality Checker, Warehouse Manager, Operations Manager, Admin, Super Admin; `inventory.disposal.manage` for Inventory Officer, Warehouse Manager, Super Admin; `fulfilment.batch.override` for Warehouse Manager, Picker, Super Admin. Part 5 permissions added in `0060_food_real_delivery_fee`: `delivery.fee.manage` and `addresses.distance.recompute` for Super Admin. Part 7: `food.content.edit` for Super Admin and Catalogue Manager.)*

## 3. Frontend Enforcement vs Backend Requirements (Gaps)

1. **Client-Side Checks Today:** `src/lib/staff.ts` (`canOpen`) guards routes in React Router and `src/lib/orderFlow.ts` checks `actor.role` inside `performAction()`. However, browser state/cookies are user-controllable, so the FastAPI backend MUST enforce every permission and ownership check server-side via FastAPI dependencies (`require_permission(...)` + row-level ownership/warehouse filtering).
2. **Customer Contact Masking:** Today `HmOrder` carries plaintext `customerName` and `customerPhone` to all staff views. Backend DTOs must mask phone numbers (e.g. `******0001`) for warehouse/finance views and log an audit event when Support/Delivery reveals unmasked contact details.
3. **Production Sample/Reset Lockout:** Today `/admin/settings` exposes `Load sample orders` / `Remove sample orders` / `Reset all activity data` to `super_admin` in all builds. Backend must disable all sample/reset endpoints when `ENVIRONMENT=production` (or `ENABLE_SAMPLE_ENDPOINTS=false`).
4. **Refund Approve vs Release:** `src/lib/orderFlow.ts` restricts `refund.approve` and `refund.release` to `finance_manager`, and `refund.review` to `finance_executive` / `finance_manager` — matching fixed rules cleanly. Ensure FastAPI preserves strict separation (`finance_executive` cannot call `approve` or `release`).
