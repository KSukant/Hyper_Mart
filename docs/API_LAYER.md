# HyperMart API Layer Contract (`src/lib/api/*`)

> Historical: local/demo mode was removed in Phase 9C; the app is API-only.

All UI screens (Customer storefront, Admin, Support, Finance, Operations, Warehouse, Delivery) call async API wrappers in `src/lib/api/`. Every function returns:

```ts
type ApiResult<T> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: { code: ActionErrorCode; message: string } };
```

In the planned Python FastAPI backend phase, each module swaps internal `performAction` / `useHm` calls for authenticated HTTP endpoints without changing component call sites. RBAC enforcement (`isStaffRoleAllowed`) moves to FastAPI server middleware/dependencies.

## 1. Orders (`src/lib/api/orders.ts` → `/api/orders`, `/api/checkout`)
- `placeOrder(input: PlaceOrderInput) → ApiResult<PlaceOrderOutput>`: Validates serviceability, recomputes integer rupee charges, checks live stock availability (`available = onHand - reserved - picked - packed - damaged`), atomically reserves stock, creates sequential `HM-YYMMDD-NNNN` order + `PAY-NNNN` record + Ops notification.
- `listOrders(filter?) → ApiResult<HmOrder[]>`: Filters orders by status or `customerId`.
- `getOrder(orderId) → ApiResult<HmOrder>`: Fetches latest order record (`NOT_FOUND`).
- `getOrderReleaseChecklist(order) → { paymentOk, warehouseMatchesPincode, addressServiceable, stockReserved, notCancelled, allOk }`.
- `releaseOrder(actor, orderId, note?) → ApiResult<HmOrder>`: Operations Manager releases confirmed/held order to Warehouse (`PCK-NNNN` created). Rejects `CONFLICT` if already released, `FORBIDDEN` if not Ops/Admin.
- `bulkReleaseOrders(actor, orderIds) → ApiResult<{ released, failed }>`.
- `holdOrder(actor, orderId, reason) → ApiResult<HmOrder>`: Places order `on_hold` with required reason.
- `cancelOrder(actor, orderId, reason) → ApiResult<HmOrder>`: Enforces stage-based cancellation rules (customer before `released`, Support/Ops before `packed`, Ops only from `packed` onward), releases reserved/picked/packed stock, creates prepaid refund request (`REF-NNNN`).

## 2. Inventory (`src/lib/api/inventory.ts` → `/api/inventory`)
- `listStock(warehouseId?) → ApiResult<StockWithAvailable[]>`: Live stock rows (`onHand`, `reserved`, `picked`, `packed`, `damaged`, computed `available`).
- `listLowStock(warehouseId?) → ApiResult<StockWithAvailable[]>`: Rows where `available <= reorderLevel`.
- `listMovements(sku?) → ApiResult<HmStockMovement[]>`: Full ledger (`reserved`, `released`, `picked`, `packed`, `dispatched`, `returned`, `damaged`, `received`, `adjustment`).
- `listStockAdjustments() → ApiResult<HmStockAdjustment[]>`.
- `receiveGoods(actor, sku, warehouseId, qty, batchNo?, expiryDate?) → ApiResult<HmStockMovement>`: Increases `onHand`.
- `requestStockAdjustment(actor, sku, warehouseId, qtyDelta, reason) → ApiResult<HmStockAdjustment>`: Inventory Officer creates pending adjustment.
- `decideStockAdjustment(actor, adjustmentId, approve, note?) → ApiResult<HmStockAdjustment>`: Warehouse Manager approves (`onHand` or `damaged`) or rejects.

## 3. Fulfilment (`src/lib/api/fulfilment.ts` → `/api/fulfilment`)
- `assignWarehouseStaff(actor, orderId, { pickerId, packerId, qcId })`: Warehouse Manager assigns staff.
- `confirmHandover(actor, orderId, packageIds, note?)`: Warehouse Manager scans/ticks all `-P1/-P2...` packages, creates outbound `HmHandoverEntry`, transitions to `handed_over`.
- `startPicking(actor, taskId)`, `scanPickLine(actor, taskId, lineId, barcode, qty?)`, `recordPickWeight(actor, taskId, lineId, actualWeightGrams, managerOverride?)`, `reportPickShortage(actor, taskId, lineId, foundQty, reason)`, `completePicking(actor, taskId)`.
- `startPacking(actor, taskId)`, `scanPackItem(actor, taskId, barcode)`, `createPackage(actor, taskId, packagingType, weightKg)`, `assignItemToPackage(actor, taskId, packageId, lineId)`, `togglePackageChecklist(actor, taskId, packageId, checkId)`, `printPackageLabel(actor, taskId, packageId)`, `sendBackPacking(actor, taskId, reason)`, `completePacking(actor, taskId)`.
- `toggleQcChecklist(actor, qcTaskId, checkId)`, `passQc(actor, qcTaskId)`, `failQc(actor, qcTaskId, reason, photo?)`, `holdQc(actor, qcTaskId, reason)`.
- `resolveWarehouseException(actor, exceptionId, resolutionType, note?)`.

## 4. Delivery (`src/lib/api/delivery.ts` → `/api/delivery`)
- `listDeliveryAssignments(partnerId?)`, `assignDeliveryPartner(actor, orderId, partnerId)`, `acceptDeliveryAssignment(actor, id)`, `rejectDeliveryAssignment(actor, id, reason)`, `startDelivery(actor, id)` (generates crypto 4-digit code), `verifyDeliveryCodeAndDeliver(actor, id, code, opts?)` (locks on 5 wrong attempts), `failDelivery(actor, id, reason)`, `resolveFailedDelivery(actor, orderId, disposition, note?)`.

## 5. Payments, COD & Refunds (`payments.ts`, `cod.ts`, `refunds.ts`)
- `listPayments(status?)`.
- `listCodCollections(partnerId?)`, `listCodDeposits(partnerId?)`, `submitCodDeposit(actor, orderIds, amount, reference)`, `verifyCodDeposit(actor, depositId, mismatchType?, note?)`, `approveCodSettlement(actor, depositId, note?)`, `listReconciliationMismatches()`.
- `listRefunds(status?)`, `reviewRefund(actor, refundId)` (Exec/Mgr), `approveRefund(actor, refundId)` (Mgr), `rejectRefund(actor, refundId, reason)` (Mgr), `releaseRefund(actor, refundId)` (Mgr only).

## 6. Returns & Support (`returns.ts`, `support.ts`)
- `listReturns(filter?)`, `requestReturn(actor, orderId, lineIds, reason, evidence?)`, `decideReturn(actor, returnId, approve, note?)` (Support only), `assignReturnPickup(actor, returnId, partnerId)`, `collectReturnPickup(actor, returnId, condition?)`, `handoverReturnToWarehouse(actor, returnId)`, `inspectReturn(actor, returnId, result)` (QC restock/damaged + Finance refund).
- `listSupportCases(orderId?)`, `lookupCustomerAndOrders(query)`, `createSupportCase(actor, orderId, message, opts?)`, `replySupportCase(actor, caseId, body, internal?)`, `routeSupportCase(actor, caseId, routedTo)`, `resolveSupportCase(actor, caseId, note?)`.

## 7. Staff, Settings & Reports (`staff.ts`, `settings.ts`, `reports.ts`)
- `listStaffDirectory(roleFilter?)`, `getOpenTaskCountsByStaff()`, `updateStaffRole(...)`, `toggleStaffActive(...)`.
- `getOperationalSettings()`, `updateOperationalSettings(...)`, `resetAllActivityData(actorRole)`.
- `getDashboardMetrics()`, `getReconciliationSummary()`.

## Standard Error Codes
- `FORBIDDEN`: Role lacks permission or task/assignment belongs to another user.
- `NOT_FOUND`: Order, task, SKU, deposit, refund, return or case missing.
- `CONFLICT`: Stale record state (already released, already completed by `<name>` at `<time>`).
- `INVALID_STATE`: Action disallowed in current status transition.
- `VALIDATION_ERROR`: Wrong barcode, >±10% weight, unticked checklist, unprinted labels, missing reason, invalid delivery code / locked.
- `OUT_OF_STOCK`: Insufficient `available` inventory during reservation.

## 8. Phase 9A Customer Website Backend Wiring (`VITE_DATA_SOURCE=api`)
- `src/lib/api/http.ts`: `/api/v1` base, `credentials: "include"`, automatic `hm_csrf` → `X-CSRF-Token` on writes, `Idempotency-Key` helper, `401`/`409`/`429` handling.
- `src/lib/api/mappers.ts`: `paiseToRupees` / `rupeesToPaise`, IST date helpers, status mapping tables, and `BackendOrderPayload` → `PlacedOrder` / `HmOrder`.
- `src/lib/api/auth.ts`: `sendCustomerOtp`, `verifyCustomerOtp`, `fetchCurrentCustomer`, `logoutCustomer`, `logoutAllCustomerDevices`.
- `src/lib/api/catalogue.ts`: `hydrateCatalogFromApi`, `fetchProductsApi`, `fetchOffersApi`, `fetchAvailabilityApi`, `checkPincodeApi`, `fetchDeliverySlotsApi`, `quotePricingApi`.
- `src/lib/api/cart.ts`: `fetchServerCartApi`, `addCartItemApi`, `updateCartItemApi`, `removeCartItemApi`, `clearServerCartApi`, `mergeGuestCartApi`.
- `src/lib/api/customer.ts`: `fetchAddressesApi`, `createAddressApi`, `updateAddressApi`, `deleteAddressApi`, `setDefaultAddressApi`, `fetchWishlistApi`, `addWishlistApi`, `removeWishlistApi`.
- `src/lib/api/checkout.ts`: `submitCheckout` (`POST /api/v1/checkout`, Razorpay `checkout.js` + `/api/v1/payments/verify`, dev mock `/api/v1/dev/mock-payment/{order_code}`, `/api/v1/payments/{order_code}/retry`).
- `src/lib/api/customerOrders.ts`: `fetchMyOrdersApi`, `fetchMyOrderDetailApi`, `cancelMyOrderApi`, `fetchMyReturnsApi`, `createReturnApi`, `cancelReturnApi`, `fetchMySupportCasesApi`, `createSupportCaseApi`, `replySupportCaseApi`.
- `src/lib/api/notifications.ts`: `fetchCustomerNotificationsApi`, `markCustomerNotificationReadApi`, `markAllCustomerNotificationsReadApi`, `fetchNotificationPreferencesApi`, `updateNotificationPreferencesApi`, `connectCustomerSse` (`/api/v1/events/customer`).

## 9. Phase 9B-1 Staff Portals Backend Wiring (Operations, Warehouse, Delivery)
Opt-in with `VITE_DATA_SOURCE=api`; `local` mode is unchanged. The portal pages still read the `useHm` cache and act only through `src/lib/api/*`. In api mode the cache is filled from the backend (in memory only, never `localStorage`, and cleared on sign-out) and every action goes to its real endpoint and is followed by a refetch. The UI never computes a status, stock level or amount.
- `staffAuth.ts`: `loginStaffApi` (PIN / password / password + TOTP), `fetchStaffMeApi` (`/auth/me`: role, portal, warehouse, `permissions`), TOTP setup/confirm/verify, `logoutStaffApi`. `staffSession.ts` restores the session on reload, `useCan(portal, code)` hides actions the member lacks (the backend still enforces). One staff cookie per browser: one staff portal signed in at a time.
- `staffMappers.ts`: backend payload → `Hm*` records (paise → rupees). `staffSync.ts`: permission-gated loaders (orders, pick/pack/QC tasks, dispatch queue, inventory, deliveries, COD cash, notifications), the staff SSE stream (`/events/staff`: `staff.changed` pings carry no ids or customer data; reconnect with back-off; refetch on focus) and the staff notification bell.
- `staffActions.ts`: Operations (release, bulk release with per-order results, hold/unhold, cancel, slot, notes, unlock delivery code), picking (start, scan, weight, shortage, complete), packing (draft packages are created on the server when the label is printed), QC decide, dispatch (assign, handover scan, failed-delivery disposition, RTO receive), delivery (accept, start, complete with code + COD amount + mode, fail), inventory (receive, request/decide adjustment), COD deposit (with `Idempotency-Key`), return pickup. A repeated identical request in flight is sent once (no double actions on double taps).
- Backend additions: `GET /auth/me` returns `permissions`; `GET /fulfilment/packing` and `/fulfilment/qc` (manager lists with lines, packages, invoice); staff-only order progress fields (barcode, picked/short/packed, weights); the warehouse manager can read masked orders of their own warehouse; staff order detail shows the delivery-code lock flag and the live assignment code (never the code or contact details); `staff.changed` live event on commit.
- Not in this phase (still local or read-only in api mode): warehouse exceptions resolve, stock-take, capacity, courier performance pages, QC hold, packer "send back", delivery "reject", COD deposit history, return inspection, returns approval (Support/Finance, 9B-2).

## 10. Phase 9B-2a Admin Portal Backend Wiring (`VITE_DATA_SOURCE=api`)
Opt-in with `VITE_DATA_SOURCE=api`; `local` mode is unchanged and still the default until 9C. Admin pages keep their look. In api mode they read through `useAdminResource(key)` (`adminSync.ts`: loads on mount, stays fresh while mounted, refreshes on the staff live ping; a no-op in local mode) and write through one adapter per domain, which reloads the affected keys after each write. The backend decides prices, offers, settings, permissions and locked rules; the UI only shows what it says.
- `adminSync.ts`: cache, loaders and types for dashboard (`/reports/dashboard`), staff, audit (with filters), roles, customers, outbox, products, brands, categories, return policies, offers, settings, warehouses, pincodes, slots and holidays. `describeApiError` adds field messages to validation errors.
- `adminCatalogue.ts` + `useAdminProducts.ts`: product list/detail, create product, add SKU, edit SKU price (returns `applied` or `approval_required`), price history, brands, offers (create/edit, conflicts show the winner). Writes also refresh the storefront catalogue cache.
- `adminSettings.ts`: `saveSettingApi(key, value, reason)`, pincode bulk update (COD / serviceable), warehouse pause/activate, delivery slots, holidays, `/health` environment, sample load / remove / reset / reset-and-load and verify.
- `adminGovernance.ts`: staff create / edit / deactivate / reactivate / reset PIN or password / unlock / sessions list and end-all, roles and grants (`/admin/rbac/*`), audited contact reveal, outbox retry.
- Pages: Dashboard, Products (+ editor), Catalogue, Brands, Promotions, Settings (grouped form, one reason per group), **Locations** (new, `/admin/locations`), Users (Staff / Roles & Permissions / Audit tabs), Audit log (filters: actor, action, entity, dates), **Customers** (new, `/admin/customers`), **Notification Outbox** (new, `/admin/outbox`). New pages and nav links appear in api mode only.
- Backend additions: `GET /admin/catalogue/products`, `/products/{code}`, `/skus/{sku}/price-history`, `/return-policies`; `GET /admin/locations/warehouses`; public `GET /pricing/rules` (fees, free-delivery thresholds, COD fee and limit, return windows) so the storefront follows Admin settings; admin customers carry `id` for the reveal endpoint; new settings `finance.require_different_approver`, `cancellationRules.customerCancelStatuses` (limited to pre-release stages) and `notificationRules` (quiet hours) are read by order, refund and notification code.
- Checkout asks the backend whether COD is allowed at the delivery pincode (`/locations/check` → `codEligible`).
- Secrets: the UI never shows or stores PINs, passwords or TOTP secrets. A reset takes the new temporary secret typed by the Super Admin and never reads one back. Customer contact is masked; revealing needs a reason and `customer.view_contact`.
- Gaps (report, not fixed here): no price-approval queue or approve endpoint (a price change above the threshold with approval on returns `approval_required` and is not applied; the Approvals page stays an empty local page); no TOTP reset endpoint (reset covers PIN / password only); Super Admin has no `customer.view_contact`, so the reveal control does not appear for Admin roles (Support Lead / Agent have it); Roles tab edits whole-role grants, per-staff overrides (`/admin/staff/{id}/permission-overrides`) have no UI yet.

## 11. Phase 9B-2b Finance Portal Backend Wiring (`VITE_DATA_SOURCE=api`)
- `src/lib/api/refunds.ts`: `listRefunds`, `reviewRefund` (`POST /refunds/{code}/prepare`), `approveRefund`/`rejectRefund` (`POST /refunds/{code}/decide`), `releaseRefund` (`POST /refunds/{code}/release` with `Idempotency-Key` + optional `utrReference`), `revealRefundPayout` (`POST /refunds/{code}/reveal-payout` returning `payoutDetails` / `maskedPayout`), `mapBackendRefund`.
- `src/lib/api/cod.ts`: `getCodSummaryApi` (`GET /cod/summary`), `listCodDeposits`, `verifyCodDeposit` (`POST /cod/deposits/{code}/verify`), `approveCodSettlement` (`POST /cod/deposits/{code}/settle`), `listReconciliationMismatches` (`GET /reports/payments`).
- `src/lib/api/reports.ts`: `getSalesReportApi` (normalizing `orderCount`, `byDay`, `byMethod`, `byDomain`), `getGstReportApi`, `getPaymentsReportApi`, `getRefundsReportApi`, `getCodReportApi`, `getOrderInvoiceApi`, `downloadReportCsvApi`.
- `src/lib/api/staffSync.ts`: `loadFinance(perms)` loads `/refunds`, `/cod/summary`, `/reports/payments` when permitted; `STAFF_EVENTS` subscribes to `notification.refund.*` and `notification.cod.*`.
- `src/components/portal/FinancePanels.tsx` & `src/pages/admin/reports/page.tsx`: wired to the above adapters with permission gating (`useStaffSession`) and double-click `busyId` locks while keeping `local` mode intact.
- **Phase 9B-2c & 9C (Backend-Only):** `src/lib/api/http.ts` now always routes to the FastAPI backend (`DATA_SOURCE = "api"`, `VITE_DATA_SOURCE` switch and demo PIN removed). Support (`src/lib/api/support.ts`, `src/lib/api/returns.ts`, `src/components/portal/SupportPanels.tsx`) and Admin Approvals (`src/pages/admin/approvals/page.tsx`) call the live backend endpoints directly.
