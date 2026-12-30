# HyperMart — Project Status

**As of:** 2026-12-25 · **Latest tag:** `round2-solutions-complete` · **Single seller, Coimbatore, one warehouse**

This page is written in plain words for a quick read. Details live in the other docs in this folder:
`SOLUTION_AUDIT.md` (40 problem groups), `ROUND2_SOLUTIONS.md`, `CRITICAL_SOLUTIONS.md`, `BATCH4_NOTES.md`, `CHECKOUT_V2.md`, `KNOWN_ISSUES.md`, `DEPLOY_CHECKLIST.md`.

---

## 1. In one minute

- The shop works end to end: customers browse, order, pay (Razorpay **test** mode), track, return and complain. Staff work in four portals (Admin, Operations/Support/Finance, Warehouse, Delivery partner).
- **26 of the 40 problem groups are done**, 10 are partly done. The other 4 follow team decisions: group 1 is skipped for now, groups 39 and 40 are on hold, and group 5 is kept as is (see section 3).
- Last full checks (all passed): backend tests **177**, role-access checks **1,456 with 0 mismatches**, permission check **0 errors**, browser tests (Playwright) **115 passed, 0 failed**, sample-order check **37/37**.
- It is **not live**. Before going live, the client must provide business details and outside accounts (section 5), and the steps in `DEPLOY_CHECKLIST.md` must be done.
- The code exists **only on this computer**. Nothing has been pushed (`main` is dozens of commits ahead of `origin/main`).

---

## 2. Phases and batches (tags)

Each `before-*` tag is a restore point taken just before that piece of work. The table lists the `*-complete` tags only.

| Tag | Date | What it built |
|---|---|---|
| `before-vite`, `before-portal-wiring`, `before-sample-data` | Dec 15 | Frontend-only era: storefront, staff portals, move to Vite, one shared order flow with sample data in the browser |
| `phase-1-complete` | Dec 15 | Backend base: FastAPI, settings, Postgres + Redis in Docker, errors, logging, health check (Phase 0 was the specs and threat model) |
| `phase-2-complete` | Dec 16 | Database tables, protections (append-only tables, limited app role), master data |
| `phase-3-complete` | Dec 16 | Login: customer OTP, staff login with PIN and authenticator, sessions |
| `phase-4-complete` | Dec 16 | Roles and permissions |
| `phase-5a-complete` | Dec 16 | Catalogue, locations, stock, pricing |
| `phase-5b-complete` | Dec 16 | Addresses, cart, checkout, stock holds that expire |
| `fix-pass-complete` | Dec 16 | Fix pass over phases 0 to 5B |
| `phase-6-complete` | Dec 16 | Razorpay payments, webhooks, refund groundwork |
| `phase-5c-complete` | Dec 16 | Operations: picking, packing, quality check |
| `phase-5d-complete` | Dec 16 | Delivery, delivery code, failed delivery and return-to-origin, COD |
| `phase-5e-complete` | Dec 16 | Returns, refunds, support |
| `phase-5-complete`, `phase-5f-complete` | Dec 16 | Sample orders match the frontend totals exactly |
| `phase-7-complete` | Dec 17 | Notifications, live updates, scheduled jobs |
| `phase-8-complete` | Dec 17 | Security hardening and review |
| `notify-fix-complete` | Dec 17 | One notification target everywhere, safer logs, dev rate limits |
| `phase-9a-complete` | Dec 18 | Customer website runs on the backend (offers, slots, cancel, return, support, live tracking, COD confirmation) |
| `phase-9b1-complete` | Dec 18 | Operations, warehouse and delivery portals run on the backend |
| `phase-9b2a-complete` | Dec 18 | Admin portal runs on the backend |
| `portal-layout-complete` | Dec 18 | Staff portals: one feature per sidebar page |
| `worker-pages-complete` | Dec 18 | Warehouse worker pages (5 per role); tasks move automatically |
| `login-backgrounds-complete` | Dec 18 | Portal login backgrounds; team accounts are dev-only |
| `single-warehouse-complete` | Dec 18 | One Coimbatore warehouse; warehouse selectors removed |
| `phase-9b2b-complete` | Dec 19 | Finance portal runs on the backend |
| `domain-pages-complete` | Dec 19 | The four department landing pages share one structure |
| `checkout-redesign-complete` | Dec 19 | Sign-in popup, strict checkout checks, new checkout and confirmation page |
| `help-center-complete` | Dec 19 | Help center and complaints connected to Support |
| `make-it-real-complete` | Dec 19 | Real payments (test mode), real accounts, authenticator set-up |
| `email-otp-complete` | Dec 19 | Email OTP and real emails through SMTP |
| `sold-by-weight-complete` | Dec 19 | Items sold by weight, end to end |
| `phase-9b2c-complete`, `phase-9b-complete` | Dec 20 | Support portal runs on the backend |
| `phase-9c-complete`, `phase-9-complete` | Dec 20 | Approvals, image uploads, invoice PDF, legal page drafts |
| `phase-9-fixes-complete` | Dec 20 | Fixes for uploads in the UI and invoice downloads |
| `phase-10-complete` | Dec 20 | Full testing and hardening: security review, money checks, role checks, backups, report |
| `phase-10-fixes-complete` | Dec 20 | Steadier refund test, proofs written down |
| `batch4-complete` | Dec 21 | "Experience polish": profile and feedback, makers, videos and Q&A, beauty "People like you", fashion Fit Twin, electronics "Made for your day", True Cost meter, routine builder, produce freshness promise, rider arrival + guard pass + map pin, slot nudge + COD to UPI, heavy-load card |
| `checkout-v2-complete` | Dec 21 | New checkout: saved sessions, 2-tap Buy Now, sign-in inside checkout, payment state screens, funnel report |
| `checkout-v2-fixes-complete` | Dec 22 | Razorpay dev mode, confirmed-page parity, steadier tests |
| `critical-solutions-complete` | Dec 22 | Six critical solutions: Morning Basket subscriptions, fake-COD protection, transit-damage proof, warranty claims, phone exchange, bike/van split delivery |
| `critical-solutions-fixes-complete` | Dec 23 | Locked COD trust rules, 7-day exchange, full screens |
| `order-actions-complete` | Dec 23 | Five action buttons on the order-confirmed page (including calendar, share tracking, invoice, need help), public tracking link, change slot/address, cancel |
| `round2-solutions-complete` | Dec 25 | Round 2: edit order, add to an open delivery, live substitution; versioned return policy, pickup QR checklist, size exchange; accessory fit |

---

## 3. The 40 problem groups

**Done** = built end to end (database, server, screen) and tested. **Partial** = some parts built, the rest listed in the note. **Skipped for now**, **On hold**, **Kept as is** and **under discussion** are team decisions; the reason is in the Status column. **Not started** would mean still only a static screen; no group has that label now. Things that wait for the client are listed in section 5.

Paths: `/portal/...`, `/admin/...`, `/warehouse/...`, `/delivery-partner/...` are staff screens. Everything else is the customer site.

| # | Problem group | Status | Where it shows in the app | Note |
|---:|---|---|---|---|
| 1 | Seller presence and listing sync | Skipped for now (needs client accounts) | Footer and Help only | No store QR, no Google Business / ONDC feed. Needs client accounts for the live part |
| 2 | Local-intent discovery | Partial | Search, category pages, `/services/*` | Search and pincode check are live. Area and service tags are not built. On the services page only the exchange rate cards are live; repair booking only shows a message |
| 3 | Storefront media, contact and maker profile | Done | Product page: video, "Made by" card, Q&A. `/admin/makers`. Support can publish an answer | |
| 4 | Serviceability, shipping and price quote | Done | Cart and checkout fee breakdown. `/admin/locations` | Bulk supplier CSV import not built |
| 5 | Shop trust and credentials | Kept as is (team decision: legal/real reviews handled by team; judged on UX only) | Reviews panel and trust badges on the product page | Still static. Delivered-order feedback exists (group 6) but is not shop reviews. No seller documents or expiry alerts |
| 6 | Beauty safety, suitability and trial | Done | Beauty product page, modals, `/account/me`, `/account/routine`, `/feedback`, `/admin/brand-documents` | All 13 beauty features backed by real DB records (`brand_documents`, `batch_qc_checks`, `order_item_batches`, `sample_credits`, `active_conflicts`) |
| 7 | Saleable inventory ledger | Done | `/warehouse/inventory`, `/portal/inventory`, `/portal/inventory/ledger` | CSV bulk adjustment not built |
| 8 | Customer messaging | Partial — WhatsApp/SMS skipped for now (needs client accounts) | In-app notifications (live), emails, `/admin/outbox` | SMS goes only to the dev inbox. WhatsApp not built. Both need client accounts |
| 9 | Checkout and assisted orders | Done | `/checkout/:code`, Buy Now sheet, `/portal/phone-orders/new`, `/portal/phone-orders`, `/pay/:token` | Web checkout v2 + "Order on call" phone-order desk (`order_assistant` role, customer OTP confirmation, COD/payment links, duplicate guard) |
| 10 | Return pickup verification | Done | Orders: Return QR. `/delivery-partner/return-pickups`. `/warehouse/returns/qc`. `/portal/returns-desk` | |
| 11 | Payment ledger | Partial | `/portal/payment-ledger`, `/portal/cod-settlement` | Bank statement / UTR matching not built |
| 12 | Repeat customers and subscriptions | Done | Product page "Subscribe, Morning Basket". `/account/subscriptions`. `/admin/subscriptions`. Rider morning run | |
| 13 | Packing list and variant check | Done | `/warehouse/worker/picker/*`, `/warehouse/worker/packer/*` | |
| 14 | Address and access | Done | Rider "I'm at the gate". Arrival banner on the order page. `/pass/:token`. Map pin on addresses | |
| 15 | Special orders: B2B, gifts, rental | Partial | Gift options in checkout | `/bulk` still says "Coming soon". The rental dialog only shows a message |
| 16 | Pickup readiness | Partial | `/portal/warehouse-readiness`, `/warehouse/courier/queue` | Ready-by time and missed-pickup alerts not built |
| 17 | Delivery slot and COD first attempt | Done | Order page: slot nudge card ("I'll be home", "Reschedule", "Pay online") and COD confirm card. Slot picker in checkout | |
| 18 | Promotion capacity, reorder and special sizes | Partial | `/admin/promotions`, low-stock alerts | "Notify me / request this size" is still a pop-up that saves nothing. No promo capacity cap |
| 19 | Refund tracker | Done | Order page refund steps. `/portal/refund-processing`. `/portal/finance/refunds` | SMS/WhatsApp updates wait for group 8 |
| 20 | Cancel, modify and substitution | Done | Orders: Edit order, Add items, swap card and banner. Picker: "Short, offer a swap". `/portal/substitutions` | 5-minute window for every order; add items 90 min prepaid, 5 min COD |
| 21 | Advance-payment trust and fake COD | Done | Checkout 20% advance banner. Order page COD confirm card. `/portal/cod-protection` | |
| 22 | Return policy matrix | Done | Checkout "I understand the return rules" tick. `/admin/return-policies`. Each order line keeps its own rules | |
| 23 | Protective packing and heat-sensitive | Partial | Checkout (cold-chain fee, van slots, 12 to 4 PM heat block). Packer proof photos | Packing checklists per product type not built |
| 24 | Batch, expiry and shelf life | Done | `/warehouse/inventory`, `/portal/inventory/alerts` | Invoice scan (OCR) import not built |
| 25 | Invoice and complaints hub | Done | Order page: invoice download. `/help/complaint`, `/portal/support`, `/portal/finance/*` | Seller name, GSTIN and address on the invoice are placeholders (client) |
| 26 | Courier-restricted goods | Done | Checkout splits heavy and restricted items onto van slots. Courier rules in `/admin/locations`. Order page shows shipments | |
| 27 | Heavy items | Done | Rider heavy-load card, `/delivery-partner/earnings`. Heavy fee in checkout | |
| 28 | Exchange value and phone data privacy | Done | Phone exchange wizard on phone product pages. `/admin/exchange` (rate cards). Rider inspects at the door; receipt PDF | |
| 29 | Fit, feel, colour and shade | Done | Fashion product page "Fit Twin" and "Colour truth". Quality flags in `/admin/products` | |
| 30 | Electronics "Best for" | Done | Electronics product page "Made for your day". `/admin/use-case-rules` | |
| 31 | Appliance fit and installation | Partial | Installation fee in checkout | Installation booking and technician slots not built; the "home fit" pop-up does not save a booking |
| 32 | Warranty evidence | Done | `/account/devices` (warranty cards, claim pack PDF). `/portal/warranty-repair` | |
| 33 | Transit damage chain of custody | Done | Packer proof photo and serial. Rider pickup proof and open-box. Order page damage claim (24 h). `/portal/damage-cases` | |
| 34 | Repair tracking | Partial | `/portal/warranty-repair` (warranty claims queue) | Repair job steps and QR status page not built |
| 35 | Accessory compatibility | Done | Product page "Does it fit?", fit badges on listings, "My Devices" at `/account/devices`, cart warning, `/admin/device-models`, `/admin/compatibility`, `/admin/compat-requests` | |
| 36 | Ownership cost and beauty claims | Done | Electronics page True Cost meter. Unit price on grocery cards. "Cost per use" on beauty cards | |
| 37 | Usage and routine conflicts | Done | `/account/routine`, routine buttons on beauty pages, clash notice in the cart | |
| 38 | Produce grading and ripeness | Done | Packer grade photo. Order page "Packed for you" and "Not as promised?" claim | |
| 39 | Cold chain | On hold (owner decision) | Cold-chain fee and handling tags in checkout | Cold-pack photo and time, transit-time limit and "arrived warm" refund not built |
| 40 | Usable quantity (produce) | On hold (owner decision) | Fresh-produce complaint with photo (24 h) | Spoiled-quantity refund and weekly spoilage report not built |

**Totals:** Done 26 · Partial 10 (groups 2, 8, 9, 11, 15, 16, 18, 23, 31, 34) · Skipped for now 1 (group 1) · On hold 2 (groups 39, 40) · Kept as is 1 (group 5) · Not started 0. Total 40.

---

## 4. What is left to build

1. **Skipped, on hold or kept as is (4):** group 1 is skipped for now because it needs client accounts (store QR, Google/ONDC feed). Groups 39 and 40 are on hold by owner decision (cold-pack proof and "arrived warm" refund; spoiled-quantity refund). Group 5 is kept as is by team decision: legal and real reviews are handled by the team, and this group is judged on UX only.
2. **Partly done (10):** the missing pieces are in the Note column above. The bigger ones are assisted orders (9, solution under discussion), bank/UTR matching (11), WhatsApp and SMS (8, skipped for now), installation booking (31), repair jobs (34) and the "notify me / request this size" list (18).
3. **Cleanup after manual testing** (agreed order of work, now under way): (a) production payment safety checks: live Razorpay keys only, and a production web build that refuses the dev payment simulator flag; (b) real production file storage (S3 or Cloudflare R2); (c) fix the Round 2 limits listed in section 6; (d) replace the buttons that only show a message with real features (phone-exchange quote, size waitlist, rent enquiry, technician visit request); (e) make the Admin Users page real (staff list, invite, role change, deactivate and reactivate, authenticator/PIN reset, all audited); (f) scan the whole app for other buttons that show a success message but save nothing, then wire each one or reword it honestly and list them in section 6; (g) smaller main web bundle; (h) remove the leftover local/demo-mode code (no behaviour change); (i) one final full check run, then the `cleanup-complete` tag.
4. **Production file storage** is built (step 6, done) and waits for the client's bucket and keys (see section 5).

---

## 5. Client to-dos (we cannot do these alone)

Group 1 and the WhatsApp/SMS part of group 8 are skipped for now because they wait for the accounts below (Google Business / ONDC, MSG91 SMS, WhatsApp Business).

- **Business identity:** seller legal name, GSTIN and registered address for invoices.
- **Contacts:** support phone and email, Grievance Officer name and contact. Today the footer and help pages show demo values. Also the shop WhatsApp number (digits with country code), saved in Admin settings under key `shop` as `{"whatsappNumber": "91..."}`; "Rent" enquiries open WhatsApp only when it is set.
- **Legal:** lawyer review of Terms, Privacy, Return/Refund and Shipping pages (and the phone-exchange data-wipe wording).
- **Razorpay:** business KYC, live keys, webhook secret.
- **SMS:** MSG91 account, sender ID, DLT registration and approved templates.
- **WhatsApp Business** (only if wanted): Meta account and approved templates. Not built yet.
- **Accountant (CA):** GST on delivery, COD, cold-chain, heavy, gift-wrap and installation fees; HSN/SAC codes; wallet treatment.
- **Business rules to confirm:** COD pincode list and COD fee; fashion clearance returns; category return windows; cancellation and substitution rules; which optional modules launch (rewards membership, rentals, gift wrap, installation booking).
- **Licences and trust:** FSSAI licence number and other documents shown as trust badges.
- **Outside services:** file storage bucket (S3 or Cloudflare R2), production email sender domain, Sentry project, hosting, domain and HTTPS certificate. Optional: Google Business Profile, ONDC onboarding, courier aggregator.

---

## 6. Known issues

- **Production file storage is built but not tried against a real bucket.** The S3/R2 adapter (`boto3`, `STORAGE_BACKEND=s3`) was tested against a local MinIO container: save, read, delete, CDN address for product media, short-lived signed links for private photos. It still needs the client's bucket and keys (see `DEPLOY_CHECKLIST.md` section 8) and one staging test.
- **Pillow CVE-2026-137940** (open, no fixed release). Affects `ImageMath` only, which HyperMart never calls. The security scan keeps showing it on purpose. Recheck before every deploy. See `KNOWN_ISSUES.md`.
- **Main web bundle is about 570 kB** (the warning limit is 500 kB). It was 834 kB before the cleanup: step 9 (footer loaded later, no animation library in the page shell, light sign-in loader) took it to 688 kB, and step 9b (deleting the local-mode branches, which dropped the old browser-only order engine from the main file) took it to 570 kB. To get under 500 kB: remove the remaining sample product data in `src/mocks/` from the first download (needs the product pages to rely on the API only) and split the sign-in modal and search.
- **Production payment guard:** the backend already refuses to start in production with mock payments or missing Razorpay keys. It does not yet check that the keys are *live* keys, and the frontend does not yet refuse a production build with the dev payment simulator flag. Planned for the cleanup step.
- **Round 2 limits** are fixed in the backend (see `ROUND2_SOLUTIONS.md`). One screen gap remains: the edit, add-to-delivery and swap screens do not yet show the "it's for another device" confirmation, so a non-fitting accessory is refused with a plain error there.
- **Buttons that used to save nothing (step 8, done):** the technician visit buttons (services page and order page) now create a real support case (category `service_visit`, visible in My complaints). "Notify me" saves a real waitlist row (customer + product + size), shows counts per size to staff with the catalogue permission (`GET /admin/waitlist`), and notifies the customer in the app when the SKU gets stock again (on goods receipt). "Rent" saves an enquiry (`GET /admin/rent-enquiries`) and opens WhatsApp with the product prefilled; the shop number is the `shop.whatsappNumber` setting (Admin settings). The "Save Valuation Quote" button on the services page cannot create a real quote there (the quote API needs a model, storage size and IMEI that the page does not collect), so it is now an honest "How to get a verified quote" hint. Still open for the owner: add an IMEI/model form to that page, and a UI for the waitlist counts. `PurchaseActions.tsx` has a similar toast but is not used anywhere. The Admin Users page (`/admin/users`) turned out to be real already in the running app: it uses the staff API (list, create, role change, deactivate and reactivate, authenticator/PIN reset, unlock, sessions, audit), and the page that only changed screen state was the leftover local-mode copy, which step 9b removes. Step 8b added: invite by one-time activation link (leave the temporary password empty; the member sets their own at `/staff-activate`, then the normal authenticator setup), and a rule that nobody can change their own role or permissions (deactivating yourself was already blocked). Role permissions come only from the role matrix, where `refund.release` and `cod.settlement.approve` stay Finance Manager only. A scan of the whole app for any other buttons like this is also planned; every one found will be listed here.
- **Fake-success scan (step 8c, done 2026-12-26).** Searched every `toast(...)` in `src/`. Buttons that claimed a save, booking, download or send with no API call were reworded to say "coming soon" or to point to the real route, or were wired:
  - *Wired:* repair-visit button in the Repair & Exchange dialog (real support case).
  - *Now honest ("coming soon"; owner decides whether to build):* sample invoice and ownership certificate download (product ownership dialog); warranty card download, warranty service request, Care+ extended warranty, certificate email (warranty dialog); newsletter sign-up (footer); quality complaint dialog on product pages (use Help → Complaints, a photo is needed); brand onboarding (admin); CSV export on the two inventory pages; Create PO button; evidence bundle download (support portal); "notify me when you arrive" for new areas (location picker); and on the order page: live courier details (was a made-up van number), damage ticket (was a made-up ticket number), exchange request, missing accessory claim, installation preferences, gate code, colour change, and the address/slot/quantity "edit" buttons that only showed a message (the real address, slot and quantity changes are in the order actions above).
  - *Changed to a plain note:* device-exchange handover checklist (no receipt is generated), beauty trust and ingredient safety dialogs (nothing is saved).
  - *Left as they are (they only change something on the shopper's own device and say so):* wishlist, cart "saved for later", cart option updates, copy-to-clipboard.
  - *Not checked one by one:* multi-line `toast` calls inside forms that call the API first (these report the server result). The unused `PurchaseActions.tsx` still has a notify toast.
- **SEO:** the site is a client-rendered app, so product pages have no server-rendered HTML for search engines.
- **Screens built under the "no screenshots" rule** were not checked visually by the builder; manual testing covers this.
- **Code is not pushed** to any remote (see section 1).
- **Round 3A (2026-12-29, `round3a-complete`):** Added Bank Transfer payment + CSV statement matching board, Offer deal stock caps + per-customer limits + honest delivery promise + Sale Simulator + Reorder Radar, and Business (B2B) GSTIN accounts + quote-only bulk orders + B2B GST tax invoices (migrations `0043`–`0045`, `docs/ROUND3A.md`).
- **Beauty Upgrades (2026-12-30, `beauty-upgrades-complete`):** Added Virtual Mirror Try-On (MediaPipe FaceLandmarker + WebGL/Canvas in-browser only, zero image uploads), Genuine Proof (5-node provenance timeline, 10-char Crockford QR seals, `/v/:code` verify page, authenticity claims with priority refund & batch auto-hold), Heat-Safe Delivery (Open-Meteo + fallback weather mode, cool pouch enforcement, consented leave-at-door, rider box timers & door refusal, `/portal/heat-board`), and Routine Coach (AM/PM step rail preview, missing-step tips, start-slow active intro plans, night reminders before 22:00 IST, skin check-ins) (migrations `0053`–`0056`, `docs/BEAUTY_UPGRADES.md`).
