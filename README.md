# HyperMart — customer shop and staff portals (frontend)

Next.js 15 + Tailwind + framer-motion. All data comes from `src/mocks`, so it runs with no backend. The app holds the customer shop and six staff portals; see `docs/ARCHITECTURE.md`.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
npm run build && npm start   # production check
npm run typecheck
```

Node 18.18+ (20 recommended).

## Pages

| Route | Scroll | What's there |
|---|---|---|
| `/` | normal | Portal picker: Customer, Admin, Support, Finance, Warehouse, Delivery Partner, Operations |
| `/shop` | one section per screen | Customer home: hero, departments, deals ending soon, trending, rewards, footer |
| `/category/food` · `fashion` · `electronics` · `beauty` | normal | Department stores, each with its own layout (`/category` opens Food) |
| `/deals` | snap | Deal of the day with countdown, ending soon |
| `/new-arrivals` | snap | All new items, then one screen per department |
| `/offers` | snap | Member prices, near-expiry, clearance |
| `/search?q=` | normal | Filters, sort, grid |
| `/product/[slug]` | normal | Department-specific panels (grade & weight, size chart & fit, shades & ingredients, specs & home-fit check) |
| `/cart`, `/checkout` | normal | Shipments grouped by delivery date, slots, COD rules, UPI demo |
| `/orders`, `/orders/[id]` | normal | Tracking, cancel, return/report, substitution demo |
| `/account` + `/account/*` | normal | OTP sign-in (demo), account hub, addresses, subscriptions, rewards, fit profile, beauty routine, devices, wishlist |
| `/help`, `/help/*`, `/legal/*` | normal | Help and policy pages built from the business rules |
| `/bulk` | normal | Business order enquiry |

Staff portals are listed in `docs/ARCHITECTURE.md`. Admin sign-in is pre-filled on `/admin/login`; warehouse roles sign in at `/warehouse/login`.

## Demo data

- Default pincode **641004 (Coimbatore)**. Try 682024 (Kochi), Chennai and Bengaluru pincodes from the location picker.
- Sign in: **+91 98400 00001** (Priya, member) or **+91 98950 00002** (Arjun). OTP is **123456**.
- UPI: any `name@bank` succeeds; `fail@upi` fails, `pending@upi` stays pending for a few seconds.
- On an order page, **Simulate next status** moves it along; **Simulate unavailable** shows the substitution choice.

## Adding real photos and the logo

1. Put product photos at `public/products/<slug>/1.jpg` (then `2.jpg`, `3.jpg`…), at least 800 px, with a `credits.json` beside them giving author, licence and source. Slugs are in `src/mocks/products/*.ts`. Add the credit to `public/CREDITS.md` too.
2. If a product has no correct photo yet, set `"photoPending": true` in its `credits.json`; the site shows "Photo coming soon".
3. Put the logo at `public/logo/hypermart-logo.webp` (or `.png` / `.svg`).
4. Run `npm run photos` (it also runs before `dev` and `build`) and `npm run check:images`.

## Design rules (see DESIGN.md / PROJECT.md)

- Colours are CSS variables in `src/app/globals.css`, mapped in `tailwind.config.ts`. Lime (`accent`) always takes dark text.
- Snap pages use `SnapPage` / `SnapSection` (`src/components/sections/Snap.tsx`). Each section is at least one screen tall; content is sized to fit at 1920×1080 down to 360×740. The `short:` / `tiny:` / `phone-short:` Tailwind variants handle short laptop and phone screens. Snapping turns off below 600 px height.
- Prices, delivery fees and COD rules live in `src/lib/pricing.ts` and `src/lib/delivery.ts` — screens never calculate money themselves.

## Run on Windows (easiest)

1. Install Node.js LTS from https://nodejs.org
2. Download this repo (green **Code** button → **Download ZIP**, then unzip) or `git clone` it.
3. Double-click **`start-hypermart.bat`** inside the folder. It installs everything the first time, starts the app and opens http://localhost:3000.
4. Keep that black window open while you use the site.

## Open in the browser with nothing installed (GitHub Codespaces)

1. On the GitHub page of this repo click the green **Code** button → **Codespaces** tab → **Create codespace on main**.
2. Wait 2–4 minutes. Packages install and the app starts by itself.
3. A new browser tab opens with HyperMart. If it doesn't, open the **Ports** tab at the bottom and click the globe icon next to port 3000.
