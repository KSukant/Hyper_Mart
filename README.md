# HyperMart — Full-Stack Retail Platform

React 19 + TypeScript + Vite + React Router v7 frontend backed by Python 3.12+ FastAPI + PostgreSQL 16 + Redis 7 (`backend/`).

The frontend is **API-only**: it always talks to the FastAPI backend (`src/lib/api/http.ts`). There is no local or demo data mode, and the old `VITE_DATA_SOURCE` setting no longer exists.

## One-command local start (Windows PowerShell)

1. Start **Docker Desktop**.
2. Run:

```powershell
npm.cmd run dev:all
```

This starts PostgreSQL + Redis, applies Alembic migrations, and runs the FastAPI API (`http://127.0.0.1:8000`), ARQ background worker, and Vite frontend (`http://localhost:3000`).

## Demo vs Real Mode

- **Demo / Dev mode (`APP_ENV=development`):**
  - Customer phone OTPs go to the dev inbox (`/api/v1/dev/otp-inbox`) unless `OTP_DELIVERY_MODE=msg91` or email OTP (`EMAIL_DELIVERY_MODE=smtp`) is configured.
  - Payments run in `PAYMENT_MODE=mock` unless Razorpay test/live keys are set.
  - Sample orders (`HM-261209-0001` … `HM-261214-0001`) can be loaded/reset via Admin Settings or `npm.cmd run backend:seed:verify-samples`.
- **Real / Production mode (`APP_ENV=production`):**
  - Dev-only routes (`/api/v1/dev/*`, `/api/v1/admin/samples/*`) are disabled.
  - Set `SENTRY_DSN` for PII-scrubbed error reporting and `S3_BUCKET` for object storage.

## Fresh Database Setup (new developer)

1. Start **Docker Desktop** and bring up PostgreSQL + Redis:
   ```powershell
   npm.cmd run backend:db
   ```
2. Copy `backend/.env.example` to `backend/.env` and set required dev keys (`SESSION_SECRET`, `OTP_HMAC_SECRET`, `TOTP_ENCRYPTION_KEY`, `DEV_STAFF_PASSWORD`, `DEV_STAFF_PIN`).
3. Create the Python venv (`backend/.venv`) and install `backend/` dependencies, then run migrations & master-data seeding:
   ```powershell
   npm.cmd run backend:migrate
   npm.cmd run backend:seed
   npm.cmd run backend:seed:dev-auth
   npm.cmd run backend:seed:verify
   ```
4. Start everything:
   ```powershell
   npm.cmd run dev:all
   ```
   (Optional: load the 5 sample orders from Admin → Settings → *Load sample orders*.)

## Useful Commands

```powershell
npm.cmd run build                        # tsc --noEmit && vite build -> dist/
npm.cmd run backend:test                 # Run backend pytest suite (hypermart_test)
npm.cmd run backend:seed:verify-permissions
npm.cmd run backend:verify-access        # Verify all 14 roles × endpoints on hypermart_test
npm.cmd run backend:security             # bandit + pip-audit
npm.cmd run db:backup -- hypermart       # Backup DB to backups/
node scripts/publish-snapshot.mjs --dry-run  # Build exclusion report, secrets scan & size check
node scripts/publish-snapshot.mjs            # Publish clean snapshot to RhodnetAI/Sukant-works/HyperMart
```

## Publishing a Clean Snapshot

`scripts/publish-snapshot.mjs` builds a clean snapshot from `git ls-files` (excluding unused `public/` media, videos, `backups/`, `*.dump`, `*.sql`, `*.egg-info/`, `tsconfig.tsbuildinfo`, root `FOOD_GROCERY_*.md`, `scripts/*.png`, `.env*` except `.env.example`, `DEV_LOGINS.md`, `*.pem`/`*.key`, and build/upload folders), writes the exclusion report to `docs/reports/publish-excluded.md`, scans all included files for secrets, verifies every file is under 50 MB, and pushes the snapshot to `https://github.com/RhodnetAI/Sukant-works` (`HyperMart/` on `main`, no force-push). Pass `--dry-run` to preview exclusions, sizes, and secret checks without cloning or pushing, and `--tag <name>` to customize the commit tag label.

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

- Default pincode **641004 (Coimbatore)**. Coimbatore-only delivery (single warehouse `wh-cbe-01`).
- Customer sign-in: enter phone/email; in `development` mode, phone OTPs go to `/api/v1/dev/otp-inbox?phone=...` and email OTPs go via SMTP (or dev outbox).

## Adding real photos and the logo

Images are optional — every product has a drawn illustration until a photo exists.

1. Put product photos at `public/products/<department>/<slug>-1.jpg` (also `.webp`/`.png`), e.g. `public/products/food/fresh-tomatoes-1.jpg`. Slugs are in `src/mocks/products/*.ts`.
2. Put the logo at `public/logo/hypermart-logo.webp` (or `.png` / `.svg`).
3. Run `npm run photos` (it also runs automatically before `dev` and `build`).

## Design rules (see DESIGN.md / PROJECT.md)

- Colours are CSS variables in `src/globals.css`, mapped in `tailwind.config.ts`. Lime (`accent`) always takes dark text.
- Snap pages use `SnapPage` / `SnapSection` (`src/components/sections/Snap.tsx`). Each section is at least one screen tall; content is sized to fit at 1920×1080 down to 360×740. The `short:` / `tiny:` / `phone-short:` Tailwind variants handle short laptop and phone screens. Snapping turns off below 600 px height.
- Prices, delivery fees and COD rules live in `src/lib/pricing.ts` and `src/lib/delivery.ts` — screens never calculate money themselves.

## Staff portals

Each portal has its own sign-in page and its own session: signing in to one does not
sign you in to another. Open `/login` to choose a portal. Staff sign in with credentials
from the backend: see "Demo mode vs Real mode" below for issuing them (they are written to
the git-ignored `DEV_LOGINS.md`; never commit that file). A fresh dev database seeded with
`backend:seed:dev-auth` instead uses the `DEV_STAFF_PASSWORD` and `DEV_STAFF_PIN` values from
`backend/.env`. The staff below are the seeded accounts (IDs and roles only; credentials are
never listed here).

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
then shows "Delivered".

## Running the pieces separately (API-only)

`npm.cmd run dev:all` (above) starts everything. To run the pieces yourself, use separate terminals:

1. Start PostgreSQL & Redis: `npm.cmd run backend:db`
2. Start the FastAPI backend: `npm.cmd run backend:dev` (port `8000`)
3. Start the ARQ background worker: `npm.cmd run backend:worker`
4. Start Vite: `npm.cmd run dev` (the frontend always uses the API, so no environment variable is needed).
5. **Reading the dev OTP (never shown in the UI):**
   `Invoke-RestMethod "http://127.0.0.1:8000/api/v1/dev/otp-inbox?phone=9876543210"`
6. **Running the browser tests (Playwright):** stop `dev:all` first, because ports `3000` and `8000` must be free. Then run:
   ```powershell
   npx.cmd playwright test
   ```
   Playwright resets the separate `hypermart_e2e` database and starts the backend and the web server itself. Never run the tests against the dev database (`hypermart`).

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
