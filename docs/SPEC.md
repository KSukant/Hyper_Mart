# HyperMart — Product & Technical Specification

> Historical: local/demo mode was removed in Phase 9C; the app is API-only.

## 1. Overview

HyperMart is a single-seller e-commerce and retail operations platform built for India across four departments:
- **Food & Groceries**
- **Fashion & Apparel**
- **Beauty & Personal Care**
- **Electronics & Appliances**

HyperMart is the sole seller (`HyperMart Retail Pvt. Ltd.`). Every customer order is fulfilled from HyperMart-operated warehouses and delivered by HyperMart delivery partners.

## 2. Technology Stack

### Current Frontend (Implemented)
- **Framework:** React 19 + TypeScript (strict) bundled with **Vite** (migrated from Next.js 15 App Router on `2026-12-15`).
- **Routing:** `react-router` v7 (`createBrowserRouter` in `src/router.tsx`) with lazy-loaded route modules and SPA rewrite rules (`vercel.json`).
- **Styling & UI:** Tailwind CSS, `framer-motion`, `lucide-react`, `@fontsource` web fonts, Recharts, `react-leaflet`, `@tanstack/react-table`, `@zxing/browser`.
- **State & Local Persistence:** Zustand store (`useHm` in `src/store/hm.ts`) persisted in `localStorage` (`hm-unified`) with cross-tab `BroadcastChannel` sync and action pipeline `performAction()` (`src/lib/orderFlow.ts`).
- **Checkout & API Layer:** The legacy Next.js `/api/checkout` route no longer exists; checkout logic lives in `src/lib/api/checkout.ts` and `src/lib/api/orders.ts` under the `src/lib/api/*.ts` layer (`VITE_DATA_SOURCE=local` | `api`), with a Vite dev proxy `/api -> http://localhost:8000` ready for the FastAPI backend.

### Target Backend (To Be Built in Phases 1–12)
- **Runtime:** Python 3.12+, FastAPI, Uvicorn, Pydantic v2, SQLAlchemy 2.0 (async) + `asyncpg`, Alembic migrations.
- **Data & Jobs:** Managed PostgreSQL (India/Mumbai region; local Docker for dev), Redis + ARQ background worker.
- **External Services:** Razorpay (payments + webhooks), MSG91 (DLT SMS OTP), Resend (email), private S3-compatible object storage (e.g. Cloudflare R2), Sentry (error monitoring).

## 3. Portals & Roles

| Portal | Route Prefix | Roles |
|---|---|---|
| **Customer Storefront** | `/`, `/shop`, `/category/*`, `/product/*`, `/cart`, `/checkout`, `/orders*`, `/account*` | Customer (Guest browse, OTP-authenticated checkout/orders/COD/returns) |
| **Admin** | `/admin/*` | `super_admin`, `catalogue_manager` |
| **Operations** | `/portal` (operations routes) | `operations_manager` |
| **Support** | `/portal/support`, `/portal/returns-refunds`, `/portal/escalations`, `/portal/warranty-claims` | `support_lead`, `support_agent` |
| **Finance** | `/portal/payment-ledger`, `/portal/cod-settlement`, `/portal/refund-processing`, `/portal/payment-exceptions`, `/portal/reconciliation-reports` | `finance_manager`, `finance_executive` |
| **Warehouse** | `/warehouse/*` | `warehouse_manager`, `picker`, `packer`, `quality_checker`, `inventory_officer` |
| **Delivery Partner** | `/delivery-partner/*` | `delivery_partner` |

## 4. Core Lifecycles

1. **Order Fulfilment:** Customer places order → payment confirmed (prepaid via Razorpay or COD allowed) → Operations Manager releases order → Warehouse Manager assigns team → Picker picks & scans barcodes (+ actual weight for loose food) → Packer verifies, creates packages (`-P1`, `-P2`…), completes domain checklists & prints labels → Quality Checker inspects & passes (verifying electronics serials where tracked) → Operations assigns Delivery Partner → Warehouse Manager confirms package handover → Delivery Partner accepts, starts delivery, verifies customer 4-digit delivery code + proof of delivery → Delivered → (for COD) Delivery Partner submits deposit → Finance Executive verifies → Finance Manager approves settlement.
2. **Returns & Refunds:** Customer requests return within category window → Support Lead/Agent approves or rejects → Delivery Partner collects reverse pickup and hands over to warehouse → Quality Checker inspects and rests/quarantines stock → Finance Manager approves and releases refund (separate `returns` and `refunds` state machines).
3. **Audit & Governance:** Every staff write action and unmasked customer contact view emits an immutable, append-only audit log entry (`actor`, `role`, `action`, `entity`, `entityId`, `before`, `after`, `reason`, `at`).
