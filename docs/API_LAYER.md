# HyperMart API Layer Contract (`src/lib/api/*`)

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
