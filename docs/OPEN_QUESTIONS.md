# Open Questions & Code-vs-Spec Conflicts

## 1. Client & CA Business Confirmations

- **COD Pincode List (`B8`):** Exact list of Coimbatore pincodes within ~20 km of `wh-cbe-01` eligible for Cash on Delivery (currently using placeholder flags in `src/data/locations.ts`).
- **GST on Ancillary Fees (`B4`):** CA to confirm whether GST applies to delivery fees, COD fee (`₹25`), cold-chain fee (`₹15`), heavy-item fee (`₹99`), gift-wrap fee (`₹30`), and installation fee, and confirm all HSN/SAC codes before flipping `tax_rates.verified = true`.
- **COD Fee & Order Limit (`B8`):** Confirm final COD fee amount (`₹25` in current rules) and confirm whether `maxOrderValue` remains disabled by default (see conflict below).
- **Wallet Regulatory Classification (`B3`):** Client CA to confirm closed-loop credit/wallet treatment under RBI prepaid payment guidelines before enabling customer-visible wallet cash-equivalent flows.
- **Launch Feature Scope (`E`):** Confirm which optional modules ship at launch:
  - HyperMart Rewards yearly membership (`₹299/yr` trial/pricing)
  - Occasion wear rentals
  - Gift wrap & price-hiding
  - Electronics installation booking & two-person delivery
- **Fashion Clearance Return Rules (`B9`):** Confirm whether discounted clearance apparel is non-returnable or follows the 3-day window.
- **Assumptions Sign-Off (`B6`/`B7`/`B9`):** Confirm stage-based cancellation authorities, auto-substitution/refund rules on post-order stockouts, and category return windows (`fresh: complaint-only`, `packed food: 1d`, `beauty: 3d sealed`, `fashion: 3d`, `electronics: 5d + serial`).
- **Third-Party Onboarding (`E`):** Initiate MSG91 DLT sender ID/template registration and Razorpay live business KYC early so Phase 6/7 integration is not blocked.

## 2. Technical & Code-vs-Spec Conflicts

| Topic | Spec / Appendix Rule | Current Frontend Code Behaviour | Recommended Answer |
|---|---|---|---|
| **COD Order-Value Limit** | `B8`: No order-value limit by default; configurable limit (default off). | `src/mocks/rules.ts` sets `codRules.maxOrderValue = 10000` (active in `src/lib/delivery.ts`). | **Resolved (`DECISIONS.md` §I):** Store `cod_max_order_paise` nullable (`NULL` = no limit by default); update frontend at switch-over. |
| **Weight-Adjustment Credit Timing** | `B2`: Credit/refund created automatically after **packing**. | `src/lib/orderFlow.ts` records `actualWeightGrams` and creates `weight_adjustment` refund at `completePicking` (before packing). | **Resolved (`DECISIONS.md` §I):** Finalised at packing completion in backend. |
| **Checkout API Module Split** | `docs/DECISIONS.md` initially cited `src/lib/api/checkout.ts` (`submitCheckout`). | `src/lib/api/checkout.ts` exists AND `src/lib/api/orders.ts` (`placeOrder`) actually runs checkout. | **Resolved (`DECISIONS.md` §I):** One canonical backend endpoint (`POST /api/v1/checkout`); merge frontend paths at switch-over. |
| **Product SEO** | Migrated to client-rendered Vite SPA. | No SSR HTML for `/product/:slug`. | Add pre-rendering / dynamic meta proxy for product pages post-launch if organic search indexing is required. |
| **Delivery-Code Hashing** | `D`: Delivery codes stored hashed, never plain/logged. | Browser store keeps 4-digit `deliveryCode` on `HmOrder` for customer display + DL-501 check. | **Resolved (`DECISIONS.md` §I):** Stored hashed (`code_hash`) for verify + encrypted (`code_enc`) revealed only to the order's customer. |
| **Offer Discount Rounding (Rupee vs Paise)** | `DECISIONS.md` §A: Money stored & calculated in integer paise (`ROUND_HALF_UP`). | `src/lib/pricing.ts` rounds percentage offer prices to whole rupees (`Math.round`), differing by up to `₹1` (`100` paise) on fractional-rupee discounts (e.g., `25668` paise vs `₹257`). | **Recommend:** Keep backend paise-level `ROUND_HALF_UP` as authoritative; when the frontend switches to `VITE_DATA_SOURCE=api` in Phase 9, display backend `priceInfo` / `/pricing/quote` directly. |
