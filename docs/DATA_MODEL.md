# PostgreSQL Database Design (`docs/DATA_MODEL.md`)

All monetary columns store integer **paise** (`BIGINT`, `1 INR = 100 paise`). All timestamps use `timestamptz` (UTC). Primary keys are `UUID` (`gen_random_uuid()`), paired with unique human-readable business codes (`order_code`, `payment_code`, etc.).

---

## 1. Schema by Module

### 1.1 Identity & Access
- **`customers`**: `id (uuid PK)`, `customer_code (text UNIQUE)`, `phone_e164 (text UNIQUE NOT NULL, PII)`, `email (text, PII)`, `full_name (text NOT NULL, PII)`, `otp_verified (bool DEFAULT false)`, `is_member (bool DEFAULT false)`, `member_since (date)`, `cod_refusals (int DEFAULT 0 CHECK >= 0)`, `created_at`, `updated_at`.
- **`staff`**: `id (uuid PK)`, `employee_code (text UNIQUE NOT NULL)`, `full_name (text NOT NULL)`, `role (text NOT NULL)`, `portal (text NOT NULL)`, `warehouse_id (uuid FK -> warehouses)`, `password_hash (text)`, `pin_hash (text)`, `totp_secret_enc (text)`, `totp_enabled (bool DEFAULT false)`, `active (bool DEFAULT true)`, `failed_attempts (int DEFAULT 0 CHECK >= 0)`, `locked_until (timestamptz)`, `created_at`, `updated_at`.
- **`roles` / `permissions`**: `role (text PK)`, `permission (text)` mapping matching `docs/PERMISSIONS.md`.
- **`sessions`**: `id (uuid PK)`, `token_hash (text UNIQUE NOT NULL)`, `subject_type ('customer' | 'staff')`, `subject_id (uuid NOT NULL)`, `ip_hash (text)`, `user_agent (text)`, `expires_at (timestamptz NOT NULL)`, `revoked_at (timestamptz)`, `created_at`. Index: `(subject_type, subject_id, expires_at)` for active session listing/revocation.
- **`otp_codes`**: `id (uuid PK)`, `phone_e164 (text NOT NULL, PII)`, `otp_hash (text NOT NULL)`, `purpose ('login' | 'cod_confirm')`, `attempts (int DEFAULT 0 CHECK >= 0)`, `expires_at (timestamptz NOT NULL)`, `consumed_at (timestamptz)`, `created_at`. Index: `(phone_e164, created_at DESC)`.
- **`login_attempts`**: `id (uuid PK)`, `subject_key (text NOT NULL)`, `subject_type (text NOT NULL)`, `success (bool NOT NULL)`, `ip_hash (text)`, `at (timestamptz DEFAULT now())`.

### 1.2 Locations & Rules
- **`cities`**: `id (text PK)`, `name (text NOT NULL)`, `state (text NOT NULL)`, `active (bool DEFAULT false)`.
- **`warehouses`**: `id (text PK e.g. 'wh-cbe-01')`, `code (text UNIQUE NOT NULL)`, `city_id (text FK -> cities)`, `name (text NOT NULL)`, `gstin (text NOT NULL)`, `same_day_cutoff (time DEFAULT '14:00')`, `active (bool DEFAULT true)`.
- **`pincodes`**: `pincode (text PK)`, `city_id (text FK -> cities)`, `warehouse_id (text FK -> warehouses)`, `area (text NOT NULL)`, `distance_band ('A'|'B'|'C')`, `serviceable (bool DEFAULT true)`, `same_day_fresh (bool DEFAULT true)`, `cod_eligible (bool DEFAULT false)`. Index: `(warehouse_id, serviceable)`.
- **`delivery_slots`**: `id (text PK)`, `label (text NOT NULL)`, `from_time (time NOT NULL)`, `to_time (time NOT NULL)`, `same_day_allowed (bool DEFAULT true)`, `allowed_handling (text[] NOT NULL)`.

### 1.3 Catalogue & Pricing
- **`categories`**: `id (text PK)`, `department (text NOT NULL)`, `name (text NOT NULL)`, `return_window_days (int NOT NULL CHECK >= 0)`.
- **`brands`**: `id (text PK)`, `name (text NOT NULL)`, `department (text NOT NULL)`.
- **`return_policies`**: `id (text PK)`, `version (int NOT NULL)`, `window_days (int NOT NULL)`, `rules_json (jsonb NOT NULL)`.
- **`tax_rates`**: `hsn_code (text PK)`, `gst_rate_pct (int NOT NULL CHECK >= 0)`, `cgst_pct (numeric)`, `sgst_pct (numeric)`, `igst_pct (numeric)`, `verified (bool DEFAULT false)` *(set `true` only after CA approval)*.
- **`products`**: `id (text PK)`, `slug (text UNIQUE NOT NULL)`, `department (text NOT NULL)`, `category_id (text FK)`, `brand_id (text FK)`, `name (text NOT NULL)`, `description (text NOT NULL)`, `hsn_code (text FK -> tax_rates)`, `return_policy_id (text FK)`, `cod_allowed (bool DEFAULT true)`, `sold_by_weight (bool DEFAULT false)`, `serial_tracked (bool DEFAULT false)`, `handling (text[] NOT NULL)`, `active (bool DEFAULT true)`, `created_at`, `updated_at`.
- **`skus`**: `id (uuid PK)`, `sku_code (text UNIQUE NOT NULL)`, `product_id (text FK -> products)`, `variant_key (text NOT NULL)`, `barcode (text UNIQUE NOT NULL)`, `attrs_json (jsonb DEFAULT '{}')`, `active (bool DEFAULT true)`, `UNIQUE(product_id, variant_key)`.
- **`prices`**: `id (uuid PK)`, `sku_id (uuid FK -> skus)`, `city_id (text FK -> cities)`, `price_paise (bigint NOT NULL CHECK > 0)`, `mrp_paise (bigint NOT NULL CHECK >= price_paise)`, `member_price_paise (bigint)`, `updated_at`. `UNIQUE(sku_id, city_id)`.
- **`offers`**: `id (text PK)`, `title (text NOT NULL)`, `offer_type ('deal'|'bundle'|'flash')`, `product_id (text FK -> products)`, `city_ids (text[] NOT NULL)`, `discount_pct (int CHECK BETWEEN 1 AND 90)`, `member_extra_pct (int DEFAULT 0)`, `starts_at (timestamptz NOT NULL)`, `ends_at (timestamptz NOT NULL)`. Index: `(starts_at, ends_at)`.

### 1.4 Inventory (Concurrency-Safe)
- **`bins`**: `id (uuid PK)`, `warehouse_id (text FK)`, `bin_code (text NOT NULL)`, `aisle (text NOT NULL)`, `zone (text NOT NULL)`, `UNIQUE(warehouse_id, bin_code)`.
- **`stock_levels`**: `id (uuid PK)`, `warehouse_id (text FK)`, `sku_id (uuid FK -> skus)`, `bin_id (uuid FK -> bins)`, `on_hand (int NOT NULL CHECK >= 0)`, `reserved (int NOT NULL CHECK >= 0)`, `picked (int NOT NULL CHECK >= 0)`, `packed (int NOT NULL CHECK >= 0)`, `damaged (int NOT NULL CHECK >= 0)`, `reorder_level (int NOT NULL DEFAULT 10)`, `version (int NOT NULL DEFAULT 1)`, `CHECK (on_hand >= reserved + picked + packed + damaged)`, `UNIQUE(warehouse_id, sku_id)`. Index: `(warehouse_id, sku_id)`.
- **`stock_batches`**: `id (uuid PK)`, `stock_level_id (uuid FK -> stock_levels)`, `batch_no (text NOT NULL)`, `mfg_date (date)`, `expiry_date (date)`, `qty (int NOT NULL CHECK >= 0)`. Index: `(stock_level_id, expiry_date ASC)` (FEFO picking).
- **`stock_movements`** *(APPEND-ONLY)*: `id (uuid PK)`, `movement_code (text UNIQUE NOT NULL)`, `source ('real'|'sample' DEFAULT 'real')`, `warehouse_id (text FK)`, `sku_id (uuid FK)`, `qty (int NOT NULL)`, `from_state (text NOT NULL)`, `to_state (text NOT NULL)`, `reason (text NOT NULL)`, `reference_code (text NOT NULL)`, `actor_id (text NOT NULL)`, `created_at (timestamptz DEFAULT now())`. Index: `(reference_code, created_at)`.
- **`stock_adjustments`**: `id (uuid PK)`, `adjustment_code (text UNIQUE NOT NULL)`, `warehouse_id (text FK)`, `sku_id (uuid FK)`, `delta (int NOT NULL CHECK <> 0)`, `reason (text NOT NULL)`, `status ('pending'|'approved'|'rejected')`, `requested_by (uuid FK -> staff)`, `decided_by (uuid FK -> staff)`, `decision_note (text)`, `created_at`, `decided_at`.

### 1.5 Shopping & Orders
- **`addresses`**: `id (uuid PK)`, `customer_id (uuid FK -> customers)`, `label ('Home'|'Work'|'Other')`, `recipient_name (text, PII)`, `phone_e164 (text, PII)`, `line1 (text, PII)`, `area (text)`, `city (text)`, `state (text)`, `pincode (text NOT NULL)`, `is_default (bool DEFAULT false)`, `created_at`.
- **`carts` / `cart_items`**: `id (uuid PK)`, `customer_id (uuid FK UNIQUE)`, `sku_id (uuid FK)`, `qty (int CHECK > 0)`, `grade ('A'|'B'|'C')`, `updated_at`.
- **`wishlists`**: `(customer_id uuid, product_id text)` composite PK.
- **`orders`**: `id (uuid PK)`, `order_code (text UNIQUE NOT NULL)`, `source ('real'|'sample' DEFAULT 'real')`, `scenario_key (text)`, `customer_id (uuid FK -> customers)`, `warehouse_id (text FK)`, `city_id (text FK)`, `address_snapshot (jsonb NOT NULL, PII)`, `slot_date (date NOT NULL)`, `slot_id (text FK)`, `payment_method (text NOT NULL)`, `payment_status (text NOT NULL)`, `status (text NOT NULL)`, `items_total_paise (bigint NOT NULL CHECK >= 0)`, `delivery_fee_paise (bigint NOT NULL CHECK >= 0)`, `cold_chain_fee_paise (bigint DEFAULT 0)`, `heavy_fee_paise (bigint DEFAULT 0)`, `cod_fee_paise (bigint DEFAULT 0)`, `discount_paise (bigint DEFAULT 0)`, `gst_included_paise (bigint NOT NULL CHECK >= 0)`, `payable_paise (bigint NOT NULL CHECK >= 0)`, `final_payable_paise (bigint NOT NULL CHECK >= 0)`, `assigned_picker_id (uuid FK)`, `assigned_packer_id (uuid FK)`, `assigned_qc_id (uuid FK)`, `assigned_partner_id (uuid FK)`, `reservation_expires_at (timestamptz)`, `created_at`, `updated_at`. Indexes: `(customer_id, created_at DESC)`, `(status, warehouse_id)`, `(reservation_expires_at) WHERE status = 'placed'`.
- **`order_items`**: `id (uuid PK)`, `order_id (uuid FK -> orders)`, `line_code (text UNIQUE NOT NULL)`, `sku_id (uuid FK -> skus)`, `qty_ordered (int NOT NULL CHECK > 0)`, `unit_price_paise (bigint NOT NULL CHECK >= 0)`, `line_total_paise (bigint NOT NULL CHECK >= 0)`, `sold_by_weight (bool DEFAULT false)`, `estimated_weight_grams (int)`, `actual_weight_grams (int)`, `picked_qty (int DEFAULT 0 CHECK >= 0)`, `short_qty (int DEFAULT 0 CHECK >= 0)`, `serial_numbers (text[])`, `item_status (text NOT NULL)`.
- **`order_status_history`** *(APPEND-ONLY)*: `id (uuid PK)`, `order_id (uuid FK -> orders)`, `from_status (text NOT NULL)`, `to_status (text NOT NULL)`, `actor_id (text NOT NULL)`, `actor_role (text NOT NULL)`, `note (text)`, `at (timestamptz NOT NULL DEFAULT now())`. Index: `(order_id, at)`.
- **`delivery_codes`**: `order_id (uuid PK FK -> orders)`, `code_hash (text NOT NULL)`, `code_enc (text NOT NULL)`, `attempts (int DEFAULT 0 CHECK BETWEEN 0 AND 5)`, `locked (bool DEFAULT false)`, `verified_at (timestamptz)`.

### 1.6 Payments, Wallet, COD, Fulfilment, Returns & Governance
- **`payments` & `payment_attempts` & `webhook_events`**: `payments` (`id uuid PK`, `payment_code UNIQUE`, `source`, `order_id FK`, `method`, `amount_paise BIGINT CHECK >= 0`, `status`, `gateway_order_id`, `gateway_payment_id`, `reference`, `created_at`, `updated_at`). `webhook_events` (`event_id text PK`, `provider 'razorpay'`, `payload_hash text`, `processed_at timestamptz`).
- **`wallet_ledger`** *(APPEND-ONLY)*: `id uuid PK`, `customer_id uuid FK`, `delta_paise BIGINT NOT NULL`, `reason text`, `reference_code text`, `created_at timestamptz`. Balance = `COALESCE(SUM(delta_paise), 0)`.
- **`picking_tasks`, `packing_tasks`, `qc_inspections`, `qc_results`, `packages`, `package_items`**: 1:1 / 1:N linked to `orders.id`, enforcing unique `package_code` (`<order_code>-P1`), `label_printed`, `sealed`, checklist JSON, and QC serial verification.
- **`delivery_assignments`, `delivery_attempts`, `proof_of_delivery`, `handover_ledger`**: Linked to `orders.id`, `partner_id`, `package_code`, `pod_object_key` (private R2 key), `handed_at`.
- **`cod_collections`, `cod_deposits`, `cod_deposit_orders`**: `expected_paise`, `collected_paise`, `difference_paise`, `deposit_code`, `status`, `verified_by`, `approved_by`.
- **`returns`, `return_items`, `return_inspections` & `refunds`**: Separate tables enforcing separate return & refund lifecycles (`source` `'cancellation' | 'return' | 'shortage' | 'weight_adjustment'`).
- **`cases`, `case_messages`, `exceptions`**: Support desk & warehouse/ops exception tracking (`PII` in customer descriptions masked in non-support exports).
- **`audit_log`** *(APPEND-ONLY)*: `id uuid PK`, `audit_code UNIQUE`, `source`, `actor_id`, `actor_role`, `action`, `entity`, `entity_code`, `before_state`, `after_state`, `reason`, `at timestamptz`. Index: `(entity, entity_code, at DESC)`.
- **`notifications`, `settings`, `id_counters`**: Notification inbox per `target_role`/`target_staff_id`, operational settings (`cod_max_order_paise`, `free_delivery_threshold_paise`, `allow_worker_self_claim`, `enforce_2fa`), and atomic daily counter rows `(counter_key PK, last_seq int)`.

### 1.7 Implemented Table Inventory (65 Tables across 16 Modules)
- **Identity (10):** `customers`, `customer_addresses`, `staff`, `roles`, `permissions`, `role_permissions`, `staff_permission_overrides`, `sessions`, `otp_codes`, `login_attempts`
- **Locations (4):** `cities`, `warehouses`, `pincodes` (`city_code` nullable for unserviceable pincodes), `delivery_slots`
- **Catalogue (9):** `categories`, `brands`, `return_policies`, `tax_rates`, `products`, `product_images`, `skus`, `prices`, `offers`
- **Inventory (6):** `bins`, `stock_levels`, `stock_batches`, `stock_movements` *(append-only)*, `stock_adjustments`, `stock_reservations`
- **Shopping (3):** `carts`, `cart_items`, `wishlists`
- **Orders (4):** `orders` (`status` excludes `"packed"`, transitions `packing -> qc_pending`), `order_items`, `order_status_history` *(append-only)*, `delivery_codes`
- **Payments (3):** `payments`, `payment_attempts`, `webhook_events`
- **Fulfilment (7):** `picking_tasks`, `picking_lines`, `packing_tasks`, `packages`, `package_items`, `qc_inspections`, `qc_results`
- **Delivery (4):** `delivery_assignments`, `delivery_attempts`, `proof_of_delivery`, `handover_ledger`
- **COD (3):** `cod_collections`, `cod_deposits`, `cod_deposit_orders`
- **Wallet (1):** `wallet_ledger` *(append-only)*
- **Returns (3):** `returns`, `return_items`, `return_inspections`
- **Refunds (1):** `refunds`
- **Support (2):** `support_cases`, `case_messages`
- **Operations (1):** `exceptions`
- **Governance (4):** `audit_log` *(append-only)*, `notifications`, `settings`, `id_sequences` (`next_daily_order_code`, `next_business_code`)

---

## 2. Concurrency, Append-Only, PII & Sequences

1. **Overselling Prevention & 15-Minute Expiry:** `POST /api/v1/checkout` opens a DB transaction, locks target `stock_levels` rows with `SELECT ... FOR UPDATE` ordered by `sku_id` (deadlock-free), verifies `(on_hand - reserved - picked - packed - damaged) >= qty`, increments `reserved`, and sets `orders.reservation_expires_at = NOW() + INTERVAL '15 minutes'`. An ARQ periodic job expires unpaid `placed` orders past `reservation_expires_at`, transitions them to `cancelled`, and decrements `reserved`.
2. **Atomic Business Codes:** A PostgreSQL helper `next_business_code(prefix, date)` performs `INSERT INTO id_counters ... ON CONFLICT DO UPDATE SET last_seq = last_seq + 1 RETURNING last_seq` inside the active transaction to yield sequential `HM-YYMMDD-NNNN`, `PAY-NNNN`, `REF-NNNN`, etc., with zero duplicates.
3. **Append-Only Enforcement:** `stock_movements`, `audit_log`, `wallet_ledger`, and `order_status_history` have `REVOKE UPDATE, DELETE` for the `hypermart_app` least-privilege application role (which also lacks `CREATE`/DDL rights on `public`), plus a `BEFORE UPDATE OR DELETE` trigger (`prevent_append_only_mutation()`) raising SQLSTATE `42501` even for privileged sessions. Migrations run separately under `MIGRATION_DATABASE_URL` (owner role).
4. **DPDP PII Tagging & Masking:** `customers.{phone_e164, email, full_name}`, `addresses.{recipient_name, phone_e164, line1}`, and `orders.address_snapshot` are classified PII. Non-support/non-delivery API serializers mask phones (`******0001`); unmasked views emit an `audit_log` entry (`customer.view_contact`).

---

## 3. ER Diagram (Core Order & Stock Flow)

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : places
    WAREHOUSES ||--o{ STOCK_LEVELS : holds
    SKUS ||--o{ STOCK_LEVELS : tracks
    ORDERS ||--|{ ORDER_ITEMS : contains
    ORDERS ||--o{ ORDER_STATUS_HISTORY : logs
    ORDERS ||--|| PAYMENTS : settles
    ORDERS ||--o{ PICKING_TASKS : spawns
    ORDERS ||--o{ PACKING_TASKS : spawns
    ORDERS ||--o{ PACKAGES : packs
    ORDERS ||--o{ QC_INSPECTIONS : checks
    ORDERS ||--o{ DELIVERY_ASSIGNMENTS : dispatches
    ORDERS ||--o| COD_COLLECTIONS : collects
    ORDERS ||--o{ RETURNS : raises
    ORDERS ||--o{ REFUNDS : issues
```

---

## 4. Frontend (`hmTypes.ts`) → PostgreSQL & Rupee/Paise Mapping

| Frontend (`src/store/hmTypes.ts`) | PostgreSQL Table.Column | Conversion |
|---|---|---|
| `HmOrder.id` | `orders.order_code` | String code (`HM-YYMMDD-NNNN`); internal `orders.id` is UUID |
| `HmOrder.amounts.*` (integer ₹) | `orders.*_paise` (`BIGINT`) | `paise = Math.round(rupees * 100)` / `rupees = paise / 100` |
| `HmOrderLine.unitPrice` / `lineTotal` | `order_items.unit_price_paise` / `line_total_paise` | `× 100` on write, `÷ 100` on API client read |
| `HmStockRecord` (`onHand`, `reserved`, `picked`, `packed`, `damaged`) | `stock_levels.*` | Direct integers; `available` is computed column/expression |
| `HmOrder.deliveryCode` | `delivery_codes.{code_hash, code_enc}` | Hashed for verify; encrypted copy decrypted only for order owner |
| `HmRefund.recordSource` | `refunds.source_kind` (`'real' \| 'sample'`) | Mapped alongside `source` (`'cancellation' \| ...`) |

---

## 5. Migration Order & Seed Loading

1. **Migration Order:** `(1) cities, warehouses, pincodes, delivery_slots` → `(2) tax_rates, return_policies, categories, brands, products, skus, prices, offers` → `(3) customers, addresses, staff, roles, permissions, sessions, otp_codes` → `(4) bins, stock_levels, stock_batches` → `(5) orders, order_items, order_status_history, delivery_codes, payments, payment_attempts, webhook_events` → `(6) picking_tasks, packing_tasks, packages, qc_inspections, delivery_assignments, handover_ledger, cod_collections, cod_deposits` → `(7) returns, refunds, wallet_ledger, cases, exceptions, audit_log, notifications, settings, id_counters`.
2. **Seed Loading:**
   - `seed/master-data.json` loads idempotently via Alembic/CLI seed upsert into tables `(1)`–`(4)` + staff accounts (PIN/password hashes generated from env/KMS, never read from JSON).
   - `seed/sample-orders.json` is replayed through real FastAPI service/endpoint calls (`source = 'sample'`) so all stock movements, payments, COD deposits, refunds, and audit logs match live production invariants.
