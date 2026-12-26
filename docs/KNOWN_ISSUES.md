# HyperMart — Known Issues & Pre-Launch Client Placeholders

**Last Updated:** 2026-12-20 (Phase 10)

## 1. Open Technical Items (Non-Blocking for Dev / Staging)
1. **Production Object Storage (`backend/app/services/storage_service.py`)**: `LocalStorage` writes to `backend/uploads/` for development/test; `S3Storage` (boto3, `STORAGE_BACKEND=s3`) is built and tested against a local MinIO container; it needs the client's bucket and keys and one staging test before go-live (see `DEPLOY_CHECKLIST.md` section 8).
2. **Main Frontend Bundle (`dist/assets/index-*.js`)**: Reduced from `907.71 kB` to `828.93 kB` (`245.52 kB` gzip) by lazy-loading the 4 staff portal layouts; Vite still emits a >500 kB chunk warning because shared storefront/UI dependencies live in the main entry chunk.

## 2. Client Placeholders Pending Business Details
- **Tax Invoice Seller Identity (`backend/app/services/invoice_pdf.py`)**: Replace placeholder seller legal name, GSTIN, and Coimbatore warehouse/registered address with the client's final registered entity details.
- **Customer Support Contact Info (`src/pages/help/`, `src/components/layout/Footer.tsx`)**: Replace demo support phone number, support email, and Grievance Officer contact details with live production contacts.
- **Legal Documents**: Terms of Use, Privacy Policy, Return Policy, and Grievance Officer disclosures require client legal review before go-live.
- **MSG91 SMS & DLT Templates**: `OTP_DELIVERY_MODE=msg91` requires production MSG91 API credentials and DLT-approved template IDs.
- **Razorpay Live KYC & Keys**: Razorpay currently runs in TEST/mock mode (`rzp_test_*`); live keys and webhook secret must be provisioned after Razorpay KYC approval.
- **Production Email (`EMAIL_DELIVERY_MODE`)**: Configure production SMTP / Resend credentials and verified sender domain (`EMAIL_FROM`).

## Pillow CVE-2026-137940 (GHSA-rr9w-vmjp-9cg9) — open, accepted for the Round 2 tag
- `pillow 13.0.0` is the latest release and has no fixed version yet.
- It affects `ImageMath` divide/modulo only (a crafted TIFF can crash the process). HyperMart never calls `ImageMath`; Pillow is used only for resize, thumbnail and EXIF strip in `storage_service`.
- `backend:security` (`pip_audit`) keeps reporting it on purpose. There is no ignore entry.
- Recheck before every deploy and upgrade Pillow as soon as a fixed release ships.
