# REST API Contract (`/api/v1/...`)

## 1. Conventions & Common Formats

- **Base URL:** `/api/v1` (the frontend is API-only; Vite dev proxies it to `http://localhost:8000`).
- **Money:** All monetary fields in API payloads use **integer paise** (`int`, `>= 0`). The frontend adapter (`src/lib/api/http.ts`) converts between paise and display rupees (`÷ 100` / `× 100`).
- **Timestamps:** ISO-8601 UTC (`2026-12-15T16:30:00Z`).
- **Error Envelope:** Matches `ApiResult<T>` (`src/lib/api/types.ts`):
  ```json
  { "ok": false, "error": { "code": "CONFLICT", "message": "Order HM-261215-0001 was already released." } }
  ```
  HTTP status mapping: `400/422` (`VALIDATION_ERROR`), `401` (`UNAUTHORIZED` / `UNAUTHENTICATED`), `403` (`FORBIDDEN` / `TOTP_REQUIRED` / `SECRET_CHANGE_REQUIRED`), `404` (`NOT_FOUND` — also returned for out-of-scope IDOR access), `409` (`CONFLICT` / `INVALID_STATE` / `OUT_OF_STOCK` / `LOCKED_RULE`), `429` (`RATE_LIMITED`).
- **Pagination & Filtering:** Cursor/limit pagination on list endpoints (`?limit=50&cursor=...&status=...&sort=-created_at`), returning `{ items: T[], nextCursor: string | null, total: number }`.
- **Idempotency:** Required `Idempotency-Key` header on `POST /checkout`, `/payments/razorpay/verify`, `/payments/razorpay/webhook`, `/refunds/{id}/release`, and `/cod/deposits`. Replays within 24h return the original stored response.
- **Rate Limits (Redis sliding window):**
  - `POST /auth/customer/otp/send`: 3/10m per phone, 10/10m per IP.
  - `POST /auth/customer/otp/verify`: 5 attempts per OTP, 10/15m per IP.
  - `POST /auth/staff/login`: 5 failures → 15m account lockout + IP rate limit.
  - `POST /delivery/{orderId}/verify-deliver`: max 5 wrong delivery-code attempts (`delivery_code_locked = true`).
  - `POST /checkout`: 10/min per customer/IP.

---

## 2. Authentication & Session Endpoints

| Method & Path | Access | Request Body | Response / Notes |
|---|---|---|---|
| `GET /api/v1/auth/csrf` | Public | — | Sets non-HttpOnly `hm_csrf` cookie for `X-CSRF-Token` double-submit |
| `POST /api/v1/auth/customer/otp/send` | Public | `{ phone: string }` | `{ sent: true, expiresInSec: 300, message }` (dev_inbox in dev, MSG91 in staging/prod) |
| `POST /api/v1/auth/customer/otp/verify` | Public | `{ phone: string, code: string }` | Sets `hm_cust_sid` HttpOnly cookie + `hm_csrf`; returns `{ customer }` (incl. `profileCompleted`) |
| `GET /api/v1/customer/profile` | Customer (`own_records`) | — | Returns customer profile with masked phone & consent fields |
| `PATCH /api/v1/customer/profile` | Customer (`own_records`) | `{ fullName, email?, acceptTerms }` | Completes/updates profile, stores Terms version + timestamp, sets `profileCompleted=true` |
| `GET /api/v1/dev/otp-inbox` | Dev only (`APP_ENV=development`, local `Host` only) | `?phone=...` | Returns latest dev OTP for testing (`404` through non-local/tunnel Host) |
| `POST /api/v1/auth/staff/login` | Public | `{ employeeId: string, credential: string, portal?: StaffPortal }` | Tier 1 checks password + requires TOTP; Tier 2 password; Tier 3 PIN. Sets `hm_staff_sid` + `hm_csrf`. |
| `POST /api/v1/auth/staff/totp/setup` | Staff (pending TOTP) | `{}` | Returns `{ otpauthUri, qrSvg, secretKey, secretMasked }` for `pyotp` enrollment |
| `POST /api/v1/auth/staff/totp/confirm` | Staff (pending TOTP) | `{ code: string }` | Confirms TOTP enrollment & rotates `hm_staff_sid` (`totpVerified: true`) |
| `POST /api/v1/auth/staff/totp/verify` | Staff (pending TOTP) | `{ code: string }` | Completes Tier 1 login, rotates `hm_staff_sid`; revokes session after 5 bad attempts |
| `POST /api/v1/auth/staff/password/change` | Staff (pending/active) | `{ currentCredential, newCredential }` | Enforces tier password/PIN policy, clears `mustChangeSecret`, revokes other sessions |
| `POST /api/v1/auth/logout` | Customer / Staff | `{ scope?: "customer" \| "staff" \| "all" }` | Revokes session in PostgreSQL + Redis & clears cookie(s) |
| `GET /api/v1/auth/me` | Customer / Staff | — | Returns active customer or staff profile, role, tier, TOTP state |
| `GET /api/v1/admin/staff/{employeeId}/sessions` | Super Admin (`staff.manage`) | — | Lists active sessions for target staff (no token hashes) |
| `POST /api/v1/admin/staff/{employeeId}/sessions/revoke-all` | Super Admin (`staff.manage`) | — | Revokes all active sessions for target staff |
| `POST /api/v1/admin/staff/{employeeId}/reset-secret` | Super Admin (`staff.manage`) | `{ reason?, newSecret? }` | Sets temporary secret + `mustChangeSecret=true`, revokes sessions, unlocks |
| `POST /api/v1/admin/staff/{employeeId}/reset-totp` | Super Admin (`staff.secret.reset`) | `{ reason? }` | Clears `totpEnabled` + encrypted secret, revokes sessions so Tier 1 re-enrolls QR on next login |
| `POST /api/v1/admin/staff/{employeeId}/unlock` | `staff.unlock` | `{ reason? }` | Clears lockout counter and `locked_until` |
| `GET /api/v1/admin/rbac/permissions` | `rbac.manage` | — | Catalogue grouped by module with `locked` flags |
| `GET /api/v1/admin/rbac/roles` | `rbac.manage` | — | Lists all roles with tier and grant count |
| `GET /api/v1/admin/rbac/roles/{role}` | `rbac.manage` | — | Lists role grants with scopes and locked flags |
| `PUT /api/v1/admin/rbac/roles/{role}/grants` | `rbac.manage` | `{ grants: [{ permission, scope }], reason }` | Updates grants; rejects locked violations with `409 LOCKED_RULE`; audits & notifies |
| `GET/POST /api/v1/admin/staff/{employeeId}/permission-overrides` | `rbac.manage` | `{ permission, allow, scope?, reason, expiresAt? }` | Lists or sets individual staff overrides (`409 LOCKED_RULE` if locked) |
| `DELETE /api/v1/admin/staff/{employeeId}/permission-overrides/{permission}` | `rbac.manage` | `?reason=...` | Removes override, invalidates cache, audits & notifies |
| `GET /api/v1/admin/staff/{employeeId}/effective-permissions` | `rbac.manage` | — | Returns resolved effective permissions + scopes for staff member |
| `POST /api/v1/support/customers/{customerId}/reveal-contact` | `customer.view_contact` (`all`) | `{ reason }` | Returns unmasked customer PII and emits mandatory `audit_log` row |

---

## 3. Razorpay & Admin Sample Endpoints

| Method & Path | Access | Request / Notes | Response / Transition |
|---|---|---|---|
| `POST /api/v1/payments/razorpay/order` | Customer (`order.place`) | `{ orderId: string }` | `{ razorpayOrderId, amountPaise, currency: "INR", keyId }` |
| `POST /api/v1/payments/razorpay/verify` | Customer (`order.place`) | `{ orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature }` | Verifies HMAC-SHA256 signature (`Idempotency-Key`); transitions `order: placed -> confirmed`, `payment: successful` |
| `POST /api/v1/payments/razorpay/webhook` | Razorpay HMAC only | Raw webhook body + `X-Razorpay-Signature` | Deduplicates on `webhook_events.event_id`; updates `payment` & `order` atomically |
| `POST /api/v1/admin/samples/load` | `samples.manage` (non-prod) | `{}` | Replays `S1`–`S5` via checkout→delivery→settlement (`source='sample'`) |
| `POST /api/v1/admin/samples/remove` | `samples.manage` (non-prod) | `{}` | Deletes `source='sample'` rows + restores stock via reverse movements |
| `POST /api/v1/admin/samples/reset-and-load` | `activity.reset` + `samples.manage` | `{}` | Clears all transactional data, restores master stock, loads `S1`–`S5` |

---

## 4. Frontend API Layer → REST Endpoint Mapping

| Frontend Module & Function | Method & Path | Required Permission / Scope | Request / Query Fields | State Transition / Notes |
|---|---|---|---|---|
| `orders.placeOrder` / `checkout.submitCheckout` | `POST /api/v1/checkout` | Customer (`order.place`) | `{ items, pincode, cityId, paymentMethod, upiId?, addressId \| address, slot, gift?, installationSlot? }` (`Idempotency-Key`) | Reserves stock (`SELECT ... FOR UPDATE`), creates `placed`/`confirmed` order + `payment` (paise) |
| `orders.listOrders` | `GET /api/v1/orders` | Customer (`Own`) / Staff (`All`/`WH`) | `?status=&customerId=&limit=&cursor=` | Scoped: customers see own orders only; masks phone for non-Support/Delivery |
| `orders.getOrder` | `GET /api/v1/orders/{id}` | Customer (`Own`) / Staff | — | Returns order; `deliveryCode` returned only to owning `customer_id` |
| `orders.releaseOrder` | `POST /api/v1/orders/{id}/release` | `order.release` | `{ note? }` | `confirmed \| on_hold -> released`; creates picking task |
| `orders.bulkReleaseOrders` | `POST /api/v1/orders/bulk-release` | `order.release` | `{ orderIds: string[] }` | Releases eligible orders; returns `{ released, failed }` |
| `orders.holdOrder` | `POST /api/v1/orders/{id}/hold` | `order.hold` | `{ reason }` | `confirmed -> on_hold` |
| `orders.cancelOrder` | `POST /api/v1/orders/{id}/cancel` | `order.cancel.*` (stage-checked) | `{ reason }` | `-> cancelled`; releases stock; creates prepaid `refund` |
| `inventory.listStock` / `listLowStock` | `GET /api/v1/inventory` | Staff (`WH`/`All`) | `?warehouseId=&lowStock=true` | Returns `stock_levels` with computed `available` |
| `inventory.listMovements` | `GET /api/v1/inventory/movements` | Staff (`WH`/`All`) | `?sku=&limit=` | Returns append-only `stock_movements` |
| `inventory.receiveGoods` | `POST /api/v1/inventory/receive` | `stock.receive` | `{ sku, warehouseId, qty, batchNo?, expiryDate? }` | Increments `on_hand` + `stock_movements` |
| `inventory.listStockAdjustments` | `GET /api/v1/inventory/adjustments` | Staff (`WH`/`All`) | `?status=` | Lists pending/decided adjustments |
| `inventory.requestStockAdjustment` | `POST /api/v1/inventory/adjustments` | `stock.adjust.request` | `{ sku, warehouseId, qtyDelta, reason }` | Creates `pending` adjustment |
| `inventory.decideStockAdjustment` | `POST /api/v1/inventory/adjustments/{id}/decide` | `stock.adjust.approve` | `{ approve: boolean, note? }` | `pending -> approved \| rejected` (+ `on_hand` update) |
| `fulfilment.assignWarehouseStaff` | `POST /api/v1/fulfilment/orders/{id}/assign-staff` | `task.pick.assign` (`WH`) | `{ pickerId, packerId, qcId }` | Assigns picker/packer/QC tasks |
| `fulfilment.confirmHandover` | `POST /api/v1/fulfilment/orders/{id}/handover` | `dispatch.handover` (`WH`) | `{ packageIds: string[], note? }` | `assigned_to_partner -> handed_over`; writes `handover_ledger` |
| `fulfilment.startPicking` / `scanPickLine` / `recordPickWeight` / `reportPickShortage` / `completePicking` | `POST /api/v1/fulfilment/picking/{id}/{start\|scan\|weight\|shortage\|complete}` | `task.pick.complete` (`Asgn`) | Line ID, barcode, qty, `actualWeightGrams`, `serialNo`, reason | `released -> picking -> picked \| exception` |
| `fulfilment.startPacking` / `scanPackItem` / `createPackage` / `assignItemToPackage` / `togglePackageChecklist` / `updatePackageMeta` / `printPackageLabel` / `sendBackPacking` / `completePacking` | `POST /api/v1/fulfilment/packing/{id}/{start\|scan\|packages\|assign-item\|checklist\|package-meta\|print-label\|send-back\|complete}` | `task.pack.complete` (`Asgn`) | Barcode, `packagingType`, `weightKg`, `packageId`, `checkId`, reason | `picked -> packing -> qc_pending \| sent_back` |
| `fulfilment.toggleQcChecklist` / `passQc` / `failQc` / `holdQc` | `POST /api/v1/fulfilment/qc/{id}/{checklist\|pass\|fail\|hold}` | `qc.decide` (`Asgn`) | `checkId`, `serialMap`, reason, `photoUrl?` | `qc_pending -> ready_for_dispatch \| qc_failed \| qc_hold` |
| `fulfilment.resolveWarehouseException` | `POST /api/v1/fulfilment/exceptions/{id}/resolve` | `exception.resolve` | `{ resolutionType, note? }` | Resolves exception & re-queues `picking` / `qc_pending` |
| `delivery.listDeliveryAssignments` | `GET /api/v1/delivery` | Staff (`Asgn`/`All`) | `?partnerId=` | Lists partner assignments |
| `delivery.assignDeliveryPartner` | `POST /api/v1/orders/{id}/assign-partner` | `delivery.assign` | `{ partnerId }` | `ready_for_dispatch -> assigned_to_partner` |
| `delivery.acceptDeliveryAssignment` / `rejectDeliveryAssignment` / `startDelivery` / `verifyDeliveryCodeAndDeliver` / `failDelivery` | `POST /api/v1/delivery/{orderId}/{accept\|reject\|start\|verify-deliver\|fail}` | `delivery.complete` (`Asgn`) | `code`, `cashCollectedPaise`, `photoKey`, `reason` | `handed_over -> out_for_delivery -> delivered \| delivery_failed` |
| `delivery.resolveFailedDelivery` | `POST /api/v1/orders/{id}/failed-delivery-disposition` | `delivery.fail_disposition` | `{ disposition: "reattempt" \| "rto", note? }` | `-> reattempt_scheduled \| returned_to_warehouse` |
| `payments.listPayments` | `GET /api/v1/payments` | `finance.ledger` / `All` | `?status=` | Lists payment records (paise) |
| `cod.listCodCollections` / `listCodDeposits` / `listReconciliationMismatches` | `GET /api/v1/cod/{collections\|deposits\|reconciliation}` | `delivery` (`Own`) / Finance | `?partnerId=` | Lists COD cash collections & deposit batches |
| `cod.submitCodDeposit` | `POST /api/v1/cod/deposits` | `cod.deposit.submit` (`Own`) | `{ orderIds, amountPaise, reference }` (`Idempotency-Key`) | `recorded -> deposit_submitted` |
| `cod.verifyCodDeposit` | `POST /api/v1/cod/deposits/{id}/verify` | `cod.deposit.verify` | `{ mismatchType?, note? }` | `submitted -> verified \| mismatch` |
| `cod.approveCodSettlement` | `POST /api/v1/cod/deposits/{id}/settle` | `cod.settlement.approve` | `{ note? }` | `verified \| mismatch -> settled` |
| `refunds.listRefunds` | `GET /api/v1/refunds` | Finance / Customer (`Own`) | `?status=` | Lists refunds (paise) |
| `refunds.reviewRefund` | `POST /api/v1/refunds/{id}/review` | `refund.prepare` | `{ note? }` | `requested -> under_review` |
| `refunds.approveRefund` / `rejectRefund` / `releaseRefund` | `POST /api/v1/refunds/{id}/{approve\|reject\|release}` | `refund.approve` / `refund.release` | `{ reason? }` (`Idempotency-Key` on release) | `under_review -> approved \| rejected -> successful` |
| `returns.listReturns` | `GET /api/v1/returns` | Support / QC / Customer (`Own`) | `?status=` | Lists returns |
| `returns.requestReturn` | `POST /api/v1/returns` | Customer (`Own`) | `{ orderId, lineIds, reason, evidenceKey? }` | Creates `requested` return within category window |
| `returns.decideReturn` / `assignReturnPickup` | `POST /api/v1/returns/{id}/{decide\|assign-pickup}` | `return.approve` | `{ approve, note?, partnerId? }` | `requested -> approved \| rejected -> pickup_assigned` |
| `returns.collectReturnPickup` / `handoverReturnToWarehouse` | `POST /api/v1/returns/{id}/{collect\|handover}` | `return.pickup` (`Asgn`) | `{ condition? }` | `-> collected -> handed_to_warehouse` |
| `returns.inspectReturn` | `POST /api/v1/returns/{id}/inspect` | `return.inspect` (`WH`) | `{ result: "restock" \| "damaged", note? }` | Restocks/quarantines & creates `refund` |
| `support.listSupportCases` / `lookupCustomerAndOrders` / `createSupportCase` / `replySupportCase` / `routeSupportCase` / `resolveSupportCase` | `GET/POST /api/v1/support/...` | `case.reply` / `customer` (`Own`) | Query `q`, `orderId`, `message`, `internal`, `routedTo` | Emits audit log on `lookup` (unmasked contact view) & staff writes |
| `staff.listStaffDirectory` / `getOpenTaskCountsByStaff` / `updateStaffRole` / `toggleStaffActive` | `GET/PATCH /api/v1/staff/...` | `staff.manage` (reads: `WH`/`All`) | `role`, `active` | Updates staff role/active state & revokes sessions if deactivated |
| `staff.updateCatalogProduct` | `PATCH /api/v1/catalog/products/{id}` | `catalogue.edit` / `price.edit` | `{ name?, description?, pricePaise?, mrpPaise?, active? }` | Updates product/price atomically |
| `settings.getOperationalSettings` / `updateOperationalSettings` | `GET/PATCH /api/v1/settings` | `settings.manage` (GET: Staff) | `{ freeDeliveryThresholdPaise, autoRefundDays, enforce2FA, allowWorkerSelfClaim }` | Updates operational config |
| `settings.resetAllActivityData` | `POST /api/v1/admin/activity/reset` | `activity.reset` (non-prod only) | `{}` | Clears transactional tables & restores starting stock |
| `reports.getDashboardMetrics` / `getReconciliationSummary` | `GET /api/v1/reports/{dashboard\|reconciliation}` | Staff (`All`/`Finance`) | — | Computed server-side via SQL aggregations |

### 4A. Implemented Endpoints (Phases 3–5B)

| Method & Path | Access | Notes |
|---|---|---|
| `GET /api/v1/health` · `GET /api/v1/health/ready` | `public` | Liveness and PostgreSQL/Redis/migration/seed readiness |
| `GET /api/v1/dev/otp-inbox` | `public` (`development` only) | Development-only OTP retrieval; route not mounted in `staging`/`production` |
| `GET /api/v1/admin/rbac/permissions` · `/roles` · `/roles/{role_code}` · `PUT .../grants` | `staff.manage` / `rbac.manage` | RBAC permission matrix inspection & role grant updates (locked rules enforced) |
| `GET/POST/DELETE /api/v1/admin/staff/{employee_id}/permission-overrides*` · `GET .../effective-permissions` · `POST .../reset-secret` · `GET .../sessions` · `POST .../sessions/revoke-all` · `POST .../unlock` | `staff.manage` / `rbac.manage` | Staff overrides, secret reset, session revocation, and lockout unlock |
| `POST /api/v1/support/customers/{customer_id}/reveal-contact` | `case.reply` | Reveals unmasked customer contact to Support with mandatory reason & audit entry |
| `GET /api/v1/catalogue/products` | `public` | Filters (`department`, `category`, `brand`, `minPrice`, `maxPrice`, `inStock`, `q`), sorting, pagination; active products only |
| `GET /api/v1/catalogue/products/{slug}` | `public` | Product detail with images, SKUs, availability, `priceInfo`, return policy, tax rate; `404` if inactive/draft |
| `GET /api/v1/catalogue/categories` · `/brands` · `/offers` | `public` | Category tree, brands, and active offers with server-time countdown |
| `POST/PATCH /api/v1/admin/catalogue/products` · `POST .../skus` · `/categories` · `/brands` | `catalogue.edit` | Catalogue CRUD with unique SKU/barcode validation and `audit_log` |
| `PUT /api/v1/admin/catalogue/skus/{skuCode}/price` | `price.edit` | Effective-dated pricing; returns `202 approval_required` when change exceeds threshold and approval is enabled |
| `GET/POST/PATCH /api/v1/admin/catalogue/offers` | `catalogue.edit` / `price.edit` | Offer CRUD with active-offer conflict detection |
| `GET /api/v1/locations/check` · `/cities` · `/slots` | `public` | Serviceability, COD eligibility with reason, IST cutoff-aware delivery slots |
| `PATCH /api/v1/admin/locations/warehouses/{code}` · `GET .../pincodes` · `POST .../pincodes/bulk-update` · `GET/POST .../slots` · `PUT .../slots/{slot_code}` · `GET/POST .../holidays` · `DELETE .../holidays/{holiday_date}` | `settings.manage` | Single warehouse: Coimbatore DC (`wh-cbe-01`) settings, pincode, delivery slot template, and holiday management (audited). No create-warehouse endpoint; any warehouse parameter other than `wh-cbe-01` returns HTTP `422` (`VALIDATION_ERROR`) and defaults to `wh-cbe-01` when omitted. |
| `GET /api/v1/inventory/availability` | `public` | Public SKU stock badge (`in_stock` / `low_stock` / `out_of_stock`) |
| `GET /api/v1/inventory` · `/low-stock` · `/movements` · `/batches` · `/skus/{skuCode}` | Inventory view perms (`WH`/`All`) | Scoped stock overview, append-only ledger, batch/expiry tracking |
| `POST /api/v1/inventory/receive` · `/adjustments` · `/adjustments/{code}/decide` · `/damaged` · `PATCH .../reorder-level` | `stock.receive` / `stock.adjust.*` | Row-locked updates, no self-approval (`403`), append-only movements & audit |
| `POST /api/v1/pricing/quote` | `public` | Authoritative cart/line pricing, offers, intra-state CGST/SGST (or IGST), and fees in paise |
| `GET /api/v1/admin/settings` · `PUT /api/v1/admin/settings/{key}` | `settings.manage` | Runtime delivery, COD, inventory, and pricing rules (Redis-cached, audited) |
| `GET/POST /api/v1/customer/addresses` · `PATCH/DELETE .../addresses/{id}` · `POST .../default` | `customer` (`own_records`) | Customer address book CRUD with serviceability/COD annotations; `404` on other customers' IDs |
| `GET /api/v1/customer/wishlist` · `POST/DELETE .../wishlist/{productCode}` | `customer` (`own_records`) | Customer wishlist with live pricing and availability |
| `GET /api/v1/cart` · `POST/PATCH/DELETE /api/v1/cart/items` · `DELETE /api/v1/cart` · `POST /api/v1/cart/merge` | `customer` (`own_records`) | Server cart re-priced via `quote_cart()`, line flags (`outOfStock`, `onlyNLeft`, `priceChanged`, `offerExpired`, `maxQtyReached`, `notServiceable`), 50-line cap, no stock reservation |
| `POST /api/v1/checkout` | `customer` + `Idempotency-Key` + CSRF | Single COD/online checkout: re-pricing (`409 PRICE_CHANGED`), serviceability/COD checks, slot booking, atomic `reserve_stock()`, `HM-YYMMDD-NNNN` order + payment + audit, clears cart |
| `GET /api/v1/orders` · `GET /api/v1/orders/{orderCode}` · `POST /api/v1/orders/{orderCode}/cancel` | `customer` (`own_records`) | Customer order list, detail with IST timeline, and pre-release cancellation (`placed`/`confirmed`/`on_hold`) releasing stock & slot capacity |
| `GET /api/v1/orders/staff/search` · `GET /api/v1/orders/staff/{orderCode}` | `audit.view` / `case.reply` / `order.release` | Warehouse-scoped staff order search & detail with masked customer PII |
| `POST /api/v1/payments/{orderCode}/retry` | `customer` (`own_records`) + CSRF | Reuses valid gateway order or creates new attempt while `placed` & before reservation expiry |
| `POST /api/v1/payments/verify` | `customer` (`own_records`) + CSRF | Verifies Razorpay HMAC-SHA256 signature + gateway payment match; confirms order or auto-refunds late payment |
| `POST /api/v1/payments/webhooks/razorpay` | `public` (CSRF-exempt) | Verifies raw-body `X-Razorpay-Signature`, deduplicates by `webhook_events.event_id`, processes capture/fail/refund events |
| `GET /api/v1/operations/orders` · `GET .../orders/{orderCode}` · `POST .../hold` · `.../unhold` · `.../release` · `.../bulk-release` · `.../cancel` · `PATCH .../slot` · `POST .../notes` | `order.release` / `order.hold` / `order.cancel.*` | Operations queue (`releaseEligible=true` excludes unpaid online orders), hold/unhold, paid-or-COD release (`PCK-`), bulk release, stage-checked cancel |
| `GET /api/v1/fulfilment/picking` · `POST .../picking/{taskCode}/assign` · `GET .../picking/my` · `POST .../picking/{taskCode}/{start\|scan\|weight\|shortage\|complete}` | `task.pick.assign` (`WH`) / `task.pick.complete` (`Asgn`) | Warehouse pick assignment, picker barcode/SKU scan, ±10% weight check, shortage (`substitute_similar` / `call_me` / `cancel_item`), `move_reserved_to_picked` |
| `GET /api/v1/fulfilment/packing/my` · `POST .../packing/{taskCode}/{assign\|start\|packages\|complete}` · `GET .../packages/{packageCode}/label` | `task.pick.assign` (`WH`) / `task.pack.complete` (`Asgn`) | Multi-package (`PK-`) packing, JSON labels, `move_picked_to_packed`, credit calculation, `packing -> qc_pending` |
| `GET /api/v1/fulfilment/qc/my` · `POST .../qc/{qcCode}/{assign\|decide}` | `task.pick.assign` (`WH`) / `qc.decide` (`Asgn`) | QC pass/fail (`fail -> packing` reopened; `pass -> ready_for_dispatch` + per-FY `INV-YYNN-NNNNN` + credit refund request) |

---

## 5. Real-Time Updates (SSE Stream)

Replacing browser `BroadcastChannel`, authenticated portals subscribe to **`GET /api/v1/events/stream`** (Server-Sent Events backed by Redis Pub/Sub), scoped to the caller's role, user ID, and warehouse ID:
- **`order.updated`**: `{ orderCode, fromStatus, toStatus, updatedAt }`
- **`task.assigned`**: `{ taskType: "picking" | "packing" | "qc" | "delivery", taskId, orderCode, assignedTo }`
- **`exception.raised`**: `{ exceptionId, orderCode, stage, severity }`
- **`cod.updated`**: `{ depositId, orderIds, status }`
- **`refund.updated`**: `{ refundId, orderCode, status, amountPaise }`
- **`notification.created`**: `{ notificationId, targetRole, targetUser, message, link, at }`


### Delivery & COD Endpoints (Phase 5D)

- `GET /api/v1/delivery/dispatch-queue` (`delivery.assign` or `dispatch.handover`): list `ready_for_dispatch` / `assigned_to_partner` / `reattempt_scheduled` orders with slot, area/pincode, and warehouse filters (`own_warehouse` scoped when caller lacks `delivery.assign` `all`).
- `POST /api/v1/delivery/orders/{order_code}/assign` & `POST /api/v1/delivery/assign/bulk` (`delivery.assign`): assign or bulk-assign `DeliveryAssignment` (`ASG-XXXX`) and move order to `assigned_to_partner`.
- `POST /api/v1/delivery/orders/{order_code}/handover` (`dispatch.handover`, `own_warehouse`): validate all order packages scanned (rejects foreign/missing packages), record `HandoverLedger`, generate 4-digit `DeliveryCode` (HMAC-SHA256 hash + Fernet encrypted), move order to `handed_over`.
- `GET /api/v1/delivery/my`, `GET /api/v1/delivery/{assignment_code}`, `POST /api/v1/delivery/{assignment_code}/accept`, `POST /api/v1/delivery/{assignment_code}/start`, `POST /api/v1/delivery/{assignment_code}/complete`, `POST /api/v1/delivery/{assignment_code}/fail` (`delivery.complete`, `assigned_only`): partner delivery execution; customer contact unmasked only for active deliveries; 5 wrong delivery-code attempts lock delivery (`409 DELIVERY_LOCKED`); COD requires exact `finalPayablePaise` + `cash`/`upi` mode and records `CodCollection` (`recorded`); `complete_sale` decrements `packed` & `on_hand`.
- `POST /api/v1/delivery/{assignment_code}/unlock-code` & `POST /api/v1/delivery/orders/{order_code}/disposition` (`delivery.fail_disposition`): unlock locked delivery code (regenerates code + audit) and disposition failed deliveries (`reattempt` -> `reattempt_scheduled` or `rto` -> `returned_to_warehouse`).
- `POST /api/v1/delivery/orders/{order_code}/rto-receive` (`dispatch.handover`, `own_warehouse`): scan RTO packages, restock good units (`packed -> available`) and move damaged units (`packed -> damaged`), close order as `cancelled`, and create Finance refund request (`auto_release=False`, `refund_source="return"`) for paid online orders.
- `GET /api/v1/cod/my-cash`, `POST /api/v1/cod/deposits` (`cod.deposit.submit`): partner cash-in-hand & deposit submission (`DEP-XXXX`).
- `POST /api/v1/cod/deposits/{deposit_code}/verify` (`cod.deposit.verify`, never `delivery_partner`): mark `verified` or `mismatch`.
- `POST /api/v1/cod/deposits/{deposit_code}/settle` (`cod.settlement.approve`, `finance_manager` only): settle deposit.
- `GET /api/v1/cod/summary` (`cod.deposit.verify` or `cod.settlement.approve`): Finance COD summary.


### Returns, Refunds & Support Endpoints (Phase 5E)

- **Returns:**
  - `GET /api/v1/orders/{order_code}/return-eligibility` (`customer`): per-line return eligibility, window expiry, `complaintOnly` flag.
  - `POST /api/v1/returns` (`customer`): create return request (`RET-XXXX`); `quality_complaint_only` items create a `SupportCase` (`CASE-XXXX`) instead.
  - `GET /api/v1/returns/my`, `GET /api/v1/returns/my/{return_code}`, `POST /api/v1/returns/my/{return_code}/cancel` (`customer`).
  - `GET /api/v1/returns`, `GET /api/v1/returns/{return_code}` (`return.approve` / `return.inspect` / `delivery.assign`).
  - `POST /api/v1/returns/{return_code}/decide` (`return.approve`), `POST /api/v1/returns/{return_code}/assign-pickup` (`delivery.assign` or `return.approve`).
  - `GET /api/v1/returns/pickup/my`, `POST /api/v1/returns/{return_code}/pickup` (`return.pickup`, `assigned_only`), `POST /api/v1/returns/{return_code}/handover-warehouse` (`return.pickup` or `return.inspect`).
  - `POST /api/v1/returns/{return_code}/inspect` (`return.inspect`, `own_warehouse`): enforces beauty-sealed, fashion-tags, and electronics-serial checks; restocks good units (`restock_return`), moves damaged units to `damaged`, and creates a `requested` Finance refund (`refund_source="return"`).
- **Finance Refunds (Two-Step):**
  - `GET /api/v1/refunds` (`refund.prepare` / `refund.approve` / `refund.release`): queue with source/status/method filters & totals.
  - `POST /api/v1/refunds/{refund_code}/prepare` (`refund.prepare`): review & optionally store Fernet-encrypted COD payout UPI/bank detail.
  - `POST /api/v1/refunds/{refund_code}/decide` (`refund.approve`, `finance_manager` only): approve or reject with reason.
  - `POST /api/v1/refunds/{refund_code}/release` (`refund.release`, `finance_manager` only, idempotent): gateway refund for online orders; UTR-required manual payout for COD.
  - `POST /api/v1/refunds/{refund_code}/reveal-payout` (`refund.prepare` or `refund.release`): audited reveal of COD payout details.
- **Help Center & Support Cases:**
  - `GET /api/v1/help/facts` (`public`): read-only store delivery, COD, return-window, payment-window, pincode, and support SLA facts (no personal data).
  - `POST /api/v1/support/cases` (supports `preferredResolution`, `contactPreference`, `itemCodes`; deduplicates open/in_progress/routed cases for the same customer + order + category and returns `duplicate: true`), `GET /api/v1/support/cases/my`, `GET /api/v1/support/cases/my/{case_code}`, `POST /api/v1/support/cases/my/{case_code}/reply`, `POST /api/v1/support/cases/my/{case_code}/resolve` (`customer`, internal notes hidden; 404 for other customers).
  - `GET /api/v1/support/cases`, `GET /api/v1/support/cases/{case_code}`, `POST .../assign`, `POST .../escalate` (`case.reply` / `case.escalate`).
  - `POST .../reply`, `POST .../status`, `POST .../request-refund`, `POST .../request-replacement` (`case.reply`).
- **Finance Reports & Invoices (Phase 5F):**
  - `GET /api/v1/reports/sales` (`report.sales`): daily/summary sales with IST day boundaries (`from`, `to`, `domain`, `format=json|csv`).
  - `GET /api/v1/reports/gst` (`report.gst`): GSTR-1 style HSN + GST rate summary + invoice rows (`from`, `to`, `format=json|csv`).
  - `GET /api/v1/reports/payments` (`report.payments`): payment reconciliation (created/captured/failed/refunded) (`from`, `to`, `format=json|csv`).
  - `GET /api/v1/reports/refunds` (`report.refunds`): refunds grouped by source (`return`, `shortage`, `weight_credit`, `cancellation`, `complaint`, `goodwill`, `late_payment`) and status (`from`, `to`, `format=json|csv`).
  - `GET /api/v1/reports/cod` (`report.cod`): COD collections, deposits, settlements, and pending hand-in (`from`, `to`, `format=json|csv`).
  - `GET /api/v1/orders/{order_code}/invoice` (`customer` own order or `report.sales` / `report.gst` / `order.view`): GST-inclusive invoice breakdown with CGST/SGST split and `INV-...` number.
- **Admin KPIs, Staff, Audit & Customers (Phase 5F):**
  - `GET /api/v1/reports/dashboard` (`report.sales` / `order.view` / `admin.dashboard`): cross-portal KPI summary (orders by status/domain, revenue, low stock, open cases, pending refunds/COD).
  - `GET /api/v1/admin/staff` (`staff.manage`), `POST /api/v1/admin/staff` (`staff.manage`), `PATCH /api/v1/admin/staff/{employee_id}` (`staff.manage`): list, create, update role/warehouse/active status (with locked role protections).
  - `GET /api/v1/admin/audit-logs` (`audit.view`): paginated audit trail with actor/action/resource/date filters and masked PII.
  - `GET /api/v1/admin/customers` (`customer.view`), `GET /api/v1/admin/customers/{customer_code}` (`customer.view`): masked customer directory and order/address summary.
- **Sample Orders & Activity Reset (Phase 5F, Super Admin only; 404 in `APP_ENV=production`):**
  - `POST /api/v1/admin/samples/load` (`samples.manage`): loads S1–S5 through real checkout, payment, pick, pack, QC, dispatch, delivery, COD, return, refund, and support services.
  - `POST /api/v1/admin/samples/remove` (`samples.manage`): removes `source='sample'` activity rows and restores sample stock deltas.
  - `POST /api/v1/admin/samples/reset-activity` (`activity.reset`): clears all transactional/activity tables and resets stock to `seed/master-data.json` `startingInventory`.
  - `POST /api/v1/admin/samples/reset-and-load` (`activity.reset` + `samples.manage`): resets activity and loads S1–S5.
  - `GET /api/v1/admin/samples/verify` (`samples.manage`): runs all 37 sample consistency checks (`passedCount`, `totalCount`, `checks`).
- **Notifications, Preferences, Outbox & Realtime SSE (Phase 7):**
  - `GET /api/v1/notifications/my`, `GET /api/v1/notifications/my/unread-count`, `POST /api/v1/notifications/my/{notification_code}/read`, `POST /api/v1/notifications/my/read-all` (`customer`).
  - `GET /api/v1/notifications/my/preferences`, `PATCH /api/v1/notifications/my/preferences` (`customer`, marketing/reminders default `false`, transactional always on).
  - `GET /api/v1/notifications/staff`, `GET /api/v1/notifications/staff/unread-count`, `POST /api/v1/notifications/staff/{notification_code}/read`, `POST /api/v1/notifications/staff/read-all` (staff, filtered by role + warehouse scope).
  - `GET /api/v1/admin/notifications/outbox` (`audit.view` / `settings.edit`): outbox status counts, recent issues, and `job_runs` health.
  - `POST /api/v1/admin/notifications/outbox/{outbox_id}/retry` (`audit.view` / `settings.edit`): re-queues a `dead`/`failed` outbox message.
  - `GET /api/v1/events/customer` (`customer`), `GET /api/v1/events/staff` (staff, role + warehouse scoped): SSE streams (`text/event-stream`, 25s heartbeat, max 3 streams/session).
  - `GET /api/v1/dev/sms-inbox`, `GET /api/v1/dev/email-outbox` (development only; `404` in production).
- **Security Hardening & Session Revocation (Phase 8):**
  - `POST /api/v1/auth/logout-all` (`require_authenticated_actor`): revokes all active customer or staff sessions and clears auth cookies.
  - Standard security error codes: `429 RATE_LIMITED` (with `Retry-After` header), `413 PAYLOAD_TOO_LARGE` (`> 1 MB`), `403 ORIGIN_MISMATCH`, `403 CSRF_FAILED`, `422` for unknown request fields (`extra="forbid"`).

## Phase 9B-2c & 9C Additions
- **Support Desk (`/api/v1/support/cases`):** Added `GET /counts`, `GET /customers/search`, `GET/POST/DELETE /canned-replies`, `POST /{case_code}/link-return`, `pending_customer` status, and queue search/filter/sort/pagination.
- **Price Approvals (`/api/v1/admin/catalogue/price-approvals`):** `GET /price-approvals` and `POST /price-approvals/{request_code}/decide` (`price.approve`, requester cannot self-approve).
- **Uploads (`/api/v1/uploads`):** `POST /product-image`, `POST /pod`, `POST /support-photo` (magic-byte JPEG/PNG/WEBP validation, EXIF strip, resize + thumbnail); dev local serving via `/api/v1/uploads/product/{filename}` and `/api/v1/uploads/staff/{category}/{filename}`.
- **GST Invoice PDF:** `GET /api/v1/orders/{order_code}/invoice.pdf` (owner or Finance/Admin; 404 for other customers) and `GET /api/v1/reports/invoices.zip` (Finance/Admin bulk export).

## Batch 4: Experience Polish Additions
- **Me Profile & 10-Second Feedback:** `GET/PUT /api/v1/me/profile`, `GET /api/v1/me/feedback/pending`, `POST /api/v1/me/feedback`, `POST /api/v1/uploads/feedback-photo`, `GET /api/v1/products/{slug}/insights` (Redis cached 10 min).
- **Makers, Media & Product Q&A:** `GET /api/v1/makers`, `POST/PATCH/DELETE /api/v1/admin/makers...`, `POST /api/v1/uploads/product-video` (`MP4`/`WebM` <= 25 MB), `GET /api/v1/products/{slug}/media`, `POST/DELETE /api/v1/admin/products/{slug}/media...`, `PATCH /api/v1/admin/products/{slug}/maker`, `GET/POST /api/v1/products/{slug}/questions`, `POST /api/v1/products/{slug}/questions/{id}/helpful`, `PATCH /api/v1/admin/questions/{id}/answer`, `POST /api/v1/support/cases/{case_code}/publish-qa`.
- **Fashion Fit Twin & Quality Flags:** `GET /api/v1/me/fit-twin/{slug}`, `GET /api/v1/admin/catalogue/quality-flags`.
- **Electronics Fit & True Cost:** `GET /api/v1/electronics/use-case-rules`, `PUT /api/v1/admin/electronics/use-case-rules/{use_case}`, `POST /api/v1/electronics/fit`, `GET /api/v1/products/{slug}/ownership`, `GET/PUT /api/v1/admin/ownership-rate`.
- **Beauty Routine Builder:** `GET/PUT /api/v1/me/routine`, `POST /api/v1/me/routine/check-cart`.
- **Freshness Promise:** `POST /api/v1/uploads/grade-photo`, `POST /api/v1/fulfilment/orders/{order_code}/items/{item_id}/grade-photo`, `GET /api/v1/me/orders/{order_code}/freshness`, `POST /api/v1/me/orders/{order_code}/items/{item_id}/freshness-claim`.
- **Rider Arrival Handshake, Guard Pass & Map Pin:** `POST /api/v1/delivery/{order_code}/arrived`, `POST /api/v1/me/orders/{order_code}/arrival-response`, `GET /api/v1/me/orders/{order_code}/guard-pass`, `GET /api/v1/pass/{token}` (`public()`), `PUT /api/v1/me/addresses/{address_id}/pin`.
- **Smart Slot Nudge & COD to UPI:** `POST /api/v1/me/orders/{order_code}/slot-action`, `POST /api/v1/me/orders/{order_code}/pay-online`.
- **Heavy Load & Partner Earnings:** `GET /api/v1/delivery/assignments/{order_code}/load`, `POST /api/v1/delivery/assignments/{order_code}/load-decision`, `GET /api/v1/delivery/partner/earnings`.

## 18. Critical Solutions (Parts 1–6)
- **Subscriptions & Wallet:** `GET/POST /me/subscriptions`, `GET /me/subscriptions/tomorrow`, `GET /me/subscriptions/calendar`, `PUT /me/subscriptions/days/{date}`, `POST/DELETE /me/subscriptions/pauses`, `GET /me/subscriptions/statement?format=pdf`, `GET /me/wallet`, `POST /me/wallet/topups`, `POST /me/wallet/topups/{code}/verify`, `GET /delivery/morning-run`, `GET /admin/subscriptions/overview`, `GET /admin/subscriptions`.
- **Fake COD Protection:** `GET /me/cod-trust`, `POST /me/orders/{code}/confirm-cod`, `POST /me/cod-appeal`, `GET /operations/cod-protection`, `POST /operations/cod-protection/{customerCode}/override`.
- **Transit Damage & Custody:** `GET /me/orders/{code}/custody`, `POST /me/orders/{code}/damage-claim`, `POST /fulfilment/packing/{code}/custody-proof`, `POST /delivery/{code}/pickup-proof`, `POST /delivery/{code}/open-box`, `GET /support/orders/{code}/custody`, `GET /support/damage-cases`, `POST /support/damage-cases/{code}/decide`, `GET/POST /inventory/serials`.
- **Warranty & Brand Claims:** `GET /me/warranties`, `POST /me/warranties/{code}/claims`, `GET /me/claims/{code}/pack.pdf`, `GET/PATCH /support/warranty-claims*`, `GET/POST /admin/warranty-templates`.
- **Phone Exchange:** `GET /exchange/rate-cards`, `POST/GET /me/exchange/quotes*`, `POST /me/exchange/quotes/{code}/decide`, `GET /me/exchange/receipts/{code}.pdf`, `POST /delivery/{code}/exchange/inspect`, `POST /delivery/{code}/exchange/handover`, `GET /admin/exchange/log`, `POST /admin/exchange/rate-cards`.
- **Restricted Goods & Split Shipments:** `GET /me/orders/{code}/shipments`, `POST /operations/shipments/{code}/assign`, `GET/POST /admin/courier-rules`.

## 19. Round 2 Solutions (Parts 1–3) — see `ROUND2_SOLUTIONS.md` for rules and edge cases
All under `/api/v1`. Mutations need CSRF; money or stock changes need `Idempotency-Key`.
- **Edit order / add to delivery:** `POST /me/orders/{code}/edit-preview`, `POST /me/orders/{code}/edit`, `POST /me/orders/{code}/edit/verify-payment`, `GET /me/orders/{code}/changes`, `GET /me/open-orders/eligible`, `POST /me/orders/{code}/add-items/preview`, `POST /me/orders/{code}/add-items`.
- **Live substitution:** `PUT /me/orders/{code}/substitution-prefs`, `GET /me/substitutions/active`, `POST /me/substitutions/{id}/decide`, `POST /me/substitutions/{id}/verify-payment`, `POST /fulfilment/pick-lines/{id}/short`, `POST /fulfilment/pick-lines/{id}/offer-substitution`, `GET /fulfilment/substitution-requests/{id}`, `GET /admin/substitutions`, `POST /admin/substitutions/{id}/decide`, `GET/PATCH /admin/ops-call-tasks`.
- **Returns v2:** `GET /me/orders/{code}/returns/eligibility`, `POST /me/orders/{code}/returns`, `GET /me/returns`, `GET /me/returns/{id}`, `GET /me/returns/{id}/pickup-code`, `POST /me/returns/{id}/handover-confirm`, `GET /me/returns/{id}/receipt.pdf`, `POST /me/returns/{id}/cancel`, `POST /me/returns/{id}/qc-choice`, `GET /delivery/returns/mine`, `POST /delivery/returns/scan`, `POST /delivery/returns/{id}/check`, `/handover-otp`, `/exchange-handover`, `/complete`, `GET /warehouse/returns/qc-queue`, `POST /warehouse/returns/{id}/qc`, `GET /support/returns-v2[/{id}]`, `POST /support/returns/{id}/partial-refund`.
- **Return policies:** `GET/POST /admin/return-policies`, `GET/POST /admin/return-policies/{id}/versions`. Checkout carries `returnRules` and `returnRulesAck`.
- **Accessory fit:** `GET /device-models`, `GET /products/{slug}/compatibility`, `GET /products/{slug}/compatible-models`, `POST /products/{slug}/compat-requests`, `GET/POST /me/fit-devices`, `PATCH/DELETE /me/fit-devices/{id}`, `GET /catalogue/products?device=&fitsDevice=`, checkout `compatAck`, `GET/POST/PATCH /admin/device-models`, `POST /admin/device-models/import`, `GET/PUT /admin/compatibility`, `POST /admin/compatibility/import`, `PUT /admin/compatibility/accessory-type`, `GET /admin/compatibility/settings`, `GET /admin/compat-requests`.
- **Phone orders ("Order on call"):** `GET /phone-orders/public-info`, `POST /phone-orders/customers/lookup`, `POST /phone-orders/customers`, `POST /phone-orders/customers/{id}/reveal`, `GET /phone-orders/products/search`, `POST /phone-orders/sessions`, `POST /phone-orders/sessions/{code}/same-as-last`, `PATCH /phone-orders/sessions/{code}`, `POST /phone-orders/sessions/{code}/send-otp`, `POST /phone-orders/sessions/{code}/verify-otp`, `GET /phone-orders/mine`, `GET /phone-orders/{orderCode}`, `POST /phone-orders/{orderCode}/payment-link/resend`, `POST /phone-orders/{orderCode}/switch-to-cod`, `POST /phone-orders/{orderCode}/cancel`, `GET /pay/{token}`, `POST /pay/{token}/start`, `POST /pay/{token}/verify`, `GET /admin/phone-orders`, `GET /admin/phone-orders/report`. (See `docs/PHONE_ORDERS.md`.)

## 20. Round 3A (Bank Transfer · Offer Caps/Reorder · B2B Quotes) — see `ROUND3A.md`
- **Bank Transfer & Matching:** `GET /me/orders/{code}/bank-transfer`, `POST /me/orders/{code}/bank-transfer/utr`, `POST/GET /finance/bank-statements`, `GET /finance/bank-lines`, `GET /finance/bank-expectations`, `POST /finance/bank-lines/{id}/confirm|manual-match|ignore`, `POST /finance/bank-matches/{id}/approve|reject`, `GET /finance/bank-reconciliation`.
- **Offer Caps, Honest Promise & Reorder:** `GET /catalogue/delivery-promise`, `POST /admin/offers/forecast`, `GET /inventory/reorder-suggestions`, `POST /inventory/reorder-suggestions/{id}/mark-ordered|dismiss`.
- **Business (B2B) Accounts & Quotes:** `POST/PATCH/GET /me/business-account`, `POST/GET /me/quotes`, `GET /me/quotes/{code}`, `POST /me/quotes/{code}/accept|decline|reorder`, `GET /b2b/applications`, `POST /b2b/applications/{id}/approve|reject|suspend`, `GET /b2b/quotes`, `PUT /b2b/quotes/{code}/price`, `POST /b2b/quotes/{code}/send|cancel`.

## 21. Beauty Upgrades (Try-On · Genuine Proof · Heat-Safe Delivery · Routine Coach) — see `BEAUTY_UPGRADES.md`
- **Virtual Try-On:** `GET /beauty/try-on/config`, `GET /beauty/try-on/catalog`, `GET /admin/beauty/try-on/incomplete`, `POST /admin/beauty/try-on/bulk-toggle`. (Client-only camera/selfie processing; zero image network uploads.)
- **Genuine Proof:** `GET /seals/{code}/verify`, `GET /products/{slug}/provenance`, `GET /me/orders/{code}/items/{item_id}/provenance`, `POST /me/orders/{code}/items/{item_id}/authenticity-claims`, `GET /me/authenticity-claims`, `POST /fulfilment/packages/{pkg_id}/seals/{print|{code}/apply|{code}/reprint}`, `GET /authenticity-claims`, `POST /authenticity-claims/{claim_id}/{status|decide}`, `POST /admin/batches/{batch_id}/{hold|release}`.
- **Heat-Safe Delivery:** `GET /delivery/heat-status`, `GET /delivery/consent-texts/{key}`, `POST /me/orders/{code}/drop-preference`, `POST /fulfilment/packages/{pkg_id}/heat-pouch`, `POST /delivery/orders/{code}/{heat-box-open|left-at-door|door-refusal|return-to-warehouse}`, `GET /ops/heat-board`, `PUT /admin/heat/override`, `PUT /admin/consent-texts/{key}`.
- **Routine Coach:** `GET /me/routine/preview`, `PATCH /me/routine/items/{item_id}`, `POST /me/routine/items/{item_id}/checkin`, `GET/PUT /admin/beauty/routine-rules`, `GET/PUT /admin/beauty/intro-plans`.

