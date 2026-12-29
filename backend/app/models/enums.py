"""Canonical status and enum tuples matching docs/STATE_MACHINES.md & DECISIONS.md §I."""

RECORD_SOURCES = ("real", "sample")
ORDER_SOURCES = ("real", "sample", "phone")

# Order transitions packing -> qc_pending directly (no separate "packed" order status in backend)
ORDER_STATUSES = (
    "placed",
    "awaiting_payment",
    "awaiting_bank_transfer",
    "confirmed",
    "on_hold",
    "released",
    "picking",
    "exception",
    "picked",
    "packing",
    "sent_back",
    "qc_pending",
    "qc_failed",
    "qc_hold",
    "qc_passed",
    "ready_for_dispatch",
    "assigned_to_partner",
    "handed_over",
    "out_for_delivery",
    "delivered",
    "delivery_failed",
    "reattempt_scheduled",
    "returned_to_warehouse",
    "cancelled",
)

ORDER_ITEM_STATUSES = (
    "normal",
    "short_picked",
    "damaged",
    "cancelled",
    "substituted",
    "weight_adjusted",
)

PAYMENT_METHODS = ("upi", "card", "netbanking", "wallet", "cod", "bank_transfer")
BANK_EXPECTATION_STATUSES = (
    "awaiting",
    "partially_paid",
    "paid",
    "overpaid",
    "expired",
    "cancelled",
)
BANK_LINE_STATUSES = (
    "auto_matched",
    "suggested",
    "unmatched",
    "manually_matched",
    "ignored",
    "pending_approval",
)
PAYMENT_MATCH_METHODS = ("auto_code", "auto_utr", "suggested_confirmed", "manual")
PAYMENT_STATUSES = (
    "initiated",
    "pending",
    "successful",
    "failed",
    "refunded",
    "partially_refunded",
)

PICKING_TASK_STATUSES = ("unassigned", "assigned", "in_progress", "completed", "blocked")
PACKING_TASK_STATUSES = (
    "pending",
    "unassigned",
    "assigned",
    "in_progress",
    "completed",
    "sent_back",
)
QC_TASK_STATUSES = ("pending", "assigned", "passed", "failed", "hold")
PACKAGE_TYPES = ("Paper bag", "Box S", "Box M", "Box L", "Insulated cold box")

DELIVERY_ASSIGNMENT_STATUSES = (
    "assigned",
    "accepted",
    "rejected",
    "out_for_delivery",
    "delivered",
    "failed",
    "reattempt_scheduled",
    "returned_to_warehouse",
)

COD_COLLECTION_STATUSES = ("recorded", "deposit_submitted", "verified", "settled", "mismatch")
COD_DEPOSIT_STATUSES = ("submitted", "verified", "mismatch", "settled")

RETURN_STATUSES = (
    "requested",
    "approved",
    "rejected",
    "pickup_assigned",
    "collected",
    "handed_to_warehouse",
    "inspected_accepted",
    "inspected_damaged",
    "pickup_scheduled",
    "picked_up",
    "qc_pending",
    "qc_passed",
    "refunded",
    "exchanged",
    "qc_failed",
    "returned_to_customer",
    "partial_refund_offered",
    "closed",
    "cancelled",
)

REFUND_STATUSES = (
    "requested",
    "under_review",
    "approved",
    "rejected",
    "processing",
    "successful",
    "failed",
)

REFUND_SOURCES = (
    "cancellation",
    "return",
    "shortage",
    "weight_adjustment",
    "goodwill",
    "complaint",
    "late_payment",
    "order_edit",
)

SUPPORT_CASE_STATUSES = (
    "open",
    "in_progress",
    "pending_customer",
    "routed",
    "resolved",
    "closed",
)
EXCEPTION_STATUSES = ("open", "resolved")
STOCK_ADJUSTMENT_STATUSES = ("pending", "approved", "rejected")

STOCK_STATES = ("available", "reserved", "picked", "packed", "sold", "damaged", "onHand")
STOCK_MOVEMENT_REASONS = (
    "reserved",
    "released",
    "picked",
    "packed",
    "dispatched",
    "returned",
    "damaged",
    "received",
    "adjustment",
)

DEPARTMENTS = ("food", "fashion", "beauty", "electronics")
OFFER_TYPES = ("deal", "bundle", "flash", "near_expiry", "clearance", "member")
DISTANCE_BANDS = ("A", "B", "C")


def sql_in(values: tuple[str, ...]) -> str:
    """Format a tuple of string literals for PostgreSQL CHECK (col IN (...)) clauses."""
    return ", ".join(f"'{v}'" for v in values)
