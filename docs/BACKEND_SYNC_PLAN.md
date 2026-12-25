# HyperMart Backend Synchronisation & PostgreSQL Switch-Over Plan

> Historical: local/demo mode was removed in Phase 9C; the app is API-only.

## 1. Architecture Overview (Local Store -> FastAPI + PostgreSQL)

Today, HyperMart runs in browser-only local mode (`VITE_DATA_SOURCE=local`), where `useHm` (`src/store/hm.ts`) persists transactional state in `localStorage` (`hm-unified`) and synchronises open tabs via `BroadcastChannel`.

When the Python **FastAPI + PostgreSQL** backend is connected (`VITE_DATA_SOURCE=api`):
1. **PostgreSQL is the single source of truth.** Every order, stock bucket, picking/packing/QC task, package, delivery assignment, COD settlement, refund, return, support case, and audit log entry lives durably in relational tables.
2. **Zustand (`useHm`) becomes a thin client cache** hydrated from `GET /api/...` bootstrap/snapshot responses and refreshed after every mutation.
3. **Real-time multi-tab and multi-user synchronisation** moves from `BroadcastChannel` to **Server-Sent Events (SSE) or WebSocket** (`/api/events` stream pushing entity invalidations to subscribed portals so Finance, Operations, Warehouse, and Delivery screens update immediately when anyone acts).
4. **Transport switch:** Every API wrapper under `src/lib/api/*.ts` passes calls through `src/lib/api/http.ts` (`withDataSource`). Flipping `.env` from `VITE_DATA_SOURCE=local` to `VITE_DATA_SOURCE=api` (with Vite `/api -> http://localhost:8000` proxy enabled automatically in `vite.config.ts`) routes all UI calls to FastAPI with zero component changes.

---

## 2. API Layer -> FastAPI Endpoint Mapping (`docs/API_LAYER.md`)

| API Module (`src/lib/api/`) | Function(s) | FastAPI Endpoint |
|---|---|---|
| `orders.ts` | `placeOrder` | `POST /api/checkout` |
| `orders.ts` | `listOrders`, `getOrder` | `GET /api/orders`, `GET /api/orders/{id}` |
| `orders.ts` | `releaseOrder`, `bulkReleaseOrders`, `holdOrder`, `cancelOrder` | `POST /api/orders/{id}/release`, `POST /api/orders/bulk-release`, `POST /api/orders/{id}/hold`, `POST /api/orders/{id}/cancel` |
| `inventory.ts` | `listStock`, `listLowStock`, `listMovements`, `listStockAdjustments` | `GET /api/inventory`, `GET /api/inventory/low-stock`, `GET /api/inventory/movements`, `GET /api/inventory/adjustments` |
| `inventory.ts` | `receiveGoods`, `requestStockAdjustment`, `decideStockAdjustment` | `POST /api/inventory/receive`, `POST /api/inventory/adjustments`, `POST /api/inventory/adjustments/{id}/decide` |
| `fulfilment.ts` | `assignWarehouseStaff`, `confirmHandover` | `POST /api/fulfilment/orders/{id}/assign-staff`, `POST /api/fulfilment/orders/{id}/handover` |
| `fulfilment.ts` | `startPicking`, `scanPickLine`, `recordPickWeight`, `reportPickShortage`, `completePicking` | `POST /api/fulfilment/picking/{id}/start`, `/scan`, `/weight`, `/shortage`, `/complete` |
| `fulfilment.ts` | `startPacking`, `scanPackItem`, `createPackage`, `assignItemToPackage`, `togglePackageChecklist`, `printPackageLabel`, `sendBackPacking`, `completePacking` | `POST /api/fulfilment/packing/{id}/start`, `/scan`, `/packages`, `/assign-item`, `/checklist`, `/print-label`, `/send-back`, `/complete` |
| `fulfilment.ts` | `toggleQcChecklist`, `passQc`, `failQc`, `holdQc`, `resolveWarehouseException` | `POST /api/fulfilment/qc/{id}/checklist`, `/pass`, `/fail`, `/hold`, `POST /api/fulfilment/exceptions/{id}/resolve` |
| `delivery.ts` | `listDeliveryAssignments`, `assignDeliveryPartner`, `acceptDeliveryAssignment`, `rejectDeliveryAssignment`, `startDelivery`, `verifyDeliveryCodeAndDeliver`, `failDelivery`, `resolveFailedDelivery` | `GET /api/delivery`, `POST /api/orders/{id}/assign-partner`, `POST /api/delivery/{id}/accept`, `/reject`, `/start`, `/verify-deliver`, `/fail`, `POST /api/orders/{id}/failed-delivery-disposition` |
| `payments.ts` | `listPayments` | `GET /api/payments` |
| `cod.ts` | `listCodCollections`, `listCodDeposits`, `submitCodDeposit`, `verifyCodDeposit`, `approveCodSettlement`, `listReconciliationMismatches` | `GET /api/cod/collections`, `GET /api/cod/deposits`, `POST /api/cod/deposits`, `POST /api/cod/deposits/{id}/verify`, `POST /api/cod/deposits/{id}/settle`, `GET /api/cod/reconciliation` |
| `refunds.ts` | `listRefunds`, `reviewRefund`, `approveRefund`, `rejectRefund`, `releaseRefund` | `GET /api/refunds`, `POST /api/refunds/{id}/review`, `/approve`, `/reject`, `/release` |
| `returns.ts` | `listReturns`, `requestReturn`, `decideReturn`, `assignReturnPickup`, `collectReturnPickup`, `handoverReturnToWarehouse`, `inspectReturn` | `GET /api/returns`, `POST /api/returns`, `POST /api/returns/{id}/decide`, `/assign-pickup`, `/collect`, `/handover`, `/inspect` |
| `support.ts` | `listSupportCases`, `lookupCustomerAndOrders`, `createSupportCase`, `replySupportCase`, `routeSupportCase`, `resolveSupportCase` | `GET /api/support/cases`, `GET /api/support/lookup`, `POST /api/support/cases`, `POST /api/support/cases/{id}/reply`, `/route`, `/resolve` |
| `staff.ts` | `listStaffDirectory`, `getOpenTaskCountsByStaff`, `updateStaffRole`, `toggleStaffActive`, `updateCatalogProduct` | `GET /api/staff`, `GET /api/staff/task-counts`, `PATCH /api/staff/{id}/role`, `PATCH /api/staff/{id}/active`, `PATCH /api/catalog/products/{id}` |
| `settings.ts` | `getOperationalSettings`, `updateOperationalSettings`, `resetAllActivityData`, `loadSampleOrders`, `removeSampleOrders`, `resetAndLoadSampleOrders` | `GET /api/settings`, `PATCH /api/settings`, `POST /api/admin/activity/reset`, `POST /api/admin/samples/load`, `POST /api/admin/samples/remove`, `POST /api/admin/samples/reset-and-load` |
| `reports.ts` | `getDashboardMetrics`, `getReconciliationSummary` | `GET /api/reports/dashboard`, `GET /api/reports/reconciliation` |

---

## 3. Seeding PostgreSQL with `seed/` Files

1. **Master data (`seed/master-data.json`):**
   - Inserted idempotently via upsert into `departments`, `categories`, `brands`, `return_policies`, `products`, `skus` (including EAN-13 `barcode`), `inventory_stock` (Coimbatore `wh-cbe-01` active; Chennai/Bengaluru/Kochi inactive), `warehouses`, `pincodes`, `delivery_slots`, `settings`, `staff_accounts` (PIN hashes provisioned separately via secure KMS/env or seed admin bootstrap — **never** stored in `master-data.json`), and `customer_accounts`.
2. **Sample delivered orders (`seed/sample-orders.json`):**
   - Replayed through the **real FastAPI endpoints** (`POST /api/checkout` -> `release` -> `assign-staff` -> `picking` -> `packing` -> `qc` -> `handover` -> `delivery` -> `cod/settle` & `refunds/release`) using an admin-authenticated seed runner with `source = "sample"`.
   - Never inserted as raw SQL rows; replaying endpoints guarantees identical stock movements, ledger balances, delivery proof records, and audit entries.
   - `POST /api/admin/samples/remove` deletes only rows tagged `source = 'sample'` inside a database transaction while restoring stock via reverse inventory movements.

---

## 4. Logic That Moves Server-Side

- **Sequential ID allocation:** Postgres sequences / atomic daily counters inside `orders` (`HM-YYMMDD-NNNN`, `PAY-NNNN`, `REF-NNNN`, `AUD-NNNN`, `MOV-NNNN`, etc.) so two concurrent requests never share an ID.
- **Authoritative timestamps:** Server UTC timestamps (`NOW() AT TIME ZONE 'UTC'`) for all UI actions; optional seed timestamp header accepted only from authenticated CLI/admin seed endpoint.
- **Stock reservation & locking:** `SELECT ... FOR UPDATE` row-level locks inside `/api/checkout` so two customers racing on the last unit cannot oversell.
- **RBAC & ownership enforcement:** FastAPI dependencies verify JWT/session claims against allowed roles and worker assignment ownership (replacing UI-only checks).
- **Delivery OTP codes:** Generated server-side, stored hashed (or encrypted for customer reveal endpoint authorized strictly to `order.customer_id`), with database-backed attempt counter lock at 5 failures.
- **Payment verification:** Replace `verifyPrepaidGateway()` with Razorpay order creation + HMAC-SHA256 webhook/signature verification.
- **Append-only audit ledger:** PostgreSQL table with `REVOKE UPDATE, DELETE` from the app role so audit logs are tamper-evident.

---

## 5. Browser `localStorage` Handling on Switch-Over

When `VITE_DATA_SOURCE=api` rolls out:
- Clear client `hm-unified`, `hm-warehouse-store`, `hm-orders`, and legacy keys once on version bump (`version >= 4` client cache mode).
- Local `localStorage` transactional data does **not** migrate to PostgreSQL automatically; fresh environments initialize strictly from `seed/master-data.json` (and optionally `seed/sample-orders.json`).

---

## 6. Switch-Over Day Checklist

- [ ] Provision PostgreSQL database and run Alembic schema migrations.
- [ ] Run backend importer on `seed/master-data.json` and provision secure Argon2/bcrypt staff PINs.
- [ ] Run backend sample seed replay (if staging/demo) on `seed/sample-orders.json` and assert `verify_sample_consistency` passes.
- [ ] Start FastAPI service on `:8000` with CORS + HttpOnly session cookies / JWT configured.
- [ ] Set `VITE_DATA_SOURCE=api` in frontend environment and verify Vite `/api` proxy / reverse proxy routes traffic cleanly.
- [ ] Replace `withDataSource` local branch calls in `src/lib/api/*.ts` with `apiRequest(...)` endpoints.
- [ ] Verify Razorpay webhook signature secret and SSE/WebSocket live updates across two browser tabs.
- [ ] Run full Playwright E2E regression (`order-flow.spec.ts`, `staff-portals.spec.ts`, `sample-data.spec.ts`) against FastAPI-backed app.

## 7. Phase 9A Status (Customer Website Connected)
- **Customer Storefront (`VITE_DATA_SOURCE=api`):** Complete. Customer OTP login/session restore (`/api/v1/auth/*`), catalogue/offers/availability/pincode/slots, guest-to-server cart merge, wishlist & addresses, checkout (COD, Razorpay, and dev mock-payment simulation), orders/tracking/returns/support, and customer notifications + SSE (`/api/v1/events/customer`) are wired through `src/lib/api/*`.
- **Local Mode (`VITE_DATA_SOURCE=local`):** Remains the default until Phase 9B completes staff portals.

## 8. Phase 9B-1 Status (Operations, Warehouse and Delivery Portals Connected)
- **Operations:** order queue and detail, release (single/bulk, unpaid online shows `PAYMENT_PENDING`), hold/unhold, cancel, partner assignment, failed-delivery disposition, unlock delivery code, live new orders.
- **Warehouse:** manager (assign pick/pack/QC, adjustments approve/reject, handover scan, RTO receive), inventory officer (receive, request adjustment), picker, packer, QC (invoice shown on pass, shortage credit shown at packing).
- **Delivery:** assigned deliveries, start, complete with 4-digit code (attempts left, lock message), COD amount and mode, failed attempt, reattempt, return, COD cash in hand and end-of-day deposit.
- **Staff session:** backend login per tier, session restore, portal guard by permission list, staff notifications and live stream.
- **Tests:** API-mode Playwright `api-staff.spec.ts` and `api-staff-flows.spec.ts` against `hypermart_e2e`.
- **Next (9B-2):** Admin, Finance and Support portals, plus the gaps listed in `docs/API_LAYER.md` section 9. Local mode stays the default until 9C.

## 9. Phase 9B-2a Status (Admin Portal Connected)
- **Admin (`VITE_DATA_SOURCE=api`):** Complete for Tier 1 login (password + TOTP) and dashboard KPIs, catalogue (products, SKUs, prices with approval-required result, brands, offers with conflict winner), settings (fees, free delivery, COD, return windows, cancellation stages, near-expiry, price-approval threshold, quiet hours, different-approver rule), locations (warehouses, pincodes with COD / serviceable and bulk update, slots, holidays), staff, roles and permissions with locked rules, audit log with filters, customers (masked, audited reveal), notification outbox, sample tools (Super Admin only, hidden in production).
- **Still local in api mode:** the Approvals page (no backend approval queue yet), and any Admin page not listed above (Reports).
- **Tests:** `tests/e2e/api-admin.spec.ts` (12 cases) against `hypermart_e2e`; local Playwright and backend suite unchanged and green.
- **Next:** 9B-2b Finance (refunds, COD settlement, reconciliation) and 9B-2c Support (cases, returns decisions, contact reveal). Local mode stays the default until 9C.

## 10. Phase 9B-2b Status (Finance Portal & Admin Reports Connected)
- **Finance (`VITE_DATA_SOURCE=api`):** Complete for Tier 1 login (password + TOTP), live SSE sync (`staffSync.ts` `loadFinance`), Payment Ledger (+ Order Invoice Viewer via `/api/v1/orders/{code}/invoice`), Refunds Queue (source/status/method/date filters, two-step `refund.prepare` → `refund.approve` with `finance.require_different_approver` support, `refund.release` with `Idempotency-Key` & UTR reference for COD, audited `Reveal payout` with reason), COD Settlement (`cashHeldByPartner`, `Verify Deposit`, `Flag Mismatch`, `Approve Settlement` gated on `cod.settlement.approve`), and Reconciliation & Finance Reports (Sales, GST with CGST+SGST=tax, Payments, Refunds, COD with IST date filters & CSV download).
- **Admin Reports (`VITE_DATA_SOURCE=api`):** `src/pages/admin/reports/page.tsx` wired to `getSalesReportApi`, `getDashboardMetrics`, and `downloadReportCsvApi("sales")`.
- **Single-warehouse:** Coimbatore DC (`wh-cbe-01`) only; multi-warehouse selectors removed in `single-warehouse-complete`.
- **Tests:** `tests/e2e/api-finance.spec.ts` (6 tests covering all 10 Finance scenarios) against `hypermart_e2e`; local Playwright and backend suite green.
- **Completed (9B-2c & 9C):** Support portal (`LiveSupportDeskView`, `LiveReturnsDeskView`, canned replies, contact reveal, SSE refresh) is wired to `/api/v1/support/cases*` and `/api/v1/returns*`. Local demo mode is removed (`backend` is the only data source); Price Approvals, Image Uploads, GST Invoice PDF, Net Revenue alignment, chunk-reload reliability, PII-scrubbed Sentry hook, legal page drafts, and `npm run dev:all` are complete.
