"""Single machine-readable source of truth for roles, permissions, scopes, and locked rules."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from app.core.errors import AppError

Scope = Literal["all", "own_warehouse", "assigned_only", "own_records"]
VALID_SCOPES: frozenset[str] = frozenset({"all", "own_warehouse", "assigned_only", "own_records"})
PROD_DISABLED_PERMISSIONS: frozenset[str] = frozenset({"samples.manage", "activity.reset"})


@dataclass(frozen=True, slots=True)
class RoleDef:
    code: str
    label: str
    portal: str
    tier: int
    description: str


@dataclass(frozen=True, slots=True)
class PermissionDef:
    code: str
    module: str
    description: str
    locked: bool = False
    locked_reason: str | None = None


ROLE_DEFS: tuple[RoleDef, ...] = (
    RoleDef("customer", "Customer", "storefront", 3, "Authenticated storefront shopper"),
    RoleDef("super_admin", "Super Admin", "admin", 1, "Full Admin control"),
    RoleDef("catalogue_manager", "Catalogue Manager", "admin", 2, "Products, brands, promotions"),
    RoleDef("support_lead", "Support Lead", "support", 2, "All support desks and escalations"),
    RoleDef("support_agent", "Support Agent", "support", 2, "Cases, complaints, returns, warranty"),
    RoleDef(
        "finance_manager", "Finance Manager", "finance", 1, "Ledger, refund release, COD settlement"
    ),
    RoleDef(
        "finance_executive",
        "Finance Executive",
        "finance",
        1,
        "Ledger, refund review, COD verify",
    ),
    RoleDef("operations_manager", "Operations Manager", "operations", 2, "Release, hold, assign"),
    RoleDef(
        "warehouse_manager", "Warehouse Manager", "warehouse", 2, "Allocation, exceptions, handover"
    ),
    RoleDef("picker", "Picker", "warehouse", 3, "Assigned picking tasks"),
    RoleDef("packer", "Packer", "warehouse", 3, "Assigned packing tasks"),
    RoleDef(
        "quality_checker", "Quality Checker", "warehouse", 3, "Assigned QC and return inspection"
    ),
    RoleDef("inventory_officer", "Inventory Officer", "warehouse", 3, "Stock receipt and counts"),
    RoleDef("delivery_partner", "Delivery Partner", "delivery", 3, "Assigned deliveries and COD"),
    RoleDef(
        "order_assistant",
        "Order Assistant",
        "operations",
        2,
        "Phone orders only: customer lookup, OTP confirmation, payment links",
    ),
)

STAFF_ROLES: frozenset[str] = frozenset(r.code for r in ROLE_DEFS if r.code != "customer")

PERMISSION_DEFS: tuple[PermissionDef, ...] = (
    # Orders
    PermissionDef("order.place", "orders", "Place customer checkout orders"),
    PermissionDef("order.cancel.own", "orders", "Cancel own pre-release order"),
    PermissionDef("order.edit.self", "orders", "Edit own order or add items within the window"),
    PermissionDef("substitution.decide.self", "orders", "Decide live substitutions on own orders"),
    PermissionDef(
        "fulfilment.substitution.offer", "fulfilment", "Mark short and offer substitutions"
    ),
    PermissionDef("substitution.monitor", "orders", "Monitor substitution requests"),
    PermissionDef("ops.calltask.manage", "orders", "Manage operations call tasks"),
    PermissionDef("order.cancel.pre_pack", "orders", "Cancel pre-pack orders with reason"),
    PermissionDef(
        "order.cancel.post_pack", "orders", "Cancel packed/dispatched orders with reason"
    ),
    PermissionDef("order.release", "orders", "Release confirmed orders to warehouse"),
    PermissionDef("order.hold", "orders", "Place orders on hold"),
    # Fulfilment
    PermissionDef("task.pick.assign", "fulfilment", "Assign warehouse staff to orders"),
    PermissionDef(
        "task.pick.complete", "fulfilment", "Execute and complete assigned picking tasks"
    ),
    PermissionDef(
        "task.pack.complete", "fulfilment", "Execute and complete assigned packing tasks"
    ),
    PermissionDef("qc.decide", "fulfilment", "Pass, fail, or hold assigned QC inspections"),
    PermissionDef("exception.resolve", "fulfilment", "Resolve warehouse/fulfilment exceptions"),
    PermissionDef(
        "dispatch.handover", "fulfilment", "Confirm package handover to delivery partner"
    ),
    PermissionDef("fulfilment.board.view", "fulfilment", "View warehouse readiness board & bays"),
    PermissionDef(
        "fulfilment.checklist.complete", "fulfilment", "Complete packing checklist & seal package"
    ),
    PermissionDef("fulfilment.picklist.print", "fulfilment", "Print own assigned pick list PDF"),
    PermissionDef(
        "fulfilment.batch.override", "fulfilment", "Override FEFO pick batch with reason"
    ),
    PermissionDef("inventory.disposal.manage", "inventory", "Manage expired batch disposal tasks"),
    PermissionDef("inventory.expiry.view", "inventory", "View warehouse expiry summary"),
    PermissionDef("delivery.fee.manage", "settings", "Manage distance-based delivery fee tiers"),
    PermissionDef("addresses.distance.recompute", "settings", "Recompute address road distances"),
    PermissionDef(
        "warehouse.reports.view",
        "fulfilment",
        "View warehouse readiness and late-pack reports",
    ),
    PermissionDef(
        "warehouse.config.manage",
        "fulfilment",
        "Manage packing checklists, bays, and travel times",
    ),
    PermissionDef(
        "refurb.manage", "catalogue", "Intake, inspect, grade, and list refurbished units"
    ),
    PermissionDef("regional.manage", "catalogue", "Manage regional tags and search synonyms"),
    PermissionDef(
        "installation.manage",
        "support",
        "Manage appliance installation tickets, fit checks, and terms",
    ),
    PermissionDef("beauty.content.edit", "catalogue", "Edit product and SKU beauty details"),
    PermissionDef("food.content.edit", "catalogue", "Edit product food details"),
    PermissionDef("brand.documents.manage", "catalogue", "Upload and list brand documents"),
    PermissionDef("brand.documents.verify", "catalogue", "Verify or reject brand documents"),
    PermissionDef("batch.qc.record", "fulfilment", "Record beauty batch seal/QC checks"),
    PermissionDef("seal.print", "fulfilment", "Print genuine authenticity seals"),
    PermissionDef("seal.apply", "fulfilment", "Apply and scan genuine seals on packages"),
    PermissionDef("auth_claim.manage", "support", "Manage authenticity claims"),
    PermissionDef("auth_claim.decide", "support", "Decide authenticity claim outcomes"),
    PermissionDef("batch.hold.manage", "inventory", "Hold or release stock batches"),
    PermissionDef("heat.manage", "operations", "Manage heat-safe delivery weather mode"),
    PermissionDef("consent.texts.manage", "governance", "Manage versioned consent texts"),
    PermissionDef("heat.board.view", "operations", "View heat-safe delivery ops board"),
    # Delivery
    PermissionDef("delivery.assign", "delivery", "Assign delivery partner to dispatchable orders"),
    PermissionDef("delivery.complete", "delivery", "Verify delivery code and mark delivered"),
    PermissionDef(
        "delivery.fail_disposition", "delivery", "Decide reattempt or RTO on failed delivery"
    ),
    # COD
    PermissionDef("cod.collect", "cod", "Record COD cash collection on delivery"),
    PermissionDef("cod.protection.manage", "cod", "Manage COD trust tiers and overrides"),
    PermissionDef("cod.deposit.submit", "cod", "Submit COD deposit batch"),
    PermissionDef("cod.deposit.verify", "cod", "Verify COD deposit batch"),
    PermissionDef(
        "cod.settlement.approve",
        "cod",
        "Approve final COD settlement",
        locked=True,
        locked_reason="Finance Manager only (locked separation of duties)",
    ),
    # Refunds
    PermissionDef("refund.prepare", "refunds", "Review refund requests"),
    PermissionDef(
        "refund.approve",
        "refunds",
        "Approve refund payouts",
        locked=True,
        locked_reason="Finance Manager only (Finance Executive forbidden)",
    ),
    PermissionDef(
        "refund.release",
        "refunds",
        "Release final refund payouts",
        locked=True,
        locked_reason="Finance Manager only (locked separation of duties)",
    ),
    # Returns
    PermissionDef("returns.request.self", "returns", "Request returns and exchanges on own orders"),
    PermissionDef("returns.pickup.check", "returns", "Scan return QR and run the pickup checklist"),
    PermissionDef("returns.qc", "returns", "Quality-check returned items and decide pass or fail"),
    PermissionDef("returns.partial_refund", "returns", "Offer a partial refund after a failed QC"),
    PermissionDef("returns.policy.manage", "returns", "Create return policies and new versions"),
    # Accessory fit
    PermissionDef(
        "fitdevice.manage.self", "catalogue", "Manage own saved phones and laptops for fit checks"
    ),
    PermissionDef(
        "compat.manage", "catalogue", "Edit device models and the accessory compatibility matrix"
    ),
    PermissionDef("compat.requests.view", "catalogue", "See which fit checks customers asked for"),
    PermissionDef("return.approve", "returns", "Approve or reject customer return requests"),
    PermissionDef("return.pickup", "returns", "Collect and handover reverse pickups"),
    PermissionDef("return.inspect", "returns", "Inspect returned items for restock or damage"),
    # Support
    PermissionDef("case.reply", "support", "Reply to support cases"),
    PermissionDef("case.escalate", "support", "Manage escalated support cases"),
    PermissionDef("damage.decide", "support", "Decide transit damage and serial mismatch claims"),
    PermissionDef("warranty.manage", "support", "Manage electronics warranty claims"),
    PermissionDef(
        "customer.view_contact", "support", "Reveal unmasked customer contact details (audited)"
    ),
    # Inventory
    PermissionDef("stock.receive", "inventory", "Receive inbound warehouse goods"),
    PermissionDef("stock.adjust.request", "inventory", "Request inventory stock adjustments"),
    PermissionDef("stock.adjust.approve", "inventory", "Approve or reject stock adjustments"),
    # Catalogue
    PermissionDef("catalogue.edit", "catalogue", "Edit catalogue products and categories"),
    PermissionDef("price.edit", "catalogue", "Edit product pricing and promotions"),
    PermissionDef(
        "price.approve",
        "catalogue",
        "Approve or reject large price change requests",
    ),
    # Admin & System
    PermissionDef("settings.manage", "admin", "Update operational settings"),
    PermissionDef(
        "staff.manage",
        "admin",
        "Manage staff accounts and roles",
        locked=True,
        locked_reason="Super Admin must retain staff.manage",
    ),
    PermissionDef(
        "staff.sessions.manage",
        "admin",
        "View and revoke staff sessions",
        locked=True,
        locked_reason="Super Admin only",
    ),
    PermissionDef(
        "staff.secret.reset",
        "admin",
        "Reset staff passwords or PINs",
        locked=True,
        locked_reason="Super Admin only",
    ),
    PermissionDef(
        "staff.unlock",
        "admin",
        "Unlock locked staff accounts",
        locked=True,
        locked_reason="Super Admin only",
    ),
    PermissionDef(
        "rbac.manage",
        "admin",
        "Manage role grants and staff permission overrides",
        locked=True,
        locked_reason="Super Admin only and must retain rbac.manage",
    ),
    PermissionDef("audit.view", "admin", "Read system audit logs"),
    PermissionDef("subscriptions.view", "operations", "View Morning Basket subscriptions"),
    # Phone orders
    PermissionDef("phone_orders.create", "phone_orders", "Create and confirm phone orders"),
    PermissionDef("phone_orders.view_own", "phone_orders", "View own phone orders"),
    PermissionDef("phone_orders.view_all", "phone_orders", "View all phone orders"),
    PermissionDef("phone_orders.reports", "phone_orders", "View phone order reports"),
    PermissionDef(
        "customers.lookup_by_phone",
        "customers",
        "Look up masked customer summary by phone number",
    ),
    PermissionDef(
        "customers.create_basic",
        "customers",
        "Create a basic customer profile during a phone order",
    ),
    # Bank transfer & payment matching (Round 3A Part 1)
    PermissionDef("bank.import", "finance", "Upload bank statement CSVs"),
    PermissionDef("bank.match", "finance", "Match or ignore bank statement lines"),
    PermissionDef(
        "bank.match.approve",
        "finance",
        "Approve or reject manual bank matches above threshold (Finance Manager only)",
    ),
    PermissionDef("bank.view", "finance", "View bank transfer expectations and reconciliation"),
    # Offers & Reorder (Round 3A Part 2)
    PermissionDef(
        "offers.forecast", "catalogue", "Run sale forecast and view live offer telemetry"
    ),
    PermissionDef("reorder.manage", "inventory", "View, order, and dismiss reorder suggestions"),
    # Business (B2B) accounts & quotes (Round 3A Part 3)
    PermissionDef("b2b.approve", "b2b", "Approve, reject, or suspend business accounts"),
    PermissionDef("b2b.quote.price", "b2b", "Price, send, or cancel B2B quotes"),
    PermissionDef("b2b.view", "b2b", "View business applications and B2B quotes"),
    PermissionDef(
        "samples.manage",
        "system",
        "Load or remove sample orders (non-prod)",
        locked=True,
        locked_reason="Super Admin only; disabled in production",
    ),
    PermissionDef(
        "activity.reset",
        "system",
        "Reset activity data (non-prod)",
        locked=True,
        locked_reason="Super Admin only; disabled in production",
    ),
)

PERMISSION_BY_CODE: dict[str, PermissionDef] = {p.code: p for p in PERMISSION_DEFS}

ROLE_GRANTS: dict[str, dict[str, Scope]] = {
    "super_admin": {
        "compat.manage": "all",
        "compat.requests.view": "all",
        "returns.policy.manage": "all",
        "beauty.content.edit": "all",
        "food.content.edit": "all",
        "brand.documents.manage": "all",
        "brand.documents.verify": "all",
        "seal.print": "all",
        "seal.apply": "all",
        "auth_claim.manage": "all",
        "auth_claim.decide": "all",
        "batch.hold.manage": "all",
        "heat.manage": "all",
        "consent.texts.manage": "all",
        "heat.board.view": "all",
        "inventory.disposal.manage": "all",
        "fulfilment.batch.override": "all",
        "inventory.expiry.view": "all",
        "delivery.fee.manage": "all",
        "addresses.distance.recompute": "all",
        "catalogue.edit": "all",
        "price.edit": "all",
        "price.approve": "all",
        "settings.manage": "all",
        "staff.manage": "all",
        "staff.sessions.manage": "all",
        "staff.secret.reset": "all",
        "staff.unlock": "all",
        "rbac.manage": "all",
        "audit.view": "all",
        "subscriptions.view": "all",
        "cod.protection.manage": "all",
        "damage.decide": "all",
        "warranty.manage": "all",
        "substitution.monitor": "all",
        "ops.calltask.manage": "all",
        "samples.manage": "all",
        "activity.reset": "all",
        "phone_orders.create": "all",
        "phone_orders.view_own": "all",
        "phone_orders.view_all": "all",
        "phone_orders.reports": "all",
        "customers.lookup_by_phone": "all",
        "customers.create_basic": "all",
        "bank.view": "all",
        "offers.forecast": "all",
        "reorder.manage": "all",
        "b2b.approve": "all",
        "b2b.quote.price": "all",
        "b2b.view": "all",
    },
    "catalogue_manager": {
        "compat.manage": "all",
        "compat.requests.view": "all",
        "returns.policy.manage": "all",
        "beauty.content.edit": "all",
        "food.content.edit": "all",
        "brand.documents.manage": "all",
        "catalogue.edit": "all",
        "price.edit": "all",
        "price.approve": "all",
        "phone_orders.view_all": "all",
        "phone_orders.reports": "all",
        "offers.forecast": "all",
    },
    "support_lead": {
        "compat.requests.view": "all",
        "returns.partial_refund": "all",
        "ops.calltask.manage": "all",
        "order.cancel.pre_pack": "all",
        "return.approve": "all",
        "case.reply": "all",
        "case.escalate": "all",
        "damage.decide": "all",
        "warranty.manage": "all",
        "audit.view": "all",
        "customer.view_contact": "all",
        "b2b.view": "all",
        "installation.manage": "all",
        "auth_claim.manage": "all",
        "auth_claim.decide": "all",
    },
    "support_agent": {
        "order.cancel.pre_pack": "all",
        "return.approve": "all",
        "case.reply": "all",
        "warranty.manage": "all",
        "customer.view_contact": "all",
        "customers.lookup_by_phone": "all",
        "installation.manage": "all",
        "auth_claim.manage": "all",
    },
    "finance_manager": {
        "returns.partial_refund": "all",
        "cod.deposit.verify": "all",
        "cod.settlement.approve": "all",
        "refund.prepare": "all",
        "refund.approve": "all",
        "refund.release": "all",
        "audit.view": "all",
        "bank.import": "all",
        "bank.match": "all",
        "bank.match.approve": "all",
        "bank.view": "all",
        "b2b.approve": "all",
        "b2b.view": "all",
    },
    "finance_executive": {
        "cod.deposit.verify": "all",
        "refund.prepare": "all",
        "bank.import": "all",
        "bank.match": "all",
        "bank.view": "all",
        "b2b.view": "all",
    },
    "operations_manager": {
        "substitution.monitor": "all",
        "ops.calltask.manage": "all",
        "order.cancel.pre_pack": "all",
        "order.cancel.post_pack": "all",
        "order.release": "all",
        "order.hold": "all",
        "exception.resolve": "all",
        "delivery.assign": "all",
        "delivery.fail_disposition": "all",
        "subscriptions.view": "all",
        "cod.protection.manage": "all",
        "damage.decide": "all",
        "warranty.manage": "all",
        "audit.view": "all",
        "phone_orders.view_all": "all",
        "phone_orders.reports": "all",
        "offers.forecast": "all",
        "b2b.quote.price": "all",
        "b2b.view": "all",
        "fulfilment.board.view": "all",
        "warehouse.reports.view": "all",
        "installation.manage": "all",
        "heat.manage": "all",
        "heat.board.view": "all",
        "inventory.expiry.view": "all",
        "delivery.fee.manage": "all",
        "addresses.distance.recompute": "all",
    },
    "warehouse_manager": {
        "returns.qc": "own_warehouse",
        "fulfilment.substitution.offer": "own_warehouse",
        "task.pick.assign": "own_warehouse",
        "exception.resolve": "own_warehouse",
        "dispatch.handover": "own_warehouse",
        "stock.adjust.approve": "own_warehouse",
        "reorder.manage": "own_warehouse",
        "fulfilment.board.view": "own_warehouse",
        "fulfilment.checklist.complete": "own_warehouse",
        "fulfilment.picklist.print": "own_warehouse",
        "warehouse.reports.view": "own_warehouse",
        "warehouse.config.manage": "own_warehouse",
        "refurb.manage": "own_warehouse",
        "batch.qc.record": "own_warehouse",
        "seal.print": "own_warehouse",
        "seal.apply": "own_warehouse",
        "batch.hold.manage": "own_warehouse",
        "heat.board.view": "own_warehouse",
        "inventory.disposal.manage": "own_warehouse",
        "fulfilment.batch.override": "own_warehouse",
        "inventory.expiry.view": "own_warehouse",
    },
    "picker": {
        "fulfilment.substitution.offer": "own_warehouse",
        "task.pick.complete": "assigned_only",
        "fulfilment.board.view": "own_warehouse",
        "fulfilment.picklist.print": "own_warehouse",
        "inventory.expiry.view": "own_warehouse",
    },
    "packer": {
        "task.pack.complete": "assigned_only",
        "fulfilment.board.view": "own_warehouse",
        "fulfilment.checklist.complete": "own_warehouse",
        "seal.print": "own_warehouse",
        "seal.apply": "own_warehouse",
        "inventory.expiry.view": "own_warehouse",
    },
    "quality_checker": {
        "returns.qc": "own_warehouse",
        "qc.decide": "assigned_only",
        "return.inspect": "own_warehouse",
        "fulfilment.board.view": "own_warehouse",
        "refurb.manage": "own_warehouse",
        "batch.qc.record": "own_warehouse",
        "inventory.expiry.view": "own_warehouse",
    },
    "inventory_officer": {
        "stock.receive": "own_warehouse",
        "stock.adjust.request": "own_warehouse",
        "reorder.manage": "own_warehouse",
        "fulfilment.board.view": "own_warehouse",
        "inventory.disposal.manage": "own_warehouse",
        "inventory.expiry.view": "own_warehouse",
    },
    "delivery_partner": {
        "returns.pickup.check": "assigned_only",
        "delivery.complete": "assigned_only",
        "cod.collect": "assigned_only",
        "cod.deposit.submit": "own_records",
        "return.pickup": "assigned_only",
        "customer.view_contact": "assigned_only",
    },
    "order_assistant": {
        "phone_orders.create": "own_records",
        "phone_orders.view_own": "own_records",
        "customers.lookup_by_phone": "all",
        "customers.create_basic": "all",
        "customer.view_contact": "all",
    },
}

LOCKED_ROLE_PAIRS: frozenset[tuple[str, str]] = frozenset(
    {
        ("finance_manager", "cod.settlement.approve"),
        ("finance_manager", "refund.approve"),
        ("finance_manager", "refund.release"),
        ("super_admin", "staff.manage"),
        ("super_admin", "staff.sessions.manage"),
        ("super_admin", "staff.secret.reset"),
        ("super_admin", "staff.unlock"),
        ("super_admin", "rbac.manage"),
        ("super_admin", "samples.manage"),
        ("super_admin", "activity.reset"),
    }
)


def is_locked_rule_violation(role_code: str, perm_code: str, *, allow: bool) -> str | None:
    """Return the violated locked rule name if (role, perm, allow) breaks a safety rule."""
    if allow:
        if (
            perm_code in ("refund.release", "cod.settlement.approve")
            and role_code != "finance_manager"
        ):
            return f"FINANCE_MANAGER_ONLY ({perm_code})"
        if role_code == "finance_executive" and perm_code in (
            "refund.approve",
            "refund.release",
            "cod.settlement.approve",
        ):
            return f"FINANCE_EXEC_RESTRICTED ({perm_code})"
        if role_code == "delivery_partner" and perm_code in (
            "cod.settlement.approve",
            "cod.deposit.verify",
        ):
            return f"DELIVERY_PARTNER_RESTRICTED ({perm_code})"
        if role_code in ("support_lead", "support_agent") and (
            perm_code.startswith("stock.") or perm_code == "refund.release"
        ):
            return f"SUPPORT_NO_STOCK_OR_RELEASE ({perm_code})"
        if perm_code in PROD_DISABLED_PERMISSIONS and role_code != "super_admin":
            return f"SUPER_ADMIN_ONLY_SAMPLES_RESET ({perm_code})"
        if (
            perm_code
            in (
                "staff.manage",
                "staff.sessions.manage",
                "staff.secret.reset",
                "staff.unlock",
                "rbac.manage",
            )
            and role_code != "super_admin"
        ):
            return f"SUPER_ADMIN_ONLY_STAFF_SECURITY ({perm_code})"
    else:
        if role_code == "super_admin" and perm_code in ("staff.manage", "rbac.manage"):
            return f"SUPER_ADMIN_KEEP_ADMIN_CORE ({perm_code})"
    return None


def validate_role_grants(role_code: str, desired_grants: dict[str, Scope]) -> None:
    """Validate an entire role grant map against locked safety rules."""
    if role_code not in STAFF_ROLES:
        raise AppError(
            code="INVALID_ROLE",
            message=f"Role '{role_code}' cannot be edited via RBAC",
            http_status=400,
        )

    for perm_code in desired_grants:
        if perm_code not in PERMISSION_BY_CODE:
            raise AppError(
                code="UNKNOWN_PERMISSION",
                message=f"Unknown permission '{perm_code}'",
                http_status=422,
            )
        violation = is_locked_rule_violation(role_code, perm_code, allow=True)
        if violation:
            raise AppError(
                code="LOCKED_RULE",
                message=f"Cannot grant '{perm_code}' to '{role_code}': violates {violation}",
                http_status=409,
            )

    if role_code == "super_admin":
        for required in ("staff.manage", "rbac.manage"):
            if required not in desired_grants:
                raise AppError(
                    code="LOCKED_RULE",
                    message=(
                        f"Cannot remove '{required}' from 'super_admin': "
                        f"violates SUPER_ADMIN_KEEP_ADMIN_CORE"
                    ),
                    http_status=409,
                )


def validate_override_rule(role_code: str, perm_code: str, *, allow: bool) -> None:
    """Validate a single staff permission override against locked safety rules."""
    if perm_code not in PERMISSION_BY_CODE:
        raise AppError(
            code="UNKNOWN_PERMISSION",
            message=f"Unknown permission '{perm_code}'",
            http_status=422,
        )
    violation = is_locked_rule_violation(role_code, perm_code, allow=allow)
    if violation:
        raise AppError(
            code="LOCKED_RULE",
            message=f"Override violates locked rule {violation}",
            http_status=409,
        )
