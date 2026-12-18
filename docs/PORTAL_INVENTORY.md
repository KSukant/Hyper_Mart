# HyperMart Portal & Data Inventory

## Current Staff Portal Sidebar & Role Landing Inventory (`portal-layout-complete`)

### Role Home Landings (`src/lib/staff.ts`)
| Role | Landing URL |
|---|---|
| Super Admin (`ADM-001`), Catalogue Manager (`ADM-002`) | `/admin` |
| Operations Manager (`OPS-301`) | `/portal` |
| Finance Manager (`FIN-201`), Finance Executive (`FIN-202`) | `/portal/payment-ledger` |
| Support Lead (`SUP-101`), Support Agent (`SUP-102`) | `/portal/support` |
| Warehouse Manager (`WH-401`) | `/warehouse/dashboard` |
| Picker (`WH-411`, `WH-412`) | `/warehouse/worker/picker/tasks` |
| Packer (`WH-421`) | `/warehouse/worker/packer/tasks` |
| Quality Checker (`WH-431`) | `/warehouse/worker/quality-checker/tasks` |
| Inventory Officer (`WH-441`) | `/warehouse/worker/inventory-officer/tasks` |
| Delivery Partner (`DL-501`) | `/delivery-partner/tasks` |

### Final Sidebar Pages per Portal (One Feature per Sidebar Page)
- **Admin (`/admin/*`):** `/admin` (Dashboard KPIs), `/admin/catalogue`, `/admin/products`, `/admin/approvals`, `/admin/brands`, `/admin/promotions`, `/admin/locations` (API mode), `/admin/users` (Super Admin only), `/admin/customers` (API mode), `/admin/outbox` (API mode), `/admin/audit`, `/admin/settings` (System Settings, no duplicate Return & Delivery Rules), `/admin/reports`.
- **Operations (`/portal/*`):** `/portal` (KPIs & summary links), `/portal/orders` (Live `OpsReleasePanel`: release, hold/unhold, RTO/reattempt, unlock delivery, shortage decision), `/portal/fulfilment`, `/portal/warehouse-readiness`, `/portal/inventory`, `/portal/inventory/alerts`, `/portal/exceptions`, `/portal/returns`, `/portal/team-performance`, `/portal/audit-history`.
- **Finance (`/portal/*`):** `/portal/payment-ledger`, `/portal/payment-exceptions`, `/portal/refund-processing`, `/portal/cod-settlement`, `/portal/reconciliation-reports`, `/portal/team-performance`, `/portal/audit-history`.
- **Support (`/portal/*`):** `/portal/support` (Case & Complaint Desk with link to Returns & Refunds), `/portal/complaints`, `/portal/returns-refunds` (Live `LiveReturnsDeskView`), `/portal/warranty-repair`, `/portal/customer-care`, `/portal/escalations` (Lead only), `/portal/team-performance`, `/portal/audit-history`.
- **Delivery Partner (`/delivery-partner/*`):** `/delivery-partner/tasks` (Today's deliveries / `DeliveryHubPanel`), `/delivery-partner/dashboard` (Summary & links), `/delivery-partner/route-planning`, `/delivery-partner/proof-of-delivery`, `/delivery-partner/cod-collection`, `/delivery-partner/returns`, `/delivery-partner/exceptions`, `/delivery-partner/profile`.
- **Warehouse Manager (`/warehouse/*`):** `/warehouse/dashboard` (KPIs + summary links), `/warehouse/assignments` (`ManagerPipelinePanel`: picker/packer/QC/dispatch/handover + RTO receive), `/warehouse/picking/queue`, `/warehouse/picking/lists`, `/warehouse/packing/queue`, `/warehouse/packing/lists`, `/warehouse/picking-packing`, `/warehouse/quality`, `/warehouse/quality/rejected`, `/warehouse/quality/reports`, `/warehouse/inventory`, `/warehouse/inventory/adjustments` (`AdjustmentApprovalsPanel`), `/warehouse/inventory/movements`, `/warehouse/inventory/stock-take`, `/warehouse/courier`, `/warehouse/courier/queue`, `/warehouse/courier/dispatched`, `/warehouse/courier/partners`, `/warehouse/courier/performance`, `/warehouse/exceptions`, `/warehouse/exceptions/open`, `/warehouse/exceptions/reports`, `/warehouse/capacity`, `/warehouse/capacity/workload-forecast`, `/warehouse/capacity/resource-planning`, `/warehouse/capacity/deadline-alerts`, `/warehouse/directory`, `/warehouse/reports`, `/warehouse/reports/operational`, `/warehouse/reports/performance`, `/warehouse/reports/audit-logs`.
- **Warehouse Floor Workers (`/warehouse/worker/*`):**
  - Picker: `/warehouse/worker/picker/tasks` (`PickerDesk`)
  - Packer: `/warehouse/worker/packer/tasks` (`PackerDesk`)
  - Quality Checker: `/warehouse/worker/quality-checker/tasks` (`QcDesk`), `/warehouse/quality`, `/warehouse/quality/rejected`, `/warehouse/quality/reports`
  - Inventory Officer: `/warehouse/worker/inventory-officer/tasks` (`InventoryReceivingAndAdjustmentsPanel`), `/warehouse/inventory`, `/warehouse/inventory/adjustments`, `/warehouse/inventory/stock-take`

---

## Historical Baseline (Part C Snapshot)

> Baseline snapshot generated before wiring unified real business data and removing fake datasets (`tag: before-portal-wiring`).

## C1. Route Inventory (`src/router.tsx`)

### Customer & Public Storefront Routes (23 + catch-all)
| Route | Component / Target | Allowed Role(s) |
|---|---|---|
| `/` | `src/pages/page.tsx` | Customer / Public (Unified Portal Hub) |
| `/shop` | `src/pages/shop/page.tsx` | Customer / Public |
| `/category` | `Navigate -> /category/food` | Customer / Public |
| `/category/:department` | `src/pages/category/[department]/page.tsx` | Customer / Public |
| `/category/fashion/clearance` | `src/pages/fashion/clearance/page.tsx` | Customer / Public |
| `/fashion/clearance` | `src/pages/fashion/clearance/page.tsx` | Customer / Public |
| `/deals` | `src/pages/deals/page.tsx` | Customer / Public |
| `/new-arrivals` | `src/pages/new-arrivals/page.tsx` | Customer / Public |
| `/offers` | `src/pages/offers/page.tsx` | Customer / Public |
| `/search` | `src/pages/search/page.tsx` | Customer / Public |
| `/product/:slug` | `src/pages/product/[slug]/page.tsx` | Customer / Public |
| `/cart` | `src/pages/cart/page.tsx` | Customer / Public |
| `/checkout` | `src/pages/checkout/page.tsx` | Customer / Public |
| `/orders` | `src/pages/orders/page.tsx` | Customer / Public |
| `/orders/:id` | `src/pages/orders/[id]/page.tsx` | Customer / Public |
| `/account` | `src/pages/account/page.tsx` | Customer / Public |
| `/account/wishlist` | `src/pages/account/wishlist/page.tsx` | Customer / Public |
| `/account/:slug` | `src/pages/account/[slug]/page.tsx` | Customer / Public |
| `/bulk` | `src/pages/bulk/page.tsx` | Customer / Public |
| `/help & /help/*` | `src/pages/help/page.tsx, src/pages/help/[...slug]/page.tsx` | Customer / Public |
| `/legal/*` | `src/pages/legal/[...slug]/page.tsx` | Customer / Public |
| `/services/*` | `src/pages/services/[...slug]/page.tsx` | Customer / Public |
| `* (404)` | `src/pages/not-found.tsx` | Public Fallback |

### Staff Portal Routes (112 pages + 25 legacy redirects)
| Route | Page File | Role(s) | Data Source | Button Behaviour |
|---|---|---|---|---|
| `/admin/access-denied` | `src/pages/admin/access-denied/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/admin/approvals` | `src/pages/admin/approvals/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/admin/audit` | `src/pages/admin/audit/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | MIXED | UPDATES SHARED DATA / NAVIGATES |
| `/admin/brands` | `src/pages/admin/brands/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/admin/catalogue` | `src/pages/admin/catalogue/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | NAVIGATES |
| `/admin` | `src/pages/admin/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | NAVIGATES |
| `/admin/products/:id` | `src/pages/admin/products/[id]/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/admin/products/new` | `src/pages/admin/products/new/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | DOES NOTHING |
| `/admin/products` | `src/pages/admin/products/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/admin/promotions` | `src/pages/admin/promotions/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | HARD-CODED | TOAST / NAVIGATES |
| `/admin/reports` | `src/pages/admin/reports/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/admin/settings` | `src/pages/admin/settings/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/admin/users` | `src/pages/admin/users/page.tsx` | Super Admin (`ADM-001`), Catalogue Manager (`ADM-002` subset) | MIXED | UPDATES SHARED DATA / OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/delivery-partner/cod-collection` | `src/pages/delivery-partner/cod-collection/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/delivery-partner/dashboard` | `src/pages/delivery-partner/dashboard/page.tsx` | Delivery Partner (`DL-501`) | MIXED | UPDATES SHARED DATA / OWN STORE MUTATION / NAVIGATES |
| `/delivery-partner/exceptions` | `src/pages/delivery-partner/exceptions/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/delivery-partner/profile` | `src/pages/delivery-partner/profile/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / NAVIGATES |
| `/delivery-partner/proof-of-delivery/:id` | `src/pages/delivery-partner/proof-of-delivery/[id]/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/delivery-partner/proof-of-delivery` | `src/pages/delivery-partner/proof-of-delivery/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / NAVIGATES |
| `/delivery-partner/returns` | `src/pages/delivery-partner/returns/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/delivery-partner/route-planning` | `src/pages/delivery-partner/route-planning/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/delivery-partner/tasks/:id` | `src/pages/delivery-partner/tasks/[id]/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/delivery-partner/tasks` | `src/pages/delivery-partner/tasks/page.tsx` | Delivery Partner (`DL-501`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/login/:portal` | `src/pages/login/[portal]/page.tsx` | Public (Staff Sign-in) | SHARED | DOES NOTHING |
| `/login` | `src/pages/login/page.tsx` | Public (Staff Sign-in) | SHARED | DOES NOTHING |
| `/portal/audit-history` | `src/pages/portal/audit-history/page.tsx` | Support Lead / Finance Manager / Operations Manager | MIXED | UPDATES SHARED DATA / OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/cod-settlement` | `src/pages/portal/cod-settlement/page.tsx` | Finance Manager / Executive (`FIN-201`, `FIN-202`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/complaints` | `src/pages/portal/complaints/page.tsx` | Support Lead / Agent (`SUP-101`, `SUP-102`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/customer-care` | `src/pages/portal/customer-care/page.tsx` | Support Lead / Agent (`SUP-101`, `SUP-102`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/customers/:id` | `src/pages/portal/customers/[id]/page.tsx` | Support Lead / Agent (`SUP-101`, `SUP-102`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/escalations` | `src/pages/portal/escalations/page.tsx` | Support Lead (`SUP-101`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/exceptions` | `src/pages/portal/exceptions/page.tsx` | Operations Manager (`OPS-301`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/portal/fulfilment` | `src/pages/portal/fulfilment/page.tsx` | Operations Manager (`OPS-301`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/inventory/alerts` | `src/pages/portal/inventory/alerts/page.tsx` | Operations Manager (`OPS-301`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/portal/inventory/ledger` | `src/pages/portal/inventory/ledger/page.tsx` | Operations Manager (`OPS-301`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/portal/inventory` | `src/pages/portal/inventory/page.tsx` | Operations Manager (`OPS-301`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/orders/:id` | `src/pages/portal/orders/[id]/page.tsx` | Operations Manager (`OPS-301`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/orders` | `src/pages/portal/orders/page.tsx` | Operations Manager (`OPS-301`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal` | `src/pages/portal/page.tsx` | Operations Manager (`OPS-301`) | MIXED | UPDATES SHARED DATA / OWN STORE MUTATION / NAVIGATES |
| `/portal/payment-exceptions` | `src/pages/portal/payment-exceptions/page.tsx` | Finance Manager / Executive (`FIN-201`, `FIN-202`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/payment-ledger` | `src/pages/portal/payment-ledger/page.tsx` | Finance Manager / Executive (`FIN-201`, `FIN-202`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/purchase-orders` | `src/pages/portal/purchase-orders/page.tsx` | Operations Manager (`OPS-301`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/portal/reconciliation-reports` | `src/pages/portal/reconciliation-reports/page.tsx` | Finance Manager (`FIN-201`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/refund-processing` | `src/pages/portal/refund-processing/page.tsx` | Finance Manager / Executive (`FIN-201`, `FIN-202`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/returns-refunds` | `src/pages/portal/returns-refunds/page.tsx` | Support Lead / Agent (`SUP-101`, `SUP-102`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/returns` | `src/pages/portal/returns/page.tsx` | Operations Manager (`OPS-301`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/support` | `src/pages/portal/support/page.tsx` | Support Lead / Agent (`SUP-101`, `SUP-102`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/team-performance` | `src/pages/portal/team-performance/page.tsx` | Support Lead / Finance Manager / Operations Manager | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/portal/warehouse-readiness` | `src/pages/portal/warehouse-readiness/page.tsx` | Operations Manager (`OPS-301`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |
| `/portal/warranty-repair` | `src/pages/portal/warranty-repair/page.tsx` | Support Lead / Agent (`SUP-101`, `SUP-102`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST |
| `/warehouse/assignments` | `src/pages/warehouse/assignments/page.tsx` | Warehouse Manager (`WH-401`) | MIXED | UPDATES SHARED DATA / OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/capacity/deadline-alerts` | `src/pages/warehouse/capacity/deadline-alerts/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/capacity` | `src/pages/warehouse/capacity/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/capacity/resource-planning` | `src/pages/warehouse/capacity/resource-planning/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/capacity/workload-forecast` | `src/pages/warehouse/capacity/workload-forecast/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/courier/dispatched` | `src/pages/warehouse/courier/dispatched/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/courier` | `src/pages/warehouse/courier/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/courier/partners` | `src/pages/warehouse/courier/partners/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/courier/performance` | `src/pages/warehouse/courier/performance/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/courier/queue` | `src/pages/warehouse/courier/queue/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/courier/reports` | `src/pages/warehouse/courier/reports/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/dashboard` | `src/pages/warehouse/dashboard/page.tsx` | Warehouse Manager (`WH-401`) | MIXED | UPDATES SHARED DATA / OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/directory` | `src/pages/warehouse/directory/page.tsx` | Warehouse Manager (`WH-401`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/exceptions/open` | `src/pages/warehouse/exceptions/open/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/exceptions` | `src/pages/warehouse/exceptions/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/exceptions/reports` | `src/pages/warehouse/exceptions/reports/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/inventory/adjustments` | `src/pages/warehouse/inventory/adjustments/page.tsx` | Warehouse Manager, Inventory Officer | SHARED | UPDATES SHARED DATA / LOCAL STATE / NAVIGATES |
| `/warehouse/inventory/movements` | `src/pages/warehouse/inventory/movements/page.tsx` | Warehouse Manager, Inventory Officer | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/inventory` | `src/pages/warehouse/inventory/page.tsx` | Warehouse Manager, Inventory Officer | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/inventory/stock-take` | `src/pages/warehouse/inventory/stock-take/page.tsx` | Warehouse Manager, Inventory Officer | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/orders/:id` | `src/pages/warehouse/orders/[id]/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/packing/lists` | `src/pages/warehouse/packing/lists/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/packing/queue` | `src/pages/warehouse/packing/queue/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/picking-packing/detail` | `src/pages/warehouse/picking-packing/detail/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/picking-packing` | `src/pages/warehouse/picking-packing/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/picking/lists` | `src/pages/warehouse/picking/lists/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/picking/queue` | `src/pages/warehouse/picking/queue/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/quality` | `src/pages/warehouse/quality/page.tsx` | Warehouse Manager, Quality Checker | HARD-CODED | NAVIGATES |
| `/warehouse/quality/rejected` | `src/pages/warehouse/quality/rejected/page.tsx` | Warehouse Manager, Quality Checker | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/quality/reports` | `src/pages/warehouse/quality/reports/page.tsx` | Warehouse Manager, Quality Checker | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/reports/audit-logs` | `src/pages/warehouse/reports/audit-logs/page.tsx` | Warehouse Manager (`WH-401`) | MIXED | UPDATES SHARED DATA / LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/reports/operational` | `src/pages/warehouse/reports/operational/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / TOAST |
| `/warehouse/reports` | `src/pages/warehouse/reports/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/reports/performance` | `src/pages/warehouse/reports/performance/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / TOAST |
| `/warehouse/returns/inspect-approve` | `src/pages/warehouse/returns/inspect-approve/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/returns/refund-replacement` | `src/pages/warehouse/returns/refund-replacement/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/returns/reports` | `src/pages/warehouse/returns/reports/page.tsx` | Warehouse Manager (`WH-401`) | HARD-CODED | NAVIGATES |
| `/warehouse/worker/inventory-officer/current` | `src/pages/warehouse/worker/inventory-officer/current/page.tsx` | Warehouse Manager, Inventory Officer (`WH-441`) | HARD-CODED | NAVIGATES |
| `/warehouse/worker/inventory-officer/issue-report-final` | `src/pages/warehouse/worker/inventory-officer/issue-report-final/page.tsx` | Warehouse Manager, Inventory Officer (`WH-441`) | HARD-CODED | DOES NOTHING |
| `/warehouse/worker/inventory-officer/issue-report` | `src/pages/warehouse/worker/inventory-officer/issue-report/page.tsx` | Warehouse Manager, Inventory Officer (`WH-441`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/worker/inventory-officer` | `src/pages/warehouse/worker/inventory-officer/page.tsx` | Warehouse Manager, Inventory Officer (`WH-441`) | HARD-CODED | NAVIGATES |
| `/warehouse/worker/inventory-officer/scan-result` | `src/pages/warehouse/worker/inventory-officer/scan-result/page.tsx` | Warehouse Manager, Inventory Officer (`WH-441`) | HARD-CODED | NAVIGATES |
| `/warehouse/worker/inventory-officer/tasks` | `src/pages/warehouse/worker/inventory-officer/tasks/page.tsx` | Warehouse Manager, Inventory Officer (`WH-441`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/worker/packer/current` | `src/pages/warehouse/worker/packer/current/page.tsx` | Warehouse Manager, Packer (`WH-421`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/packer/handoff` | `src/pages/warehouse/worker/packer/handoff/page.tsx` | Warehouse Manager, Packer (`WH-421`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/packer/issue-report` | `src/pages/warehouse/worker/packer/issue-report/page.tsx` | Warehouse Manager, Packer (`WH-421`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/packer` | `src/pages/warehouse/worker/packer/page.tsx` | Warehouse Manager, Packer (`WH-421`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/packer/scan-result` | `src/pages/warehouse/worker/packer/scan-result/page.tsx` | Warehouse Manager, Packer (`WH-421`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/packer/tasks` | `src/pages/warehouse/worker/packer/tasks/page.tsx` | Warehouse Manager, Packer (`WH-421`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/worker` | `src/pages/warehouse/worker/page.tsx` | Picker, Packer, QC, Inventory Officer (Manager view link) | SHARED | UPDATES SHARED DATA |
| `/warehouse/worker/picker/current` | `src/pages/warehouse/worker/picker/current/page.tsx` | Warehouse Manager, Picker (`WH-411`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/picker/handoff` | `src/pages/warehouse/worker/picker/handoff/page.tsx` | Warehouse Manager, Picker (`WH-411`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/picker/issue-report` | `src/pages/warehouse/worker/picker/issue-report/page.tsx` | Warehouse Manager, Picker (`WH-411`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/picker` | `src/pages/warehouse/worker/picker/page.tsx` | Warehouse Manager, Picker (`WH-411`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/picker/scan-result` | `src/pages/warehouse/worker/picker/scan-result/page.tsx` | Warehouse Manager, Picker (`WH-411`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/picker/tasks` | `src/pages/warehouse/worker/picker/tasks/page.tsx` | Warehouse Manager, Picker (`WH-411`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / NAVIGATES |
| `/warehouse/worker/quality-checker/current` | `src/pages/warehouse/worker/quality-checker/current/page.tsx` | Warehouse Manager, QC (`WH-431`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/quality-checker/handoff` | `src/pages/warehouse/worker/quality-checker/handoff/page.tsx` | Warehouse Manager, QC (`WH-431`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/worker/quality-checker/issue-report` | `src/pages/warehouse/worker/quality-checker/issue-report/page.tsx` | Warehouse Manager, QC (`WH-431`) | HARD-CODED | LOCAL STATE / NAVIGATES |
| `/warehouse/worker/quality-checker` | `src/pages/warehouse/worker/quality-checker/page.tsx` | Warehouse Manager, QC (`WH-431`) | HARD-CODED | LOCAL STATE / TOAST / NAVIGATES |
| `/warehouse/worker/quality-checker/scan-result` | `src/pages/warehouse/worker/quality-checker/scan-result/page.tsx` | Warehouse Manager, QC (`WH-431`) | HARD-CODED | TOAST / NAVIGATES |
| `/warehouse/worker/quality-checker/tasks` | `src/pages/warehouse/worker/quality-checker/tasks/page.tsx` | Warehouse Manager, QC (`WH-431`) | OWN STORE | OWN STORE MUTATION / LOCAL STATE / TOAST / NAVIGATES |

## C2. Staff Page Breakdown Summary
- **SHARED:** 4 routes (`/login`, `/login/:portal`, `/warehouse/worker`, `/warehouse/reports/audit-logs`)
- **MIXED:** 8 routes (`/admin/audit`, `/admin/users`, `/delivery-partner/dashboard`, `/portal`, `/portal/audit-history`, `/warehouse/dashboard`, `/warehouse/assignments`, `/warehouse/inventory/adjustments`)
- **OWN STORE:** 37 routes reading `useAdminStore`, `usePortalStore`, `useWarehouseStore`, or `useDeliveryStore` seeded with static mock data
- **HARD-CODED:** 63 routes rendering local JSX constants or static arrays (notably 26 role-home/workflow screens under `/warehouse/worker/{picker,packer,quality-checker,inventory-officer}/*` and Admin/Warehouse sub-views)

## C3. Zustand Stores
| Store Hook | File | Holds | `localStorage` Key | Version | Consumers |
|---|---|---|---|---|---|
| `useLocation`, `useMember`, `useCart`, `useOrders`, `useAuth`, `useWish` | `src/store/index.ts` | Storefront location, membership, cart, placed orders (`hm-orders`), customer auth, wishlist | `hm-location`, `hm-member`, `hm-cart`, `hm-orders`, `hm-auth`, `hm-wish` | unversioned | Customer storefront, `Orders`, `Checkout`, `HubPanels` (`useOrders`) |
| `useHub` | `src/store/hub.ts` | Shared `HubOrder[]`, `StockItem[]`, `StockAdjustment[]`, `StockTake[]`, `ReturnInspection[]`, `AuditEntry[]` | `hm-hub` | `1` | `HubPanels`, `WorkerDesk`, `Checkout` (`ingestShopOrder`), `audit` |
| `useStaffSession` | `src/store/staffSession.ts` | Per-portal staff sessions & admin role/active overrides | `hm-staff` | `1` | `StaffGate`, `PortalGate`, `StaffLoginView`, `StaffUserChip`, `useHub` |
| `useAdminStore` | `src/store/adminStore.ts` | Fake `ADMIN_USERS`, `INITIAL_NOTIFICATIONS`, facility switcher, operational settings, toasts | `hypermart-admin-store` | unversioned | Admin UI (`AdminTopBar`), Operations/Support legacy views |
| `usePortalStore` | `src/store/portalStore.ts` | Static `INITIAL_*` mock datasets from `portalData.ts` (13 datasets), modal/selection state | unpersisted (memory) | N/A | `/portal/*` Support & Finance pages |
| `useWarehouseStore` | `src/store/warehouseStore.ts` | Mock `INITIAL_*` warehouse orders, bins, movements, adjustments, waves, QC, exceptions | `hypermart-warehouse-store` | unversioned | `/warehouse/*` manager & worker task views |
| `useDeliveryStore` | `src/store/deliveryStore.ts` | Mock `MOCK_*` delivery partner, route `RT-CBE-1024`, 24 tasks, COD settlement, returns | unpersisted (memory) | N/A | `/delivery-partner/*` views |
| `usePortalContextStore` | `src/store/portalContextStore.ts` | UI active portal sidebar mode (`support` \| `finance` \| `operations`) | unpersisted | N/A | `PortalShell`, `PortalSidebar`, `PortalTopbar` |

## C4. Fake Activity Data vs Master Data
- **Master data to KEEP (`src/mocks/` → move cleanly under `src/data/`):** `products/` (33 products), `catalog.ts` (4 depts, 26 categories, 28 brands, 9 return policies), `stock.ts` (500 initial city/variant stock rows), `geo.ts` (4 cities, 4 warehouses, 24 pincodes, 6 delivery slots), `rules.ts` (fees, COD rules, payment methods, change rules), `offers.ts` (20 promo rules, 4 hero slides), `content.ts` (copy, nav, FAQs), `customers.ts` (`demoCustomers`: 2 customer profiles/addresses; `reviews`: 9 product reviews), `src/lib/staff.ts` (13 staff accounts), `WAREHOUSE_FACILITIES` (3), `COURIER_PARTNERS` (3).
- **Fake activity data to REMOVE:**
  - `src/mocks/customers.ts`: `demoOrders` (7 fake historical orders used by `src/lib/orders.ts` & customer `/orders`).
  - `src/mocks/adminData.ts`: `ADMIN_PRODUCTS` (6 mock products duplicating catalog), `EXCEPTION_ITEMS` (5), `BRAND_AGREEMENTS` (4), `PURCHASE_ORDERS` (6), `INVENTORY_MOVEMENTS` (5), `INVENTORY_ALERTS` (4), `ADMIN_ORDERS` (4), `REFUND_CLAIMS` (6), `PAYMENT_RECORDS` (5), `AUDIT_EVENTS` (5).
  - `src/mocks/portalData.ts`: all 13 `INITIAL_*` fake datasets (`INITIAL_SUPPORT_CASES` 5, `INITIAL_COMPLAINT_DETAIL` 1, `INITIAL_RETURNS_REFUNDS` 5, `INITIAL_WARRANTY_CASES` 5, `INITIAL_ESCALATIONS` 5, `INITIAL_PAYMENT_LEDGER` 5, `INITIAL_COD_SETTLEMENTS` 5, `INITIAL_REFUND_PROCESSING` 5, `INITIAL_PAYMENT_EXCEPTIONS` 5, `INITIAL_RECONCILIATION_REPORTS` 5, `INITIAL_AUDIT_EVENTS` 5, `INITIAL_TEAM_AGENTS` 5, `INITIAL_PORTAL_NOTIFICATIONS` 4).
  - `src/mocks/deliveryData.ts`: `MOCK_PARTNER`, `MOCK_ROUTE`, `MOCK_TASKS` (24), `MOCK_URGENT_ITEMS` (3), `MOCK_COD_SETTLEMENT`, `MOCK_RETURNS` (6), `MOCK_EXCEPTION`, `MOCK_NOTIFICATIONS` (3), `ROUTE_STOPS` (24).
  - `src/mocks/warehouseData.ts`: `WAREHOUSE_USERS` (11 duplicate demo staff vs `src/lib/staff.ts`), `INITIAL_ORDERS` (5), `INITIAL_MOVEMENTS` (3), `INITIAL_ADJUSTMENTS` (2), `INITIAL_STOCK_TAKE` (3), `INITIAL_PICKING_WAVES` (3), `INITIAL_PACKING_STATIONS` (3), `INITIAL_QC_INSPECTIONS` (2), `INITIAL_EXCEPTIONS` (3), `INITIAL_COURIER_BATCHES` (2), `INITIAL_AUDIT_LOGS` (4). (`INITIAL_BINS` bin layout mapping converted to master bin template.)
  - **Hardcoded page arrays/KPIs:** 22 named static page arrays (listed above) + inline KPI cards in `/admin`, `/portal`, `/portal/fulfilment`, `/warehouse/dashboard`, `/warehouse/worker/{picker,packer,quality-checker,inventory-officer}/*`.

## C5. Simulated Behaviour (`Math.random`, `setTimeout`/`setInterval` on business logic)
- `src/lib/api/checkout.ts:142,146,150` — `Math.random()` used for UPI/TXN payment refs and `HM-2026-xxxxxx` order IDs.
- `src/store/hub.ts:139` — `uid()` uses `Math.random()` for audit/adjustment/stocktake/return IDs.
- `src/store/deliveryStore.ts:282` — `Math.random()` generates courier handover IDs.
- `src/services/auditService.ts:38` — `Math.random()` generates audit IDs.
- `src/pages/orders/[id]/page.tsx:1798` — `Math.random()` generates `"RT..."` return case IDs.
- `src/pages/portal/warehouse-readiness/page.tsx:137` — `setInterval(..., 4000)` ticks a fake `"lastHeartbeat"` live stream clock.
- `src/pages/portal/fulfilment/page.tsx:31` — `setTimeout(..., 400)` fakes syncing stream with a toast.
- `src/pages/admin/products/[id]/page.tsx:58` — `setTimeout` simulated save.
- `src/pages/orders/[id]/page.tsx` — check `"Simulate next status"` / `"Simulate unavailable"` demo buttons.

## C6. Staff Sign-In & Authorization
- Defined in `src/lib/staff.ts`: 13 accounts (`ADM-001/002`, `SUP-101/102`, `FIN-201/202`, `OPS-301`, `WH-401/411/421/431/441`, `DL-501`) across 6 portals (`admin`, `support`, `finance`, `operations`, `warehouse`, `delivery`) with single demo PIN (`STAFF_PIN`) and `canOpen(role, path)`.
- Sign-in handled by `useStaffSession` (`hm-staff` localStorage key), storing one independent `StaffSession` per portal (`sessions[portal] = { employeeId, portal, signedInAt }`) plus admin `overrides`.
- Guarded by `StaffGate.tsx` & `PortalGate.tsx` via `useGateStaff()`. However, most non-hub pages still read hardcoded `currentUser` from `useAdminStore` ("Priya S.") or `useWarehouseStore` / `MOCK_PARTNER` ("Ravi Kumar") instead of `useGateStaff()`!

## C7. Disconnected "Islands" Identified
- **Customer `/orders` & `/orders/:id`:** Merges 7 hardcoded `demoOrders` (`src/mocks/customers.ts`); stock is never deducted/reserved cleanly in a shared inventory table across customer & warehouse; cancellations/returns/complaints only mutate local customer `useOrders` state or `Math.random()` IDs instead of creating real Finance refunds, Support cases, or Delivery reverse pickups.
- **Admin (`/admin/*`):** Dashboard KPIs (`2,840 SKUs`, `12 approvals`, `₹...`), `/admin/products`, `/admin/brands`, `/admin/promotions`, `/admin/approvals`, `/admin/reports`, `/admin/settings` never reflect real storefront orders, stock, or catalog changes; only `/admin/users` and `/admin/audit` connect to `useHub`.
- **Support (`/portal/support`, `/complaints`, `/customer-care`, `/returns-refunds`, `/returns`, `/warranty-repair`, `/escalations`, `/customers/:id`):** 100% isolated (`usePortalStore` / `useAdminStore` / hardcoded arrays). Placing a customer complaint or return never reaches Support; Support return approvals never notify Delivery or Inventory.
- **Finance (`/portal/payment-ledger`, `/refund-processing`, `/cod-settlement`, `/payment-exceptions`, `/reconciliation-reports`):** 100% isolated (`usePortalStore` mocks). Never sees real checkout payments, order cancellation/return refunds, or Delivery COD collections/deposits.
- **Operations (`/portal/*` sub-routes):** Only `/portal` embeds `OpsReleasePanel`. `/portal/orders`, `/portal/fulfilment`, `/portal/inventory/*`, `/portal/exceptions`, `/portal/warehouse-readiness`, `/portal/purchase-orders` are static islands reading `ADMIN_ORDERS`/`adminStore`/`INITIAL_WAVES`.
- **Warehouse Manager & Floor Roles (`/warehouse/*`):** `WarehouseDashboard` & `/warehouse/worker` embed `HubPanels`/`WorkerDesk`, but all dedicated Manager sub-pages (`/picking/*`, `/packing/*`, `/quality/*`, `/courier/*`, `/exceptions/*`, `/inventory/*`, `/reports/*`, `/returns/*`, `/capacity/*`) and all 26 individual worker sub-routes (`/warehouse/worker/{picker,packer,quality-checker,inventory-officer}/*`) are static islands using `useWarehouseStore` or hardcoded arrays.
- **Delivery Partner (`/delivery-partner/*`):** Only `/delivery-partner/dashboard` embeds `DeliveryHubPanel`. Tasks, route planning, POD, COD collection, exceptions, and returns read static `useDeliveryStore` / `MOCK_TASKS` ("Ravi Kumar", `HM-88219`).

## C8. Missing Flow Capabilities & Controls
- **Order Pipeline & Stock:** Real atomic stock lifecycle (`onHand` / `reserved` / `picked` / `packed` / `damaged` -> computed `available`), sequential ID counters (`HM-YYMMDD-NNNN`), real `statusHistory[]`, `StockMovement[]`, `Package[]` (`<orderId>-P1...`), `HandoverLedger[]`, `Notification[]`.
- **Operations:** Full release validation checklist (payment/COD, city warehouse match, stock reserved, serviceable address, not cancelled), Hold / Cancel with reason, Assign Delivery Partner + reassign before handover, Failed delivery decision (reattempt / return to warehouse).
- **Warehouse Manager:** Open task count per Picker/Packer/QC, Resolve Picker shortages / Packer send-backs / QC failures (replace, partial cancel + customer refund, or cancel order), Package-by-package Handover confirmation to assigned partner.
- **Picker:** `assigned -> in_progress` (`startedAt`) -> `completed | blocked`, bin-sorted pick list with batch/expiry, barcode scan validation (reject wrong SKU/barcode), shortage qty + reason creating blocking Manager+Ops exception, sold-by-weight ±10% actual weight entry & Manager override.
- **Packer:** Separate item scan verification (`required` vs `scanned`), multi-package creator (`-P1`, `-P2...`), packaging type & domain checklist per package, printable package label & `labelPrinted` gate, "Send back" to Manager with reason, sold-by-weight final payable recalculation (prepaid difference -> credit/refund; COD -> updated payable).
- **QC:** Domain-specific inspection checklists, failure blocks dispatch and routes back to `qc_pending` once Manager resolves (linked to prior QC record), customer return inspection (`restock`/`damaged`/`refurbish`).
- **Delivery Partner:** Accept/Reject assignment (with reason), confirm warehouse handover packages -> Start delivery, random 4-digit delivery code check (5 wrong attempts lock + notify Ops) shown to customer only when out for delivery, failure reason required, COD actual cash collected + Deposit batch submission -> Finance Executive verify -> Finance Manager approve settlement, Reverse return pickup -> warehouse handover.
- **Finance:** Payment status independent of order status, automatic refund requests from cancellations/returns/weight differences, Executive review vs Manager-only approve/release, COD mismatch verification, computed reconciliation mismatches.
- **Support & Customer:** Real customer/order lookup, customer "Report a problem" -> Support case -> threaded replies visible on customer order page, Return request within return window -> Support approve/reject -> reverse pickup; Customer/Support/Ops cancellation stage rules per F1.
- **Admin:** "Reset all activity data" button on `/admin/settings` (plus `/admin/users`), real computed KPIs & charts (0 when empty).