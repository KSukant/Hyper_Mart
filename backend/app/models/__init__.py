"""Import all SQLAlchemy models so Alembic autogenerate detects every table."""

from app.models.batch4 import CustomerProfile, ProductFeedback
from app.models.catalogue import (
    Brand,
    Category,
    Offer,
    Price,
    Product,
    ProductImage,
    ReturnPolicy,
    Sku,
    TaxRate,
)
from app.models.cod import CodCollection, CodDeposit, CodDepositOrder
from app.models.delivery import (
    DeliveryAssignment,
    DeliveryAttempt,
    HandoverLedger,
    ProofOfDelivery,
)
from app.models.fulfilment import (
    Package,
    PackageItem,
    PackingTask,
    PickingLine,
    PickingTask,
    QcInspection,
    QcResult,
)
from app.models.governance import (
    AuditLog,
    IdSequence,
    JobRun,
    Notification,
    NotificationOutbox,
    NotificationPreference,
    Setting,
)
from app.models.idempotency import IdempotencyKey
from app.models.identity import (
    Customer,
    CustomerAddress,
    LoginAttempt,
    OtpCode,
    Permission,
    Role,
    RolePermission,
    Session,
    Staff,
    StaffPermissionOverride,
)
from app.models.inventory import (
    Bin,
    StockAdjustment,
    StockBatch,
    StockLevel,
    StockMovement,
    StockReservation,
)
from app.models.locations import (
    City,
    DeliveryHoliday,
    DeliverySlot,
    Pincode,
    SlotBooking,
    Warehouse,
)
from app.models.operations import ExceptionRecord
from app.models.orders import DeliveryCode, Order, OrderItem, OrderStatusHistory
from app.models.payments import Payment, PaymentAttempt, WebhookEvent
from app.models.refunds import Refund
from app.models.returns import Return, ReturnInspection, ReturnItem
from app.models.shopping import Cart, CartItem, Wishlist
from app.models.support import CaseMessage, SupportCase
from app.models.wallet import WalletLedger

__all__ = [
    "AuditLog",
    "Bin",
    "Brand",
    "Cart",
    "CartItem",
    "CaseMessage",
    "Category",
    "City",
    "CodCollection",
    "CodDeposit",
    "CodDepositOrder",
    "Customer",
    "CustomerAddress",
    "CustomerProfile",
    "DeliveryAssignment",
    "DeliveryAttempt",
    "DeliveryCode",
    "DeliveryHoliday",
    "DeliverySlot",
    "ExceptionRecord",
    "IdempotencyKey",
    "HandoverLedger",
    "IdSequence",
    "JobRun",
    "LoginAttempt",
    "Notification",
    "NotificationOutbox",
    "NotificationPreference",
    "Offer",
    "Order",
    "OrderItem",
    "OrderStatusHistory",
    "OtpCode",
    "Package",
    "PackageItem",
    "PackingTask",
    "Payment",
    "PaymentAttempt",
    "Permission",
    "PickingLine",
    "PickingTask",
    "Pincode",
    "Price",
    "Product",
    "ProductFeedback",
    "ProductImage",
    "ProofOfDelivery",
    "QcInspection",
    "QcResult",
    "Refund",
    "Return",
    "ReturnInspection",
    "ReturnItem",
    "ReturnPolicy",
    "Role",
    "RolePermission",
    "Session",
    "Setting",
    "Sku",
    "SlotBooking",
    "Staff",
    "StaffPermissionOverride",
    "StockAdjustment",
    "StockBatch",
    "StockLevel",
    "StockMovement",
    "StockReservation",
    "SupportCase",
    "TaxRate",
    "WalletLedger",
    "Warehouse",
    "WebhookEvent",
    "Wishlist",
]
