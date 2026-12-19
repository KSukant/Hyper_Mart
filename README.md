# HyperMart — customer website (frontend)

Vite + React 19 + React Router v7 + Tailwind CSS + framer-motion. All data comes from `src/mocks` (built from `seed/`), so it runs with no backend.

## Run it

```bash
npm install
npm run dev                  # http://localhost:3000 (Vite dev server)
npm run build                # tsc --noEmit && vite build -> dist/
npm run preview              # serve production build on http://localhost:3000
npm run start:fast           # build + preview to judge real production speed
npm run typecheck
npm run validate:mocks
```

Vite serves instant ESM modules in `dev` without route-by-route Next.js server compilation. To test the production bundle directly, run `npm run start:fast` and open http://localhost:3000. In `vite.config.ts`, a commented `/api` → `http://localhost:8000` proxy placeholder is ready for the upcoming FastAPI backend (checkout validation currently runs locally via `src/lib/api/checkout.ts`).

Images: `npm run images:optimize` (re)creates the WebP versions of the large photos in `public/` (see `scripts/optimize-images.mjs`). Images render as native HTML `<img>` elements with `loading="lazy"` / `decoding="async"` (and `loading="eager"` on priority above-the-fold hero images).

Node 18.18+ (20 recommended).

## Pages

| Route | Scroll | What's there |
|---|---|---|
| `/` | one section per screen | Hero with delivery-scooter animation, departments, deals ending soon, trending, rewards + subscriptions, footer |
| `/category` | snap | All four departments |
| `/category/food` · `fashion` · `electronics` · `beauty` | snap | Department intro (search, sub-categories, promises) → shop section (filters, product row, side panel) |
| `/deals` | snap | Deal of the day with countdown, ending soon |
| `/new-arrivals` | snap | All new items, then one screen per department |
| `/offers` | snap | Member prices, near-expiry, clearance |
| `/search?q=` | normal | Filters, sort, grid |
| `/product/[slug]` | normal | Department-specific panels (grade & weight, size chart & fit, shades & ingredients, specs & home-fit check) |
| `/cart`, `/checkout` | normal | Shipments grouped by delivery date, slots, COD rules, UPI demo |
| `/orders`, `/orders/[id]` | normal | Tracking, cancel, return/report, substitution demo |
| `/account` | normal | OTP sign-in (demo) and account hub |
| `/help` | normal | FAQ from the delivery/COD rules |

Other footer links open a "coming soon" page.

## Demo data

- Default pincode **641004 (Coimbatore)**. Try 682024 (Kochi), Chennai and Bengaluru pincodes from the location picker.
- Sign in: **+91 98400 00001** (Priya, member) or **+91 98950 00002** (Arjun). OTP is **123456**.
- UPI: any `name@bank` succeeds; `fail@upi` fails, `pending@upi` stays pending for a few seconds.
- On an order page, **Simulate next status** moves it along; **Simulate unavailable** shows the substitution choice.

## Adding real photos and the logo

Images are optional — every product has a drawn illustration until a photo exists.

1. Put product photos at `public/products/<department>/<slug>-1.jpg` (also `.webp`/`.png`), e.g. `public/products/food/fresh-tomatoes-1.jpg`. Slugs are in `src/mocks/products/*.ts`.
2. Put the logo at `public/logo/hypermart-logo.webp` (or `.png` / `.svg`).
3. Run `npm run photos` (it also runs automatically before `dev` and `build`).

## Design rules (see DESIGN.md / PROJECT.md)

- Colours are CSS variables in `src/globals.css`, mapped in `tailwind.config.ts`. Lime (`accent`) always takes dark text.
- Snap pages use `SnapPage` / `SnapSection` (`src/components/sections/Snap.tsx`). Each section is at least one screen tall; content is sized to fit at 1920×1080 down to 360×740. The `short:` / `tiny:` / `phone-short:` Tailwind variants handle short laptop and phone screens. Snapping turns off below 600 px height.
- Prices, delivery fees and COD rules live in `src/lib/pricing.ts` and `src/lib/delivery.ts` — screens never calculate money themselves.

## Staff portals (demo login)

Each portal has its own sign-in page and its own session: signing in to one does not
sign you in to another. Every PIN is **1234** (`STAFF_PIN` in `src/lib/staff.ts`).
Open `/login` to choose a portal; each login page lists its demo accounts, and clicking
one fills the form.

| Employee ID | Name | Role | Login page | Lands on |
|---|---|---|---|---|
| ADM-001 | Dev Kumar | Super Admin | `/login/admin` | `/admin` |
| ADM-002 | Meera Iyer | Catalogue Manager | `/login/admin` | `/admin` |
| SUP-101 | Ananya Rao | Support Lead | `/login/support` | `/portal/support` |
| SUP-102 | Rahul Menon | Support Agent | `/login/support` | `/portal/support` |
| FIN-201 | Kavya Nair | Finance Manager | `/login/finance` | `/portal/payment-ledger` |
| FIN-202 | Sanjay Pillai | Finance Executive | `/login/finance` | `/portal/payment-ledger` |
| OPS-301 | Priya Subramanian | Operations Manager | `/login/operations` | `/portal` |
| WH-401 | Arjun Mehta | Warehouse Manager | `/login/warehouse` | `/warehouse/dashboard` |
| WH-411 | Kiran Patel | Picker | `/login/warehouse` | `/warehouse/worker` |
| WH-421 | Suresh Babu | Packer | `/login/warehouse` | `/warehouse/worker` |
| WH-431 | Faisal Khan | Quality Checker | `/login/warehouse` | `/warehouse/worker` |
| WH-441 | Revathi Krishnan | Inventory Officer | `/login/warehouse` | `/warehouse/worker` |
| DL-501 | Manoj Kumar | Delivery Partner | `/login/delivery` | `/delivery-partner/dashboard` |

Where things live:

- `src/lib/staff.ts`: accounts, roles, permissions and the `canOpen(role, path)` page rules.
- `src/store/staffSession.ts`: one session per portal (localStorage, synced across tabs).
- `src/components/hub/StaffGate.tsx`: guards every portal layout.
- `src/store/hub.ts`: the shared order pipeline. Every staff action checks permission
  and writes the audit log.

**Order flow:** place an order in the shop, then Operations releases it on `/portal`.
The Warehouse Manager assigns staff on `/warehouse/dashboard`, and the Picker, Packer and
QC each work it on `/warehouse/worker`. The Manager hands it over, the Delivery partner
marks it delivered on `/delivery-partner/dashboard`, and the customer's `/orders/[id]`
then shows "Delivered". Admins can change roles, switch accounts off and reset demo data
on `/admin/users`.

## Running in API mode (`VITE_DATA_SOURCE=api`)

1. Start PostgreSQL & Redis: `npm.cmd run backend:db`
2. Start the FastAPI backend: `npm.cmd run backend:dev` (port `8000`)
3. Start the ARQ background worker: `npm.cmd run backend:worker`
4. Start Vite in API mode (PowerShell):
   ```powershell
   $env:VITE_DATA_SOURCE="api"; npm.cmd run dev
   ```
5. **Reading the dev OTP (never shown in the UI):**
   `Invoke-RestMethod "http://127.0.0.1:8000/api/v1/dev/otp-inbox?phone=9876543210"`
6. **Running API-mode E2E tests against `hypermart_e2e`:**
   ```powershell
   npm.cmd run e2e:db:reset
   npm.cmd run backend:e2e
   # In a second terminal:
   $env:VITE_DATA_SOURCE="api"; npx.cmd playwright test tests/e2e/api-customer.spec.ts
   ```

## Demo mode vs Real mode

- **Demo mode (with sample orders):** keep seeded customers (`cu-001`..`cu-005`) and load the 5 sample orders from Admin Settings or `npm.cmd run backend:seed`.
- **Real mode (clean database, per-staff credentials):**
  ```powershell
  npm.cmd run backend:db:reset-real -- --yes
  ```
  This clears all sample/activity rows and dev customers (preserving master catalogue, pincodes, slots, roles, and staff), issues a random temporary password/PIN for every staff member with `mustChangeSecret=true`, and writes them to the git-ignored `DEV_LOGINS.md`. Tier 1 staff (`ADM-001`, `FIN-201`, `FIN-202`) set up Google Authenticator via the in-browser QR code on first login.
- **Re-issue staff credentials only:** `npm.cmd run backend:staff:issue-credentials`

## Switching on live SMS, Email, and Razorpay Test Mode

- **Razorpay Test Mode:** set `PAYMENT_MODE=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in `backend/.env`, then restart `backend:dev` and `backend:worker`. Expose webhooks locally with `ngrok http 8000` (dev-only `/api/v1/dev/*` and `/api/v1/admin/samples/*` routes automatically return `404` for non-local `Host` / `X-Forwarded-Host` headers).
- **SMS (MSG91):** fill `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `MSG91_SENDER_ID` (and optional `MSG91_DLT_TE_ID` / `MSG91_DLT_PE_ID`) in `backend/.env`, then switch `OTP_DELIVERY_MODE=msg91`.
- **Email (Resend):** fill `RESEND_API_KEY` and `RESEND_FROM_EMAIL` in `backend/.env`, then switch `EMAIL_DELIVERY_MODE=resend`.
