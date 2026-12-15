# Prompt: give each HyperMart department front page its own layout

Paste everything below the line into Claude Code, opened in the HyperMart project folder.

---

You are working in the HyperMart project (Next.js 15 App Router, React 19, TypeScript strict, Tailwind, Zustand, framer-motion, lucide-react).

## Goal

The four department front pages (Food & Groceries, Fashion, Electronics, Beauty) should each have their **own layout**. They must not be one template recoloured four times. **Change only layout and presentation.** Every filter, URL parameter, search, sort, modal, wishlist, add-to-cart action, stock check and price calculation must work exactly as before.

## Hard rules

1. **Preserve all functionality.** Before editing, read each department view and list every URL parameter, filter, handler, modal and cart action it has. After editing, every one of them must still exist and behave the same. Do not rename URL parameters, because links elsewhere in the site use them.
2. **Keep each palette exactly.** Use the colours in `src/lib/domainThemes.ts` (`DOMAIN_COLOR_SETS`). Do not invent new brand colours.
   - Food "Harvest Forest Green": primary `#0B5132`, hover `#083D25`, dark surface `#083D25`, secondary `#10B981`, accent `#C5E84F`, soft background `#EFF7EC`, card border `#B8DBAD`.
   - Fashion "Deep Royal Plum": primary `#6B2E5F`, hover `#532149`, dark surface `#2E1529`, secondary `#9C528B`, accent gold `#D99B26` (text on gold `#4A2B09`), soft background `#F8EFF7`, card border `#D9B6D3`.
   - Electronics "Cobalt Tech Blue": primary `#1D4E89`, hover `#163B68`, dark surface `#0F1E36`, secondary `#0EA5E9`, accent amber `#F59E0B` (text on amber `#1E293B`), soft background `#EDF4FD`, card border `#ADC9EB`.
   - Beauty "Deep Berry Rose": primary `#9C2F55`, hover `#7E2242`, dark surface `#3D1221`, secondary `#D95F76`, accent peach `#F3B7A0` (text on peach `#4F182C`), soft background `#FEF0F5`, card border `#ECB5C7`.
3. **No repetition on one screen.** Each action (rental, subscription, trade-in, routine, fit check, brand filter) appears once per screen size. The breadcrumb lives inside the masthead, not as a separate bar. Show the result count once. Remove static "highlight pillars" that only restate the promises.
4. **Products come straight after category navigation.** Promises, tools and brands go after the products.
5. **Motion stays small.** Mastheads fade and slide in. Product cards fade in gently when scrolled into view. Wrap everything in `MotionConfig reducedMotion="user"` so motion stops for people who turn it off.
6. **Mobile first.** No horizontal page overflow at 360px. Tap targets are at least 36px high. Filters open in a bottom sheet on phones (`FilterSheet` / `SortSheet`).
7. Do not touch checkout, cart, product detail pages, the portals or the data stores.

## Step 1: a shared page frame (slots only, no look)

Create or keep `src/components/shared/DomainStoreLayout.tsx`. It fixes only the order and width; each department fills the slots with its own components.

Props: `domain`, `heroSlot`, `aislesSlot?`, `sidebarSlot?`, `catalogSlot`, `toolsSlot?`, `brandsSlot?`, `modalsSlot?`, `floatingSlot?`.

Render order:

1. `<div id="overview">` holds the masthead.
2. `<section id="aisles">` holds the category navigation (optional).
3. The catalogue, inside a container `mx-auto max-w-[1680px] px-4 sm:px-6 lg:px-8`.
   - If `sidebarSlot` exists: a grid `lg:grid-cols-[268px_minmax(0,1fr)] xl:grid-cols-[284px_minmax(0,1fr)]`. The `<aside>` is sticky under the header and scrolls on its own. The catalogue is `id="catalog"`.
   - Otherwise just `id="catalog"`.
4. `<section id="tools">` comes after the products.
5. `<section id="brands">` comes last.
6. Modals.

The page background is the domain's `softBg`. Every section gets `scroll-mt-[var(--header-h)]` so jump links land under the sticky header.

## Step 2: shared building blocks with variants

Build these once in `src/components/shared/`. Each department picks a different variant.

- **`DomainBreadcrumb`**: Home › Department. Has `tone="onDark" | "onLight"`. Used inside each masthead.
- **`DomainSearchField`**: search input with clear and submit buttons, optional suggestion chips, sizes `md | lg`. Submit is at least 36px tall.
- **`DomainAisleNavigator`** with four variants:
  - `tabs` (Food): horizontal scrolling text tabs with product counts. The active tab has an animated underline (framer-motion `layoutId`).
  - `tiles` (Fashion): photo tiles per category, using a product photo from that category, with the name over the image.
  - `segments` (Electronics): a segmented control attached to the bottom edge of the dark masthead.
  - `bubbles` (Beauty): round image bubbles with the label underneath.

  All variants take `categories`, `products`, `selectedCategoryId`, `onSelectCategory`, `countsByCategory` and `scrollToCatalogOnSelect`. Selecting the active category again clears it (sets it to "All").
- **`DomainToolkitSection`** with three variants:
  - `checklist` (Food): promises as a tick list, an info note, and an optional side card.
  - `fitting` (Fashion): "The fitting room": tool cards for fit, fabric, true colour, size alerts and rentals.
  - `rituals` (Beauty): ritual steps with an optional side card.

  Every item is a button that calls `onItemClick(title)`.
- **`DomainFacetSidebar`** (Electronics): a collapsible spec-sheet sidebar. Groups fold open and closed, brand is included, there is a "Clear all" link, and an optional feature card sits at the bottom.
- **`DomainFacetPanel`** (Beauty): the same groups shown as an open refine panel above the grid on desktop.
- **`DomainFacetDropdownBar`** (Fashion): each filter group as a dropdown button in one row (desktop).
- **`DomainActiveFilterPills`**: removable pills for every active filter, plus "Clear all".
- **`DomainBrandsBar`**: a brand grid with a title. Selecting a brand sets `?brand=`; selecting it again clears it.
- **`DomainFeatureCard`**: one promo card (trade-in, subscription, routine) with a badge, title, text and button.
- **`RevealGrid`**: a product grid whose cards fade in on scroll. It takes a `columns` count for stagger timing.
- **`DomainMastheads.tsx`**: one masthead per department (Step 3).

## Step 3: each department

### Food: "Market Lane" (fast, dense, practical)

File: `src/components/grocery/FreshJourneyView.tsx`.

- **Masthead (`FoodMasthead`)**: compact, not tall. Gradient `darkSurface → primary → primaryHover` (100°), with one blurred lime (`tertiary`) glow circle in the top-right.
  - Left: breadcrumb (on dark), the title "Fresh Harvest & Everyday Pantry", a delivery pill with city and area, and the tagline (hidden on phones).
  - Right: the search field ("Search tomatoes, toned milk, chakki atta, eggs...").
  - Height is about 120px on desktop. Food shoppers want products fast.
- **Aisles**: `tabs` variant on a white blurred band with a bottom border in `cardBorder`.
- **Catalogue**:
  1. `GroceryFilterBar`: quick-toggle chips (Grade A, Chilled, Veg, In stock), an "All filters" drawer and sort.
  2. `ActiveFilterPills`.
  3. `GroceryProductGrid`: full width, dense, **up to 5 columns** on wide screens, with an empty state that has a reset button.
- **Tools after products**: `DomainToolkitSection variant="checklist"`, heading "Freshness & cold-chain promises".
  - Items come from `departmentPages.food.promiseStrip`.
  - Side card: "Auto-Delivery Schedule" (subscription) linking to `/account/subscriptions`.
- **Keep these URL parameters**: `c`, `q`, `sort`, `grade`, `storage`, `diet`, `stock`, `ripeness`, `allergen`, `brand`. Update them with `router.replace(..., { scroll: false })`.
- **Keep the promise click behaviour**: each one toggles its filter and scrolls to the catalogue.
  - "Freshness grades" toggles `grade=A`.
  - "Delivery slots" toggles `storage=chilled`.
  - "Ingredients and allergens" toggles `diet=veg`.
  - "Substitution choice" opens `/account/subscriptions`.
  - Anything else shows a toast.
- Keep the `food-fresh` category matching vegetables and fruits as well.

### Fashion: "Lookbook" (editorial, photo-led)

File: `src/components/fashion/FashionAtelierView.tsx`.

- **Masthead (`FashionMasthead`)**: editorial. A radial `secondary` glow over a `darkSurface → primary` gradient. Two columns on tablet and up (`1.15fr / 1fr`).
  - Left:
    - Breadcrumb.
    - Gold eyebrow "Style Atelier · True-Colour Verified", uppercase and letter-spaced.
    - Large title "Curated Wardrobes & Festive Rentals", 3xl to 44px.
    - Delivery pill ("2–3 days · city").
    - Large search with suggestion chips.
    - A frosted "Occasion Rental" feature box with a gold button that toggles `rentable=1`. While it's active, the button says "Showing rentable" with a tick.
  - Right: a 3-photo collage of real products (the first is tall, spanning 2 rows), rounded-3xl. Photos scale in one after another and zoom slightly on hover. Hidden on phones.
- **Aisles**: `tiles` variant (photo tiles).
- **Catalogue**:
  - A sticky toolbar: rounded-2xl, `cardBg` with a blur.
    - Phone: an "All filters" button with an active-count badge, plus gender chips (women, men, kids).
    - Desktop: `DomainFacetDropdownBar`.
    - Always: "N of M styles" and a sort select.
  - Then active pills, then a large-card grid: 2 columns, 3 on lg, 4 on 2xl, wider gaps. Empty state: "No styles match these filters in {city}".
- **Tools after products**: `variant="fitting"`, eyebrow "The fitting room", heading "Fit, fabric & true colour".
- **Brands last**: `DomainBrandsBar` titled "Shop by house". This is the only place the brand filter appears on the page.
- **Modals**: `FilterSheet`, `SortSheet`, `FashionFeatureModal`. Choosing rentable in the modal sets `rentable=1` and scrolls to the catalogue.
- **Keep these URL parameters**: `c`, `q`, `sort`, `gender`, `type`, `brand`, `rentable`, and every facet parameter already used by the fashion filter groups.

### Electronics: "Spec Studio" (technical, comparison-led)

File: `src/components/electronics/TechStudioView.tsx`.

- **Masthead (`ElectronicsMasthead`)**: navy `darkSurface` with a faint 28px blueprint grid, drawn as two 1px linear-gradient lines at 4% white over a navy gradient.
  - Left:
    - Breadcrumb.
    - Title "Warrantied Tech & Smart Appliances".
    - Sky-blue delivery pill ("Free install · city").
    - Search ("Search 4K TV, laptop, earbuds, fridge...") with suggestions.
    - An amber **"Compare models"** button that opens the compare modal.
  - Right (lg and up): the **Service desk**, 5 tool buttons in a grid (icon, title, one line) that open the matching modals (suitability, compatibility, home fit, warranty, repair and exchange).
  - The category **`segments`** navigator is attached to the bottom edge of the masthead (passed as children).
- **Sidebar**: `DomainFacetSidebar`, a collapsible spec sheet that includes brand, with the **trade-in feature card** at the bottom (desktop only).
- **Catalogue**:
  - A sticky toolbar: rounded-xl, white.
    - Phone: "All filters" with a count, plus quick chips "Free Install" (`installation=free`), "Exchangeable" (`exchange=eligible`) and "Certified Refurbished" (`refurbished=refurb`).
    - Desktop: "N of M devices in {category}".
    - Always: sort.
  - Then active pills, then a grid: 2 columns, 3 on sm, 4 on 2xl.
    - Each `ElectronicsProductCard` has a Compare action that opens the compare modal for that product.
    - Empty state: "No devices match these specs in {city}".
  - Then the info note with a shield icon.
  - **On phones and tablets only** (`lg:hidden`): the Service desk on a light background and the trade-in card after the products, so neither is ever shown twice.
- **Modals (keep all)**: `SuitabilityModal`, `CompatibilityModal`, `HomeFitModal`, `WarrantyModal`, `RepairAndExchangeModal` (which can open `DeviceExchangePrepModal`), `CompareDevicesModal`, `FilterSheet` and `SortSheet`.
- **Keep these URL parameters**: `c`, `q`, `sort`, `type`, `installation`, `exchange`, `refurbished`, and every spec facet parameter already used.

### Beauty: "Shade Gallery" (soft, light, visual)

File: `src/components/beauty/BeautySanctuaryView.tsx`.

- **Masthead (`BeautyMasthead`)**: **light**. It is the only light masthead of the four. Use a soft rose wash (`softBg` / `canvasBg` with a gentle peach glow) and dark text.
  - Breadcrumb (on light).
  - Title "Verified Skincare, Makeup & Rituals".
  - Delivery pill ("1–2 days · city").
  - Search ("Search lipstick, serum, sunscreen, minis...") with suggestions.
  - The round category **`bubbles`** navigator inside the masthead (passed as children).
- **Catalogue**:
  1. On desktop, `DomainFacetPanel` (an open refine panel) **above** the grid. There is no sidebar.
  2. A sticky toolbar: rounded-full on desktop, rounded-2xl on phone, `cardBg` with a blur.
     - Phone: "All filters" with a count, plus chips "Has Shades" (`shade=y`), "Mini Trials" (`sample=y`) and "Cool Transport" (`heat=heat`).
     - Always: "N of M formulas" and sort.
  3. Active pills, then a grid: 2 columns, 3 on sm, 4 on lg, 5 on 2xl. Empty state: "No beauty products match these filters in {city}".
- **Tools after products**: `variant="rituals"`, heading "Shade, ingredient & sample rituals". Side card: "Routine Conflict Guard" (the routine card).
- **Modals (keep all)**: `BeautyTrustModal`, `IngredientsAndSafetyModal`, `ShadeAndSuitabilityModal`, `SampleOrFullSizeModal`, `FilterSheet` and `SortSheet`.
- **Keep these URL parameters**: `c`, `q`, `sort`, `type`, `shade`, `sample`, `heat`, and every facet parameter already used.

## Step 4: how the four should differ

| | Food | Fashion | Electronics | Beauty |
|---|---|---|---|---|
| Masthead | Compact dark-green band | Tall editorial with photo collage | Navy blueprint grid with service desk | Light rose gallery |
| Category nav | Text tabs, animated underline | Photo tiles | Segments attached to the masthead | Round bubbles |
| Filters | Quick toggles + drawer | Dropdown bar | Collapsible spec sidebar | Open panel above grid |
| Grid | Dense, up to 5 columns | Large cards, up to 4 | Spec cards with Compare, up to 4 | Up to 5 |
| After products | Promise checklist + subscription | Fitting room + "Shop by house" brands | Info note (service desk and trade-in on mobile) | Rituals + routine card |
| Signature action | Subscription | Occasion rental | Compare models / trade-in | Shade and sample tools |

## Step 5: check your work

1. Run `npx tsc --noEmit`. It must pass with no errors.
2. Run `npm run build`. It must pass.
3. Start `npm run dev` and open `/category/food`, `/category/fashion`, `/category/electronics` and `/category/beauty`. On each page:
   - Pick a category, search, apply two filters, change the sort, then reload. The state must come back from the URL.
   - Remove a filter pill, then use Clear all.
   - Add a product to the cart and check the cart count goes up.
   - Open every modal and tool button once.
   - Check phone width (360px): no sideways scroll, filters open in the bottom sheet, and nothing appears twice.
4. If the repo has Playwright tests (`tests/`), run them and fix anything that broke because of the layout change only.
5. Write a short summary of what changed on each page, and confirm the list of preserved URL parameters and actions.
