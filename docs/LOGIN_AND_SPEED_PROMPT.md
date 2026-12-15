# Prompt: dummy login for every portal (5 warehouse roles) and a faster site

Paste everything below the line into Claude Code, opened in the HyperMart project folder.

---

You are working in the HyperMart project (Next.js 15 App Router, React 19, TypeScript strict, Tailwind, Zustand with persist, framer-motion, lucide-react). There is **no backend yet**. Do not add one, and do not add a database or API routes. Everything runs in the browser.

The work has two parts. Do Part A, then Part B, then the checks in Part C.

First read the project and tell me what already exists:
- `src/lib/staff.ts`
- `src/store/staffSession.ts`
- `src/app/login/`
- `src/components/hub/`
- `src/store/hub.ts`
- the portal layouts and sidebars

If parts of this are already built, **keep them and fix or finish them**. Do not build a second copy. Keep every existing page and feature working.

## Part A: dummy login for every portal

### A1. Portals and accounts

There are 6 staff portals, each with its **own login page and its own session**. Being signed in to one portal must not sign you in to another. The customer shop needs no staff login.

| Portal | Login page | Lands on after login |
|---|---|---|
| Admin | `/login/admin` | `/admin` |
| Support | `/login/support` | `/portal/support` |
| Finance | `/login/finance` | `/portal/payment-ledger` |
| Operations | `/login/operations` | `/portal` |
| Warehouse | `/login/warehouse` | depends on the role (see A3) |
| Delivery | `/login/delivery` | `/delivery-partner/dashboard` |

Dummy accounts. Every PIN is `1234`, and the PIN is kept in one constant (`STAFF_PIN`) so a backend can replace it later.

| Employee ID | Name | Role | Portal |
|---|---|---|---|
| ADM-001 | Dev Kumar | Super Admin | Admin |
| ADM-002 | Meera Iyer | Catalogue Manager | Admin |
| SUP-101 | Ananya Rao | Support Lead | Support |
| SUP-102 | Rahul Menon | Support Agent | Support |
| FIN-201 | Kavya Nair | Finance Manager | Finance |
| FIN-202 | Sanjay Pillai | Finance Executive | Finance |
| OPS-301 | Priya Subramanian | Operations Manager | Operations |
| **WH-401** | Arjun Mehta | **Warehouse Manager** | Warehouse |
| **WH-411** | Kiran Patel | **Picker** | Warehouse |
| **WH-421** | Suresh Babu | **Packer** | Warehouse |
| **WH-431** | Faisal Khan | **Quality Checker** | Warehouse |
| **WH-441** | Revathi Krishnan | **Inventory Officer** | Warehouse |
| DL-501 | Manoj Kumar | Delivery Partner | Delivery |

All warehouse staff belong to warehouse `wh-cbe-01` (Coimbatore). Keep the data in one file (`src/lib/staff.ts`): types `StaffPortal`, `StaffRole`, `Permission`, a `ROLES` table (label, portal, home page, description, permissions), and a `STAFF` list.

### A2. The login page (`/login/[portal]`)

One dynamic page serves all 6 portals. It shows the portal's name and colour, and has:
- an **Employee ID** field (`name="employeeId"`, accepts lower case, trims spaces);
- a 4-digit **PIN** field (`name="pin"`, `type="password"`, `inputMode="numeric"`, `maxLength=4`);
- a **Sign in** button (`type="submit"`). Enter also submits.
- a **"Demo accounts"** list of every account for this portal, with name and role. Clicking one fills the ID and PIN so testing is one click. For the warehouse it shows all 5 roles.
- clear error messages, shown under the form:
  - "No account with that employee ID."
  - "Wrong PIN."
  - "This account belongs to the {X} portal." (with a link to the right login page)
  - "This account is switched off. Ask an admin."
- after login, a redirect to `?next=` if it is a page this role may open, otherwise to the role's home page.
- an unknown portal in the URL shows a "Choose your portal" list.

### A3. The five warehouse roles

They share one login page but **each sees a different portal**. They must not all get the manager's screens.

| Role | Lands on | Can open | Can do |
|---|---|---|---|
| Warehouse Manager | `/warehouse/dashboard` | every `/warehouse/*` page | assign picker, packer and QC to orders; approve stock adjustments; hand parcels to delivery; see the team, reports and audit log |
| Picker | `/warehouse/worker` | only their own task page | see orders assigned to them; tick each line as picked; report a short pick; finish picking |
| Packer | `/warehouse/worker` | only their own task page | see picked orders assigned to them; check items; choose packaging; finish packing |
| Quality Checker | `/warehouse/worker` | own task page and `/warehouse/quality` | pass, fail or hold packed orders with a reason; inspect returned items |
| Inventory Officer | `/warehouse/worker` | own task page, `/warehouse/inventory/*` | view stock, record stock adjustments with a reason, run stock take |

`/warehouse/worker` shows a **different screen per role**: Picker pick list, Packer packing queue, QC inspection queue, Inventory stock desk. Each has large buttons that are easy to tap on a phone.

The warehouse sidebar shows **only the links that role may open**. The top bar shows the person's name, role and employee ID, plus a **Sign out** button.

### A4. Guarding pages

Make one `StaffGate` component plus a `canOpen(role, path)` rule table, and use them in every portal layout (`/admin`, `/portal`, `/warehouse`, `/delivery-partner`).
- **Not signed in**: send to `/login/{portal}?next={current path}`.
- **Signed in but not allowed**: show a "You don't have access to this page" card with a button to the role's home page. Do not show a blank page.
- **Account switched off by an admin**: sign out and show the message.
- **Before the session has loaded**: show a small loading state, never the page and then a jump.

Staff actions in the shared store (`src/store/hub.ts`) must also check the permission and return `{ ok: false, error }` when not allowed. Hiding a button is not enough. Every successful action is written to the audit log with the employee ID, role, action, record and time.

### A5. Sessions

- Store one session per portal in localStorage with Zustand `persist`, using `skipHydration` and a manual `rehydrate()` on the client so there is no hydration mismatch.
- Sign-out ends only that portal's session.
- Sessions stay across page reloads, and stay in step across browser tabs (listen for the `storage` event).
- Admin's **Users** page (`/admin/users`) can change a staff member's role, switch an account on or off, and **reset demo data**. A change takes effect the next time that person opens a page.

## Part B: make clicking and scrolling fast

**Find the real causes before changing anything.** Run `npm run build` and look at the size of each route. In the browser's Performance panel, record one click and one scroll on the home page, a department page and a portal dashboard. Then fix the following (they are known problems in this project) and anything else the recording shows.

### B1. Dev mode feels slow on every first click

`npm run dev` compiles each page the first time it is opened. That is the "click takes a long time" delay, and it is not the real speed.
- Keep `next dev --turbo`.
- Add a script `"start:fast": "next build && next start"` and mention it in the README, so the real speed can be seen.
- Use `<Link prefetch>` (the default) for sidebar and navigation links. Do not use `router.push` inside `onClick` for plain navigation.

### B2. Images (biggest cause)

`next.config.mjs` has `images: { unoptimized: true }`. Around 20 images in `/public` are 300 KB to 1.3 MB and are sent at full size: for example `hero-bag-ultra-hd.png`, `deal-stage-clean-*.png`, `dept-panel-standalone-*.png` and `landing/*.jpg`.
- Convert large PNG photos to WebP or AVIF (or compressed JPG) at the largest size they are actually shown, using `sharp` in a one-off script in `scripts/`. Keep the old file names working, or update every reference.
- Turn image optimisation back on (remove `unoptimized: true`) if the build still passes. Otherwise keep it off but use the compressed files.
- Every `<img>` and `next/image` below the first screen gets `loading="lazy"` and `decoding="async"`. Give it a `width` and `height`, or an aspect-ratio box, so the page does not jump.
- Only the first hero image on a page gets `priority` or `fetchPriority="high"`.

### B3. Scrolling

- **Background blur**: `backdrop-blur` is used in about 56 files. It is very costly on sticky bars while scrolling. Keep it only on the main header. Replace it elsewhere, especially on sticky filter toolbars, with a solid or 95%-opaque background.
- **Scroll handlers** in `src/components/sections/Snap.tsx`, `src/components/product/CardRow.tsx` and `src/components/pdp/ProductMediaGallery.tsx` update React state on every scroll event.
  - Throttle them with `requestAnimationFrame`.
  - Only call `setState` when the value actually changes.
  - Use `{ passive: true }`.
  - Use `IntersectionObserver` instead where it can do the job.
- **Snap scrolling** on the home page must not trap or fight the user. Use CSS `scroll-snap-type: y proximity` (not `mandatory`) unless the design needs mandatory, and never block wheel or touch events.
- **Animations**: only animate `transform` and `opacity`. Remove animated `box-shadow`, `filter`, `width`, `height` and `top`. Reveal-on-scroll animations run once (`viewport={{ once: true }}`). Respect `prefers-reduced-motion`.
- **Long lists**: product grids and portal tables with more than about 60 rows render the first page and add more on scroll ("Load more" or an observer), or use `content-visibility: auto` on each card.

### B4. Clicks and re-renders

- **Zustand**: components must select only what they need, e.g. `useHub((s) => s.orders)`, never the whole store `useHub()`. Use `useShallow` for selections that return several values. A change to one order should not re-render every portal page.
- **Computed data**: wrap heavy filter, sort and count work in `useMemo`, keyed on the exact inputs.
- **Search fields**: put typing through `useDeferredValue` or a 200 ms debounce before filtering a large list. Update URL parameters with `router.replace(..., { scroll: false })` only after the debounce.
- **Buttons**: show the change at once. Use `useTransition` for slow updates so the button press never freezes the page.
- **Modals and big sections** that are not visible on first load (compare, warranty, filter sheets, charts) load with `next/dynamic` so they are not in the first download.
- **Persist writes**: the hub store writes to localStorage on every change. Make sure only the data needs saving (`partialize`). Hold back writes that happen many times a second.

### B5. Targets

After the fixes, on a production build (`npm run start:fast`) on a normal laptop:
- Each click shows a visible response within **100 ms**. Navigation between portal pages is under **1 second**.
- Scrolling the home page, a department page and a portal dashboard stays smooth (no long frames over 50 ms in the Performance panel).
- Lighthouse Performance score is **80 or higher** on mobile for `/` and `/category/food`.
- The total image download on the home page's first screen is under **1.5 MB**.

## Part C: checks

1. Run `npx tsc --noEmit` and `npm run build`. Both must pass.
2. Log in to each of the 13 demo accounts and check:
   - the user lands on the right home page;
   - the sidebar shows only allowed links;
   - opening a forbidden page by typing its URL shows the "no access" card;
   - Sign out works and the next page asks for login again.
3. Run one full order flow:
   - shop order;
   - Operations releases it;
   - the Warehouse Manager assigns staff;
   - the Picker picks, the Packer packs and QC passes it;
   - the Manager hands it over;
   - the Delivery partner delivers it;
   - the customer sees "Delivered".

   Each step is done by the right role only. Check the audit log shows each step.
4. Check that a Picker cannot pack, a Packer cannot pass QC, and an Inventory Officer cannot assign tasks, both from the screen and when the store action is called directly.
5. If the repo has Playwright tests (`tests/`), run them all and make them pass.
6. Report:
   - the login table;
   - what was slow and what you changed for each item in Part B;
   - before and after numbers: image sizes, route sizes, Lighthouse score.
