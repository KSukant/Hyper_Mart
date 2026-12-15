# Backend Engineering Rules (`backend/AGENTS.md`)

1. **Read First:** Read `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `docs/API_CONTRACT.md`, `docs/PERMISSIONS.md`, and `docs/STATE_MACHINES.md` before changing backend code.
2. **Strict Layering:**
   - Routers (`app/api/`): thin HTTP layer only (`auth dependency -> permission dependency -> Pydantic validation -> service call -> envelope response`).
   - Services (`app/services/`): business rules, state-machine checks, ownership/scope validation, one database transaction per write request.
   - Repositories (`app/repositories/`): parameterised SQLAlchemy/ORM queries only; zero raw SQL string interpolation.
3. **Audited Staff Writes:** Every staff mutation enforces permission, scope/ownership, and allowed state transition, and writes status history, an immutable `audit_log` entry, and notifications/events inside the **same** database transaction.
4. **Money, Time & IDs:** Money is integer **paise** (`int` / `BIGINT`); timestamps are timezone-aware **UTC** (`timestamptz`); primary keys are **UUID** paired with atomic sequence-generated business codes (`HM-YYMMDD-NNNN`, `PAY-...`, `REF-...`).
5. **Secrets & PII Hygiene:** Never log or return secrets, OTPs, PINs, passwords, delivery codes, or full payment details. Mask phone numbers in logs and non-Support/Delivery views.
6. **Frontend Contract Compatibility:** Match `docs/API_CONTRACT.md` (`{ "ok": true, "data": ... }` and `{ "ok": false, "error": { "code": ..., "message": ..., "requestId": ... } }`). Customer storefront UI is frozen; backend work must not require visual changes.
7. **Verification Before Commit:** Always run `ruff check`, `ruff format --check`, `mypy app`, and `pytest` inside `backend/`, and add tests (happy path, forbidden/403, validation/422, invalid transition/409) for every new endpoint.
