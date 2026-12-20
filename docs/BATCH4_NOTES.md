# Batch 4: Experience Polish — Implementation Notes

**Started from:** `before-batch4` (after `phase-10-complete` + `docs: solution audit`)

## Part F: Profile & Feedback Engines
- **DB:** `0020_batch4_profile_feedback.py` (`customer_profiles`, `product_feedback` + `hypermart_app` grants).
- **Backend:** `app/models/batch4.py`, `app/services/batch4_profile_feedback_service.py`, `app/api/v1/batch4.py` (`GET/PUT /me/profile`, `GET /me/feedback/pending`, `POST /me/feedback`, `GET /products/{slug}/insights` cached 10m in Redis), `POST /uploads/feedback-photo`, delivery `feedback_prompt` notification linking to `/feedback?order=CODE`.
- **Frontend:** `src/lib/api/batch4.ts` (`useMeProfileStore`, feedback & insights APIs), `/account/me` page, `/account` Profile Strength ring, `<ProfileInvite />` component, `/feedback` 10-second chip sheet, `"Rate items (10 sec)"` banner on `/orders/[id]`.

## Part 1: Storefront Media, Makers, Product Q&A
_Pending._

## Part 2: Beauty "People like you"
_Pending._

## Part 3: Fashion "Fit Twin" + Colour Truth
_Pending._

## Part 4: Electronics "Made for your day"
_Pending._

## Part 5: True Cost Meter + Unit Price
_Pending._

## Part 6: Beauty Routine Builder
_Pending._

## Part 7: Freshness Promise (Produce)
_Pending._

## Part 8: Rider Arrival Handshake + Guard Pass + Map Pin
_Pending._

## Part 9: Smart Slot Nudge + COD to UPI
_Pending._

## Part 10: Heavy Load Card
_Pending._

## Part W: Demo Seed, Docs & Final Verification
_Pending._
