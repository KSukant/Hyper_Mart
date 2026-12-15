# Architecture Decisions

## A. Runtime & Framework Stack

- **Frontend:** Vite + React Router (migrated from Next.js on 2026-12-15). Backend: Python FastAPI (planned); the Vite dev server proxies `/api` to FastAPI.
- **Routing:** `react-router` v7 (`createBrowserRouter` in `src/router.tsx`) with nested layout routes for `/admin`, `/portal`, `/delivery-partner`, and `/warehouse`, lazy-loaded route chunks via `React.lazy`, and `<Navigate replace>` for legacy redirects.
- **Checkout & Mock API:** Checkout validation and order assembly from `src/app/api/checkout/route.ts` now live in `src/lib/api/checkout.ts` (`submitCheckout`) until FastAPI `POST /api/checkout` is wired up.
- **SPA Deployment:** `vercel.json` rewrites non-API routes to `/index.html` so direct deep links and browser refreshes resolve cleanly.
