# HyperMart architecture

One Next.js app holds the customer shop and six staff portals. The entry page `/` lets you pick a portal. There's no backend yet. All portals share one client-side data store, the **hub** (`src/store/hub.ts`), saved in the browser's localStorage and synced between open tabs. An order placed in the shop moves through Operations, the Warehouse and Delivery and back to the customer, in the same browser. Pages not yet moved to the hub still read mock data from `src/mocks`.

## Sign-in and roles (demo)

Each staff portal has its own sign-in page at `/login/<portal>`, and you can be signed in to several portals at once (`src/store/staffSession.ts`). The gateway cards on `/` open these pages. Every account's PIN is **1234**; the login page lists the demo accounts. The staff directory, roles and permissions are in `src/lib/staff.ts`, and `StaffGate` (`src/components/hub/StaffGate.tsx`) protects each portal and each role's pages.

| Portal | Login | Employee ID and role |
|---|---|---|
| Admin | `/login/admin` | ADM-001 Super Admin · ADM-002 Catalogue Manager |
| Support | `/login/support` | SUP-101 Support Lead · SUP-102 Support Agent |
| Finance | `/login/finance` | FIN-201 Finance Manager · FIN-202 Finance Executive |
| Operations | `/login/operations` | OPS-301 Operations Manager |
| Warehouse | `/login/warehouse` | WH-401 Warehouse Manager · WH-411, WH-412 Picker · WH-421, WH-422 Packer · WH-431 Quality Checker · WH-441 Inventory Officer |
| Delivery | `/login/delivery` | DL-501, DL-502 Delivery Partner |

Rules the hub enforces (an action by the wrong role is refused):

- Only the Super Admin changes roles or switches accounts off (`/admin/users`). Changes apply at once, even to people already signed in.
- The warehouse manager runs every `/warehouse/*` page. Pickers, packers, quality checkers and inventory officers open only `/warehouse/worker`, one workspace that shows the tools for their role.
- Workers can act only on tasks the manager assigned to them.
- Only the Finance Manager releases refunds; the Finance Executive can view them.

## How an order moves

| Step | Who | Where |
|---|---|---|
| 1. Place order | Customer | `/checkout` |
| 2. Release to warehouse | Operations | `/portal/orders` |
| 3. Assign picker, packer, QC | Warehouse manager | `/warehouse/fulfilment` |
| 4. Pick (scan items, tote) | Picker | `/warehouse/worker` |
| 5. Pack and label | Packer | `/warehouse/worker` |
| 6. Pass, or send back with a note | Quality checker | `/warehouse/worker` |
| 7. Hand to a delivery partner | Warehouse manager | `/warehouse/courier` |
| 8. Deliver with the customer's code, collect COD | Delivery partner | `/delivery-partner/tasks/[id]` |
| 9. Deposit COD, then settle | Delivery partner, then Finance | `/delivery-partner/cod-collection`, `/portal/cod-settlement` |

The customer sees each step on `/orders/[id]`, including the 4-digit delivery code to give the partner.

**Returns.** The customer requests a return (`/orders/[id]`). Support approves it and books a pickup (`/portal/returns-refunds`). The delivery partner collects it (`/delivery-partner/returns`). A quality checker or the manager inspects it (`/warehouse/worker`, `/warehouse/returns/inspect-approve`); a pass restocks the item and creates the refund. The Finance Manager releases it (`/portal/refund-processing`) and the customer sees "Refunded". Operations follows the pipeline on `/portal/returns`.

**Stock.** Orders, cancellations, passed returns and the inventory officer's adjustments change stock in the hub, and the shop shows the same numbers.

**Audit.** Every action is logged with who did it. Admin (`/admin/audit`), the shared `/portal/audit-history` and the warehouse audit log read the same log.

Admin → Users has **Reset demo data** to start the walk-through again.

## Portals and what each one owns

Each job has one owner. Other portals can see the work but don't repeat the action.

| Portal | Home after sign-in | Shell | Owns |
|---|---|---|---|
| Customer | `/shop` | `AppShell` | Shopping, cart, checkout, orders, return requests, account |
| Admin | `/admin` | `AdminShell` | Catalogue, product approvals, brands, promotions, staff accounts and roles, platform settings and business rules, audit log, business reports |
| Support | `/portal/support` | `PortalShell` | Customer cases, live desk, Customer 360, complaints, return approval and pickup booking, warranty and repairs, escalations, agent roster and SLA |
| Finance | `/portal/payment-ledger` | `PortalShell` | Payment ledger, **refund release**, COD settlement, payment exceptions, reconciliation and settlement reports |
| Operations | `/portal` | `PortalShell` | Releasing orders; cross-warehouse oversight of orders, fulfilment and dispatch, purchase orders, inventory and stock alerts, warehouse exceptions, the returns pipeline |
| Warehouse | `/warehouse/dashboard` (manager), `/warehouse/worker` (floor staff) | `WarehouseManagerShell` | One site: fulfilment board and staff assignment, team, inventory and adjustments, QC queue, return inspection, courier handover, exceptions, capacity, reports |
| Delivery Partner | `/delivery-partner/dashboard` | `DeliveryPartnerShell` | Route, delivery tasks with code check, failed attempts, COD collection, return pickups |

## Enterprise portal routing

`src/services/portalGuard.ts` lists which `/portal/*` routes belong to Support, Finance or Operations. `PortalShell` sets the active portal from the page address, so deep links, bookmarks and refreshes open the right portal and sidebar and ask for that portal's sign-in. Shared routes are listed in `SHARED_PORTAL_ROUTES`.

## Customer site

| Route | What's there |
|---|---|
| `/shop` | Home: hero, departments, deals, trending, rewards |
| `/category/food` · `fashion` · `electronics` · `beauty` | Department stores, each with its own layout |
| `/deals`, `/offers`, `/new-arrivals` | Deals with countdowns, member prices and clearance, new items |
| `/search?q=` | Filters, sort, grid |
| `/product/[slug]` | Department-specific product page |
| `/cart`, `/checkout` | Shipments by delivery date, slots, COD rules, UPI demo |
| `/orders`, `/orders/[id]` | Tracking, cancel, return or report a problem, buy again |
| `/account` | Sign-in (OTP demo) and account hub |
| `/account/addresses` · `subscriptions` · `rewards` · `fit-profile` · `beauty-routine` · `devices` · `wishlist` | Account sections built from the customer's saved data |
| `/help`, `/help/delivery` · `invoice` · `contact` | Help pages |
| `/legal/returns` · `terms` · `privacy` · `grievance` | Policies; the return policy is built from the return rules in `src/mocks/catalog.ts` |
| `/bulk` | Business order enquiry form |
| `/services/electronics` · `exchange` · `repair` · `installation` · `refurbished` | Electronics services |

Help and legal text lives in `src/lib/infoPages.ts` and uses the business rules in `src/mocks/rules.ts`, so a rule change updates every page.

## Product photos

Each product's photos live in `public/products/<slug>/<n>.jpg` next to a `credits.json` with the source and licence (`public/CREDITS.md` lists them all). `npm run photos` rebuilds `src/lib/photo-manifest.ts`, and `src/mocks/products/index.ts` drops any image path whose file doesn't exist. A product without a correct photo has `"photoPending": true` in its `credits.json` and shows "Photo coming soon"; `npm run check:images` lists them.

## Known gaps

- The hub lives in one browser. Two people on two computers don't see each other's changes until a backend replaces `src/store/hub.ts` (the screens only call its actions, so they won't need to change).
- Live on the hub: sign-in, every order and return step above, stock adjustments, COD, refunds, audit, staff roles, the warehouse dashboard, fulfilment board, team, QC queue, courier handover, Ops orders and dashboard strip, Support returns, Finance refunds and COD, all Delivery pages, and the live strips (`src/components/hub/LiveStrips.tsx`) at the top of the Support, Finance ledger, Admin and Warehouse inventory dashboards. Still mock data (the charts and tables below those strips): analytics and report pages (capacity, exceptions, performance, reconciliation, ledger, customer care, complaints, warranty, admin catalogue and reports).
