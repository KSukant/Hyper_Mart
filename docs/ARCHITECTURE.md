# HyperMart architecture

One Next.js app holds the customer shop and six staff portals. The entry page `/` lets you pick a portal. There's no backend yet: every screen reads mock data from `src/mocks` and keeps changes in Zustand stores (`src/store`).

## Portals and what each one owns

Each job has one owner. Other portals can see the work but don't repeat the action.

| Portal | Entry | Shell | Owns |
|---|---|---|---|
| Customer | `/shop` | `AppShell` | Shopping, cart, checkout, orders, returns requests, account |
| Admin | `/admin` (sign-in required) | `AdminShell` | Catalogue, product approvals, brands, promotions, users and roles, platform settings and business rules, platform audit log, business reports |
| Support | `/portal/support` | `PortalShell` | Customer cases, live desk, Customer 360, complaints, return approval, warranty and repairs, escalations, agent roster and SLA |
| Finance | `/portal/payment-ledger` | `PortalShell` | Payment ledger, **refund release**, COD settlement, payment exceptions, reconciliation and settlement reports |
| Operations | `/portal` | `PortalShell` | Cross-warehouse oversight: order and delivery stream, fulfilment and dispatch control, purchase orders, inventory and stock alerts across hubs, warehouse exceptions, returns movement |
| Warehouse | `/warehouse/dashboard` (sign-in required) | `WarehouseManagerShell` / `WarehouseWorkerShell` | One site's floor: staff assignments, inventory and stock take, picking and packing, quality checks, return inspection, exceptions, courier handover, capacity, warehouse reports |
| Delivery Partner | `/delivery-partner/dashboard` | delivery layout | Route, tasks, proof of delivery, COD collection, pickups for returns, delivery exceptions |

### Hand-offs between portals

- **Returns and refunds.** The customer asks for a return. Support approves it (`/portal/returns-refunds`), the Warehouse inspects the item (`/warehouse/returns/inspect-approve`), Operations tracks the movement (`/portal/returns`), and only Finance releases money (`/portal/refund-processing`). Buttons in the other portals say "Send to Finance" or "Pass for Refund"; none of them pays out.
- **Cash on delivery.** The Delivery Partner collects the cash; Finance settles it.
- **Audit history.** `/portal/audit-history` is one page shared by Support, Finance and Operations; it takes the portal you came from. The Admin audit log (`/admin/audit`) covers platform changes; the Warehouse audit log covers floor events.

## Enterprise portal routing

`src/services/portalGuard.ts` lists which `/portal/*` routes belong to Support, Finance or Operations. `PortalShell` sets the active portal from the page address, so deep links, bookmarks and refreshes open the right portal and sidebar. Shared routes are listed in `SHARED_PORTAL_ROUTES`.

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

- Each portal still has its own mock data (`adminData`, `portalData`, `warehouseData`, `deliveryData`), so order numbers differ between portals and an order placed in the shop doesn't appear in any portal yet. Joining them needs one shared orders source.
- The Delivery Partner portal has no sign-in.
