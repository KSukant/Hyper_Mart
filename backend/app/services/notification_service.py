from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, cast
from uuid import UUID

import httpx
from redis.asyncio import Redis
from sqlalchemy import CursorResult, event, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.auth.permissions import PermissionActor
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.ids import next_business_code
from app.core.security import mask_phone
from app.db.session import get_redis
from app.integrations.email_resend import render_order_email, send_email
from app.integrations.msg91 import send_transactional_sms
from app.models.governance import JobRun, Notification, NotificationOutbox, NotificationPreference
from app.models.identity import Customer, Staff
from app.services.pricing_engine import get_effective_settings
from app.services.realtime_bus import publish_realtime_event

logger = logging.getLogger("hypermart.notifications")

IST = timedelta(hours=5, minutes=30)

_FORBIDDEN_KEYS = {
    "otp",
    "pin",
    "password",
    "secret",
    "token",
    "deliverycode",
    "delivery_code",
    "totp",
    "api_key",
    "apikey",
}
_PHONE_RE = re.compile(r"(?<!\d)(?:\+?91[-\s]?)?([6-9]\d{9})(?!\d)")


@dataclass(frozen=True, slots=True)
class NotificationTemplate:
    key: str
    version: int
    language: str
    urgent: bool
    category: str  # transactional | marketing | reminder
    notif_type: str  # info | success | warning | alert
    subject: str
    body: str


TEMPLATES: dict[str, NotificationTemplate] = {
    "expiry_disposal_task": NotificationTemplate(
        key="expiry_disposal_task",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="alert",
        subject="Expired batch needs disposal",
        body="Batch {batchNo} ({skuCode}, qty {qty}) expired and requires disposal.",
    ),
    "b2b_application_received": NotificationTemplate(
        key="b2b_application_received",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Application received",
        body="We'll review your business account within {hours} hours.",
    ),
    "b2b_application_approved": NotificationTemplate(
        key="b2b_application_approved",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Business account approved",
        body="You can now request bulk quotes.",
    ),
    "b2b_application_rejected": NotificationTemplate(
        key="b2b_application_rejected",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Application needs changes",
        body="{reason}. Update your details and apply again.",
    ),
    "b2b_quote_priced": NotificationTemplate(
        key="b2b_quote_priced",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Your quote is ready",
        body="Quote {code}: ₹{total}, valid until {validUntil}.",
    ),
    "b2b_quote_expiring": NotificationTemplate(
        key="b2b_quote_expiring",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Quote expires soon",
        body="Quote {code} expires on {validUntil}.",
    ),
    "b2b_quote_expired": NotificationTemplate(
        key="b2b_quote_expired",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Quote expired",
        body="Quote {code} has expired. Request a new one anytime.",
    ),
    "deal_limit_applied": NotificationTemplate(
        key="deal_limit_applied",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Deal limit",
        body="{item}: {limit} per customer at the deal price. Extra items are at the normal price.",
    ),
    "reorder_suggestion": NotificationTemplate(
        key="reorder_suggestion",
        version=1,
        language="en",
        urgent=True,
        category="ops",
        notif_type="warning",
        subject="Reorder soon",
        body="{sku}: about {days} days of stock left. Suggested {qty}.",
    ),
    "bank_transfer_details": NotificationTemplate(
        key="bank_transfer_details",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Complete your bank transfer",
        body="Transfer ₹{amount} with reference {code} by {holdUntil}. Your items are held.",
    ),
    "bank_transfer_received": NotificationTemplate(
        key="bank_transfer_received",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Payment received",
        body="We received ₹{amount} for {code}. Your order is being prepared.",
    ),
    "bank_transfer_shortfall": NotificationTemplate(
        key="bank_transfer_shortfall",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="₹{due} still due",
        body="We received ₹{received} for {code}. Pay the remaining ₹{due} by {until}.",
    ),
    "bank_transfer_overpaid": NotificationTemplate(
        key="bank_transfer_overpaid",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Extra added to wallet",
        body="We received ₹{extra} more than needed for {code}. It's in your wallet.",
    ),
    "warehouse.late_pack_alert": NotificationTemplate(
        key="warehouse.late_pack_alert",
        version=1,
        language="en",
        urgent=True,
        category="ops",
        notif_type="warning",
        subject="Order due soon — not packed",
        body="{orderCode} due {readyBy} is not packed yet.",
    ),
    "order.ready_at_bay": NotificationTemplate(
        key="order.ready_at_bay",
        version=1,
        language="en",
        urgent=False,
        category="ops",
        notif_type="info",
        subject="Order ready at bay",
        body="{orderCode} is packed and ready at {bayCode}.",
    ),
    "installation.created": NotificationTemplate(
        key="installation.created",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Installation scheduled with brand",
        body="Installation request {requestCode} created for order {orderCode}.",
    ),
    "installation.sla_breach": NotificationTemplate(
        key="installation.sla_breach",
        version=1,
        language="en",
        urgent=True,
        category="ops",
        notif_type="warning",
        subject="Installation SLA breached",
        body="Installation {requestCode} ({brandName}) has exceeded its brand SLA.",
    ),
    "bank_transfer_expired": NotificationTemplate(
        key="bank_transfer_expired",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Order cancelled",
        body="We didn't receive your transfer for {code} in time. The order was cancelled.",
    ),
    "compat_confirmed": NotificationTemplate(
        key="compat_confirmed",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Fit confirmed",
        body="{product} {fits_text} your {model}.",
    ),
    "return_created": NotificationTemplate(
        key="return_created",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Return scheduled",
        body="Pickup for {items} on {slot}. Show your Return QR to the rider.",
    ),
    "return_picked_up": NotificationTemplate(
        key="return_picked_up",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Item picked up",
        body="We've collected your return. We'll check it within {hours} hours.",
    ),
    "return_handover_prompt": NotificationTemplate(
        key="return_handover_prompt",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="info",
        subject="Confirm handover",
        body="{rider} is checking your item. Tap to confirm handover.",
    ),
    "return_qc_passed": NotificationTemplate(
        key="return_qc_passed",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Refund approved",
        body="₹{amount} refunded to your {method}.",
    ),
    "return_exchanged": NotificationTemplate(
        key="return_exchanged",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Exchange done",
        body="Your new size {size} has been delivered.",
    ),
    "return_qc_failed": NotificationTemplate(
        key="return_qc_failed",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="warning",
        subject="We couldn't accept the return",
        body="{reason}. Choose what you'd like us to do.",
    ),
    "order_edit_applied": NotificationTemplate(
        key="order_edit_applied",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Order updated",
        body="Your order {code} was updated. {summary}. New total ₹{total}.",
    ),
    "order_edit_refund": NotificationTemplate(
        key="order_edit_refund",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Refund on its way",
        body="₹{amount} will be refunded to your {method} for the change in {code}.",
    ),
    "order_edit_payment_needed": NotificationTemplate(
        key="order_edit_payment_needed",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Complete your change",
        body="Pay ₹{amount} by {time} to confirm the change in {code}.",
    ),
    "order_edit_reverted": NotificationTemplate(
        key="order_edit_reverted",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Change not saved",
        body=(
            "We couldn't confirm your change in {code} because payment wasn't completed. "
            "Your order is unchanged."
        ),
    ),
    "back_in_stock": NotificationTemplate(
        key="back_in_stock",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Back in stock",
        body="{item} ({size}) is back in stock. Order soon, stock may go quickly.",
    ),
    "items_added": NotificationTemplate(
        key="items_added",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Added to your delivery",
        body="{item} was added to your {slot} delivery. No extra delivery fee.",
    ),
    "substitution_requested": NotificationTemplate(
        key="substitution_requested",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Pick a swap",
        body="{item} is out of stock. Choose a swap in the next {minutes} minutes.",
    ),
    "substitution_result": NotificationTemplate(
        key="substitution_result",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="info",
        subject="Swap update",
        body="{result_text}",
    ),
    "order.confirmed": NotificationTemplate(
        key="order.confirmed",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="success",
        subject="HyperMart order {orderCode} confirmed",
        body="Hi {firstName}, your HyperMart order {orderCode} for ₹{amountRupees} is confirmed.",
    ),
    "order.released": NotificationTemplate(
        key="order.released",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Order {orderCode} sent to warehouse",
        body="Order {orderCode} has been released to warehouse {warehouseCode} for picking.",
    ),
    "order.out_for_delivery": NotificationTemplate(
        key="order.out_for_delivery",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="info",
        subject="Order {orderCode} is out for delivery",
        body=(
            "Hi {firstName}, order {orderCode} is out for delivery. "
            "Your delivery code is in the app."
        ),
    ),
    "order.delivered": NotificationTemplate(
        key="order.delivered",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Order {orderCode} delivered",
        body="Hi {firstName}, your order {orderCode} has been delivered.",
    ),
    "order.delivery_failed": NotificationTemplate(
        key="order.delivery_failed",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Delivery attempt failed for {orderCode}",
        body="Delivery attempt for {orderCode} could not be completed ({reason}).",
    ),
    "order.reattempt": NotificationTemplate(
        key="order.reattempt",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="info",
        subject="Reattempt scheduled for {orderCode}",
        body="Delivery reattempt for order {orderCode} has been scheduled.",
    ),
    "order.cancelled": NotificationTemplate(
        key="order.cancelled",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Order {orderCode} cancelled",
        body="Order {orderCode} was cancelled ({reason}).",
    ),
    "order.delivery_code_ready": NotificationTemplate(
        key="order.delivery_code_ready",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="info",
        subject="Delivery code ready for {orderCode}",
        body="Order {orderCode} is ready for handover. Your delivery code is in the app.",
    ),
    "order.delivery_code_unlocked": NotificationTemplate(
        key="order.delivery_code_unlocked",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="info",
        subject="Delivery code refreshed for {orderCode}",
        body="Delivery for {orderCode} was unlocked. Your new delivery code is in the app.",
    ),
    "refund.requested": NotificationTemplate(
        key="refund.requested",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Refund {refundCode} requested",
        body="Refund {refundCode} for order {orderCode} (₹{amountRupees}) is queued for review.",
    ),
    "refund.approved": NotificationTemplate(
        key="refund.approved",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Refund {refundCode} approved",
        body="Refund {refundCode} for order {orderCode} (₹{amountRupees}) is approved for release.",
    ),
    "refund.processed": NotificationTemplate(
        key="refund.processed",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Refund {refundCode} processed",
        body=(
            "Hi {firstName}, refund {refundCode} of ₹{amountRupees} for order {orderCode} "
            "has been processed."
        ),
    ),
    "return.requested": NotificationTemplate(
        key="return.requested",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Return {returnCode} requested",
        body="Return {returnCode} for order {orderCode} has been submitted for review.",
    ),
    "return.approved": NotificationTemplate(
        key="return.approved",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Return {returnCode} approved",
        body="Return {returnCode} for order {orderCode} was approved.",
    ),
    "return.rejected": NotificationTemplate(
        key="return.rejected",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="warning",
        subject="Return {returnCode} rejected",
        body="Return {returnCode} for order {orderCode} was rejected ({reason}).",
    ),
    "return.picked_up": NotificationTemplate(
        key="return.picked_up",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Return {returnCode} picked up",
        body="Return {returnCode} for order {orderCode} has been picked up.",
    ),
    "return.inspected": NotificationTemplate(
        key="return.inspected",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Return {returnCode} inspected",
        body="Return {returnCode} for order {orderCode} completed warehouse inspection.",
    ),
    "support.case_created": NotificationTemplate(
        key="support.case_created",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Support case {caseCode} opened",
        body="Support case {caseCode} opened for order {orderCode}.",
    ),
    "support.reply": NotificationTemplate(
        key="support.reply",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="New reply on case {caseCode}",
        body="Support updated case {caseCode} for order {orderCode}.",
    ),
    "support.escalated": NotificationTemplate(
        key="support.escalated",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Support case {caseCode} escalated",
        body="Support case {caseCode} (order {orderCode}) was escalated.",
    ),
    "shortage.call_me": NotificationTemplate(
        key="shortage.call_me",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Shortage call requested for {orderCode}",
        body="Order {orderCode} has a stock shortage and customer requested a call ({caseCode}).",
    ),
    "inventory.low_stock": NotificationTemplate(
        key="inventory.low_stock",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="warning",
        subject="Low stock alert: {skuCode}",
        body="SKU {skuCode} in warehouse {warehouseCode} is low on stock ({qty} available).",
    ),
    "inventory.near_expiry_digest": NotificationTemplate(
        key="inventory.near_expiry_digest",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="warning",
        subject="Near-expiry stock digest ({warehouseCode})",
        body="{count} batch(es) in warehouse {warehouseCode} are expiring within {days} days.",
    ),
    "sla.breach": NotificationTemplate(
        key="sla.breach",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="alert",
        subject="SLA breach alert: {entityCode}",
        body="SLA breach detected for {entityCode}: {reason}.",
    ),
    "cod.mismatch": NotificationTemplate(
        key="cod.mismatch",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="alert",
        subject="COD deposit variance: {depositCode}",
        body="COD deposit {depositCode} flagged for variance (₹{amountRupees}).",
    ),
    "cod.deposit_submitted": NotificationTemplate(
        key="cod.deposit_submitted",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="COD deposit {depositCode} submitted",
        body="COD deposit {depositCode} for ₹{amountRupees} submitted for verification.",
    ),
    "cod.deposit_verified": NotificationTemplate(
        key="cod.deposit_verified",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="COD deposit {depositCode} verified",
        body="COD deposit {depositCode} for ₹{amountRupees} verified and awaiting settlement.",
    ),
    "cod.deposit_settled": NotificationTemplate(
        key="cod.deposit_settled",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="COD deposit {depositCode} settled",
        body="COD deposit {depositCode} for ₹{amountRupees} has been settled.",
    ),
    "payment.late_flag": NotificationTemplate(
        key="payment.late_flag",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="alert",
        subject="Late payment auto-refunded: {orderCode}",
        body="Late payment arrived after timeout for {orderCode} (₹{amountRupees}); auto-refunded.",
    ),
    "rbac.alert": NotificationTemplate(
        key="rbac.alert",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="alert",
        subject="Security/RBAC update",
        body="{message}",
    ),
    "outbox.dead_letter": NotificationTemplate(
        key="outbox.dead_letter",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="alert",
        subject="Notification delivery failed permanently",
        body="Outbox message {outboxId} ({eventType}/{channel}) moved to dead status.",
    ),
    "summary.daily_manager": NotificationTemplate(
        key="summary.daily_manager",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Daily operations summary",
        body=(
            "Yesterday (IST): {ordersCount} orders, ₹{revenueRupees} revenue, "
            "{openCases} open cases."
        ),
    ),
    "promo.digest": NotificationTemplate(
        key="promo.digest",
        version=1,
        language="en",
        urgent=False,
        category="marketing",
        notif_type="info",
        subject="HyperMart fresh deals",
        body="Hi {firstName}, check today's fresh offers in HyperMart.",
    ),
    "sample_credit_issued": NotificationTemplate(
        key="sample_credit_issued",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="success",
        subject="Beauty sample credit earned",
        body="Your sample is delivered — you earned ₹{creditRupees} towards the full size.",
    ),
    "sample_credit_expiring": NotificationTemplate(
        key="sample_credit_expiring",
        version=1,
        language="en",
        urgent=False,
        category="reminder",
        notif_type="info",
        subject="Beauty sample credit expiring soon",
        body="Your ₹{creditRupees} beauty sample credit expires on {expiresAt}.",
    ),
    "routine_running_low": NotificationTemplate(
        key="routine_running_low",
        version=1,
        language="en",
        urgent=False,
        category="reminder",
        notif_type="info",
        subject="Routine product running low",
        body="Time to restock {productName} (~{daysRemaining} days left).",
    ),
    "routine_added_to_cart": NotificationTemplate(
        key="routine_added_to_cart",
        version=1,
        language="en",
        urgent=False,
        category="reminder",
        notif_type="info",
        subject="Routine restock added to cart",
        body="We added {productName} to your cart for restock (no automatic payment).",
    ),
    "brand_document_expiring": NotificationTemplate(
        key="brand_document_expiring",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="warning",
        subject="Brand document expiring soon",
        body="Document '{title}' for {brand} expires on {validUntil}.",
    ),
    "auth_claim_received": NotificationTemplate(
        key="auth_claim_received",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Authenticity check opened",
        body="We received your authenticity check for {product} (claim {claimCode}).",
    ),
    "auth_claim_result_genuine": NotificationTemplate(
        key="auth_claim_result_genuine",
        version=1,
        language="en",
        urgent=False,
        category="transactional",
        notif_type="info",
        subject="Authenticity check: Verified Genuine",
        body="{product} was verified genuine by our team. Note: {note}",
    ),
    "auth_claim_result_fake": NotificationTemplate(
        key="auth_claim_result_fake",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="error",
        subject="Authenticity check: Refund & pickup initiated",
        body=(
            "Your claim for {product} was upheld. "
            "A priority refund and free pickup have been initiated."
        ),
    ),
    "batch_on_hold": NotificationTemplate(
        key="batch_on_hold",
        version=1,
        language="en",
        urgent=True,
        category="ops",
        notif_type="warning",
        subject="Batch placed on hold",
        body="Batch {batchNo} was placed on hold ({reason}).",
    ),
    "heat_recheck_drop": NotificationTemplate(
        key="heat_recheck_drop",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Hot day alert for your beauty delivery",
        body=(
            "Today is {tempC}°C in Coimbatore. Order {orderCode} is set to Leave at door — "
            "switch to Hand to me or confirm a shaded spot."
        ),
    ),
    "heat_door_refusal": NotificationTemplate(
        key="heat_door_refusal",
        version=1,
        language="en",
        urgent=True,
        category="transactional",
        notif_type="warning",
        subject="Heat-safe door check recorded",
        body="A door check refusal was recorded for order {orderCode} (resolution: {resolution}).",
    ),
    "coach_night_reminder": NotificationTemplate(
        key="coach_night_reminder",
        version=1,
        language="en",
        urgent=False,
        category="reminder",
        notif_type="info",
        subject="Tonight's PM beauty routine",
        body="Scheduled for tonight: {items}. Remember to moisturise after actives.",
    ),
    "coach_skin_checkin": NotificationTemplate(
        key="coach_skin_checkin",
        version=1,
        language="en",
        urgent=False,
        category="reminder",
        notif_type="info",
        subject="2-week skin check-in",
        body="How is your skin feeling with {product}? Log a quick check-in in your routine.",
    ),
}


class _SafeDict(dict[str, Any]):
    def __missing__(self, key: str) -> str:
        return ""


def _mask_text(text: str) -> str:
    return _PHONE_RE.sub(lambda m: mask_phone(m.group(1)), text)


def sanitize_data(data: dict[str, Any] | None) -> dict[str, Any]:
    """Remove secret keys and mask raw phone numbers before storing outbox JSON."""
    if not data:
        return {}
    clean: dict[str, Any] = {}
    for k, v in data.items():
        if k.lower() in _FORBIDDEN_KEYS:
            continue
        if isinstance(v, str):
            clean[k] = _mask_text(v)
        elif isinstance(v, (int, float, bool)) or v is None:
            clean[k] = v
        else:
            clean[k] = _mask_text(str(v))
    return clean


def render_template(event_type: str, data: dict[str, Any]) -> tuple[NotificationTemplate, str, str]:
    tpl = TEMPLATES.get(
        event_type,
        NotificationTemplate(
            key=event_type,
            version=1,
            language="en",
            urgent=False,
            category="transactional",
            notif_type="info",
            subject=f"HyperMart update: {event_type}",
            body=str(data.get("message") or event_type),
        ),
    )
    safe = _SafeDict(sanitize_data(data))
    if "firstName" not in safe or not safe["firstName"]:
        safe["firstName"] = "there"
    subject = _mask_text(tpl.subject.format_map(safe)).strip()
    body = _mask_text(str(data.get("message") or tpl.body.format_map(safe))).strip()
    return tpl, subject, body


def _is_quiet_hours_ist(now: datetime, start_hour: int = 22, end_hour: int = 7) -> bool:
    hour = (now.astimezone(UTC) + IST).hour
    if start_hour > end_hour:  # the window wraps midnight
        return hour >= start_hour or hour < end_hour
    return start_hour <= hour < end_hour


async def get_customer_preferences(db: AsyncSession, customer_id: UUID) -> NotificationPreference:
    pref = await db.scalar(
        select(NotificationPreference).where(NotificationPreference.customer_id == customer_id)
    )
    if pref is None:
        pref = NotificationPreference(
            customer_id=customer_id,
            marketing_enabled=False,
            reminders_enabled=False,
            email_enabled=True,
            language="en",
        )
        db.add(pref)
        await db.flush()
    return pref


def notification_target_for_customer(customer: Customer) -> str:
    """Return the canonical notification target identifier for a customer."""
    return customer.customer_code


def notification_target_for_staff(staff: Staff) -> str:
    """Return the canonical notification target identifier for a staff member."""
    return staff.employee_id


async def resolve_customer_notification_target(db: AsyncSession, customer_id: UUID) -> str | None:
    """Resolve a customer UUID to its canonical customer_code for notifications."""
    code = await db.scalar(select(Customer.customer_code).where(Customer.id == customer_id))
    return str(code) if code else None


async def _publish_sse_batch(events: list[dict[str, Any]]) -> None:
    try:
        redis = get_redis()
    except Exception:
        return
    for ev in events:
        await publish_realtime_event(redis, **ev)


_PENDING_SSE_TASKS: set[asyncio.Task[None]] = set()


def _queue_post_commit_sse(db: AsyncSession, payload: dict[str, Any]) -> None:
    _queue_on_session(db.sync_session, payload)


def _queue_on_session(session: Any, payload: dict[str, Any]) -> None:
    pending: list[dict[str, Any]] = session.info.setdefault("_pending_sse_events", [])
    pending.append(payload)
    if session.info.get("_sse_hooks_attached"):
        return
    session.info["_sse_hooks_attached"] = True

    def _on_commit(sess: Any) -> None:
        events = list(sess.info.pop("_pending_sse_events", []))
        sess.info.pop("_staff_changed_kinds", None)
        if not events:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        # The event loop only keeps weak references to tasks; hold one until the
        # task finishes so a pending publish cannot be garbage-collected (and the
        # realtime event silently lost).
        task = loop.create_task(_publish_sse_batch(events))
        _PENDING_SSE_TASKS.add(task)
        task.add_done_callback(_PENDING_SSE_TASKS.discard)

    def _on_rollback(sess: Any) -> None:
        sess.info.pop("_pending_sse_events", None)
        sess.info.pop("_staff_changed_kinds", None)

    event.listen(session, "after_commit", _on_commit)
    event.listen(session, "after_rollback", _on_rollback)


# Operational records whose changes should refresh open staff portals. The event carries only
# the kinds of record that changed (no ids, no customer data); portals refetch what their role
# may see.
_STAFF_WATCHED: dict[str, str] = {
    "Order": "orders",
    "OrderStatusHistory": "orders",
    "OrderItem": "orders",
    "PickingTask": "picking",
    "PackingTask": "packing",
    "Package": "packing",
    "QcInspection": "qc",
    "DeliveryAssignment": "delivery",
    "HandoverLedger": "delivery",
    "StockLevel": "inventory",
    "StockMovement": "inventory",
    "StockAdjustment": "inventory",
    "CodCollection": "cod",
    "CodDeposit": "cod",
    "Return": "returns",
}
_staff_hooks_registered = False


def register_staff_live_hooks() -> None:
    """Publish a ``staff.changed`` event after any commit that touched operational records."""
    global _staff_hooks_registered
    if _staff_hooks_registered:
        return
    _staff_hooks_registered = True

    def _after_flush(session: Any, _ctx: Any) -> None:
        kinds: set[str] = session.info.setdefault("_staff_changed_kinds", set())
        before = len(kinds)
        for obj in (*session.new, *session.dirty):
            kind = _STAFF_WATCHED.get(type(obj).__name__)
            if kind:
                kinds.add(kind)
        if len(kinds) == before:
            return
        # One event per commit: replace the queued one so it lists every kind touched so far.
        pending: list[dict[str, Any]] = session.info.get("_pending_sse_events", [])
        pending[:] = [p for p in pending if p.get("event") != "staff.changed"]
        _queue_on_session(session, {"event": "staff.changed", "extra": {"kinds": sorted(kinds)}})

    event.listen(Session, "after_flush", _after_flush)


async def queue_customer_order_status_event(
    db: AsyncSession,
    *,
    customer_id: UUID,
    order_code: str,
    status: str,
) -> None:
    """Publish a PII-free ``order.status_changed`` event to the order's customer after commit.

    Used for status changes that should refresh the customer's live tracking view
    without creating an in-app notification (e.g. release to warehouse).
    """
    customer_code = await resolve_customer_notification_target(db, customer_id)
    if not customer_code:
        return
    _queue_post_commit_sse(
        db,
        {
            "event": "order.status_changed",
            "customer_code": customer_code,
            "order_code": order_code,
            "extra": {"status": status},
        },
    )


async def enqueue_event(
    db: AsyncSession,
    *,
    event_type: str,
    recipient_type: str,
    recipient_id: str | None = None,
    target_role: str | None = None,
    warehouse_code: str | None = None,
    entity_code: str | None = None,
    link: str | None = None,
    data: dict[str, Any] | None = None,
    channels: tuple[str, ...] = ("in_app",),
    dedupe_key: str,
    source: str = "real",
    notif_type: str | None = None,
    sync_in_app: bool = True,
    at: datetime | None = None,
) -> list[NotificationOutbox]:
    """Write NotificationOutbox row(s) in the active transaction."""
    now = at or datetime.now(UTC)
    safe_data = sanitize_data(data)
    if link:
        safe_data["link"] = link
    if entity_code:
        safe_data["entityCode"] = entity_code
    tpl, _, body = render_template(event_type, safe_data)
    effective_notif_type = notif_type or tpl.notif_type

    # Normalize customer recipient_id to canonical customer_code if a UUID string was passed
    if (
        recipient_type == "customer"
        and recipient_id
        and not recipient_id.startswith(("cu-", "CUST-"))
    ):
        try:
            cid = UUID(recipient_id)
            resolved = await resolve_customer_notification_target(db, cid)
            if resolved:
                recipient_id = resolved
        except ValueError:
            pass

    # Transactional notifications cannot be suppressed; marketing/reminders/email can
    pref: NotificationPreference | None = None
    if recipient_type == "customer" and recipient_id:
        cust = await db.scalar(select(Customer).where(Customer.customer_code == recipient_id))
        if cust is not None:
            pref = await get_customer_preferences(db, cust.id)
            if tpl.category == "marketing" and not pref.marketing_enabled:
                return []
            if tpl.category == "reminder" and not pref.reminders_enabled:
                return []

    created: list[NotificationOutbox] = []
    for channel in channels:
        if channel == "email" and pref is not None and not pref.email_enabled:
            continue
        ch_dedupe = f"{dedupe_key}:{channel}"
        existing = await db.scalar(
            select(NotificationOutbox.id).where(NotificationOutbox.dedupe_key == ch_dedupe)
        )
        if existing is not None:
            continue

        row = NotificationOutbox(
            event_type=event_type,
            recipient_type=recipient_type,
            recipient_id=recipient_id,
            target_role=target_role,
            warehouse_code=warehouse_code,
            channel=channel,
            template_key=tpl.key,
            template_version=tpl.version,
            language=pref.language if pref else tpl.language,
            data_json=safe_data,
            status="queued",
            attempts=0,
            max_attempts=5,
            next_attempt_at=now,
            dedupe_key=ch_dedupe,
            source=source,
        )
        if channel == "in_app" and sync_in_app:
            ncode = await next_business_code(db, "NTF")
            db.add(
                Notification(
                    notification_code=ncode,
                    source=source,
                    target_role=target_role,
                    target_user=recipient_id,
                    warehouse_code=warehouse_code,
                    event_type=event_type,
                    entity_code=entity_code,
                    notif_type=effective_notif_type,
                    message=body,
                    link=link,
                    read=False,
                    at=now,
                )
            )
            row.status = "sent"
            row.attempts = 1
            row.sent_at = now
            _queue_post_commit_sse(
                db,
                {
                    "event": f"notification.{event_type}",
                    "customer_code": recipient_id if recipient_type == "customer" else None,
                    "target_role": target_role,
                    "target_user": recipient_id if recipient_type == "staff" else None,
                    "warehouse_code": warehouse_code,
                    "entity_code": entity_code,
                },
            )

        db.add(row)
        created.append(row)

    return created


async def _rate_limited(
    redis: Redis | None,
    *,
    recipient_key: str,
    channel: str,
    limit_per_hour: int,
) -> bool:
    if redis is None or limit_per_hour <= 0:
        return False
    rkey = f"hm:notif:rl:{channel}:{recipient_key}"
    cnt = await redis.incr(rkey)
    if cnt == 1:
        await redis.expire(rkey, 3600)
    return int(cnt) > limit_per_hour


async def dispatch_outbox_in_session(
    db: AsyncSession,
    *,
    redis: Redis | None = None,
    settings: Settings | None = None,
    at: datetime | None = None,
    limit: int = 50,
    rate_limit_per_hour: int = 20,
    sms_transport: httpx.AsyncBaseTransport | None = None,
    email_transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, int]:
    """Process queued/failed outbox rows across in_app, sms, and email with retries & backoff."""
    cfg = settings or get_settings()
    now = at or datetime.now(UTC)
    quiet_rules = (await get_effective_settings(db, redis)).get("notificationRules", {})
    quiet_start = int(quiet_rules.get("quietHoursStartHour", 22))
    quiet_end = int(quiet_rules.get("quietHoursEndHour", 7))
    rows = list(
        (
            await db.execute(
                select(NotificationOutbox)
                .where(
                    NotificationOutbox.status.in_(("queued", "failed")),
                    NotificationOutbox.next_attempt_at <= now,
                )
                .order_by(NotificationOutbox.created_at.asc())
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )

    stats = {"sent": 0, "deferred": 0, "failed": 0, "dead": 0}
    for row in rows:
        tpl, subject, body = render_template(row.event_type, row.data_json or {})

        # Quiet hours check (non-urgent customer messages only; OTP & delivery-critical skip)
        if (
            row.recipient_type == "customer"
            and row.channel in ("sms", "email")
            and not tpl.urgent
            and _is_quiet_hours_ist(now, quiet_start, quiet_end)
        ):
            ist_now = now.astimezone(UTC) + IST
            next_morning_ist = ist_now.replace(hour=quiet_end, minute=0, second=0, microsecond=0)
            if next_morning_ist <= ist_now:
                next_morning_ist += timedelta(days=1)
            row.next_attempt_at = (next_morning_ist - IST).replace(tzinfo=UTC)
            stats["deferred"] += 1
            continue

        rec_key = row.recipient_id or row.target_role or "broadcast"
        if not tpl.urgent and await _rate_limited(
            redis, recipient_key=rec_key, channel=row.channel, limit_per_hour=rate_limit_per_hour
        ):
            row.next_attempt_at = now + timedelta(minutes=15)
            stats["deferred"] += 1
            continue

        row.attempts += 1
        try:
            if row.channel == "in_app":
                ncode = await next_business_code(db, "NTF")
                db.add(
                    Notification(
                        notification_code=ncode,
                        source=row.source,
                        target_role=row.target_role,
                        target_user=row.recipient_id,
                        warehouse_code=row.warehouse_code,
                        event_type=row.event_type,
                        entity_code=str((row.data_json or {}).get("entityCode") or "") or None,
                        notif_type=tpl.notif_type,
                        message=body,
                        link=str((row.data_json or {}).get("link") or "") or None,
                        read=False,
                        at=now,
                    )
                )
            elif row.channel == "sms":
                cust = (
                    await db.scalar(
                        select(Customer).where(Customer.customer_code == row.recipient_id)
                    )
                    if row.recipient_id
                    else None
                )
                if cust is None:
                    raise RuntimeError("Customer not found for SMS")
                if not cust.phone_e164:
                    row.status = "sent"
                    row.sent_at = now
                    row.last_error = "no_customer_phone"
                    stats["sent"] += 1
                    continue
                await send_transactional_sms(
                    cust.phone_e164,
                    template_key=row.template_key,
                    message=body,
                    variables=row.data_json or {},
                    settings=cfg,
                    redis=redis,
                    transport=sms_transport,
                )
            elif row.channel == "email":
                cust = (
                    await db.scalar(
                        select(Customer).where(Customer.customer_code == row.recipient_id)
                    )
                    if row.recipient_id
                    else None
                )
                if cust is None or not cust.email:
                    # Customer has no email configured — mark sent/skipped cleanly without failing
                    row.status = "sent"
                    row.sent_at = now
                    row.last_error = "no_customer_email"
                    stats["sent"] += 1
                    continue
                html_body: str | None = None
                email_subject = subject
                email_text = body
                tpl_map = {
                    "order.confirmed": "order_confirmed",
                    "order.delivered": "order_delivered",
                    "refund.processed": "refund_processed",
                }
                if row.template_key in tpl_map:
                    djson = row.data_json or {}
                    amt_rs = djson.get("amountRupees")
                    email_subject, email_text, html_body = render_order_email(
                        tpl_map[row.template_key],
                        customer_name=cust.full_name,
                        order_code=str(djson.get("orderCode") or ""),
                        amount_inr=f"₹{amt_rs}" if amt_rs is not None else None,
                        refund_code=str(djson.get("refundCode") or "") or None,
                    )
                await send_email(
                    cust.email,
                    subject=email_subject,
                    text_body=email_text,
                    html_body=html_body,
                    template_key=row.template_key,
                    settings=cfg,
                    redis=redis,
                    transport=email_transport,
                )

            row.status = "sent"
            row.sent_at = now
            row.last_error = None
            stats["sent"] += 1

            await publish_realtime_event(
                redis,
                event=f"notification.{row.event_type}",
                customer_code=row.recipient_id if row.recipient_type == "customer" else None,
                target_role=row.target_role,
                target_user=row.recipient_id if row.recipient_type == "staff" else None,
                warehouse_code=row.warehouse_code,
                entity_code=str((row.data_json or {}).get("entityCode") or "") or None,
            )
        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {str(exc)[:200]}"
            row.last_error = err_msg
            if row.attempts >= row.max_attempts:
                row.status = "dead"
                stats["dead"] += 1
                await enqueue_event(
                    db,
                    event_type="outbox.dead_letter",
                    recipient_type="role",
                    target_role="super_admin",
                    link="/admin/settings",
                    data={
                        "outboxId": str(row.id),
                        "eventType": row.event_type,
                        "channel": row.channel,
                    },
                    channels=("in_app",),
                    dedupe_key=f"dead-letter:{row.id}",
                    at=now,
                )
            else:
                row.status = "failed"
                backoff = timedelta(seconds=30 * (2 ** (row.attempts - 1)))
                row.next_attempt_at = now + backoff
                stats["failed"] += 1

    await db.commit()
    return stats


def _notif_dict(n: Notification) -> dict[str, Any]:
    return {
        "notificationCode": n.notification_code,
        "eventType": n.event_type,
        "entityCode": n.entity_code,
        "type": n.notif_type,
        "message": n.message,
        "link": n.link,
        "warehouseCode": n.warehouse_code,
        "read": n.read,
        "at": n.at.isoformat(),
    }


def _staff_notif_filter(actor: PermissionActor) -> Any:
    cond = (Notification.target_user == actor.employee_id) | (
        Notification.target_role == actor.role_code
    )
    if actor.role_code in ("super_admin", "admin"):
        return (Notification.target_user == actor.employee_id) | (
            Notification.target_role.is_not(None)
        )
    if actor.warehouse_code and actor.role_code in (
        "warehouse_manager",
        "picker",
        "packer",
        "quality_checker",
        "inventory_officer",
    ):
        return cond & (
            Notification.warehouse_code.is_(None)
            | (Notification.warehouse_code == actor.warehouse_code)
        )
    return cond


async def list_customer_notifications(
    db: AsyncSession, *, customer_code: str, limit: int = 30, offset: int = 0
) -> dict[str, Any]:
    cond = (Notification.target_user == customer_code) & (Notification.target_role.is_(None))
    rows = list(
        (
            await db.execute(
                select(Notification)
                .where(cond)
                .order_by(Notification.at.desc())
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    unread = int(
        (
            await db.scalar(
                select(func.count(Notification.id)).where(cond, Notification.read.is_(False))
            )
        )
        or 0
    )
    return {"items": [_notif_dict(r) for r in rows], "unreadCount": unread}


async def mark_customer_notifications_read(
    db: AsyncSession, *, customer_code: str, notification_code: str | None = None
) -> dict[str, Any]:
    cond = (Notification.target_user == customer_code) & (Notification.target_role.is_(None))
    if notification_code:
        res = await db.execute(
            update(Notification)
            .where(cond, Notification.notification_code == notification_code)
            .values(read=True)
        )
        if cast(CursorResult[Any], res).rowcount == 0:
            raise AppError(code="NOT_FOUND", message="Notification not found", http_status=404)
    else:
        await db.execute(
            update(Notification).where(cond, Notification.read.is_(False)).values(read=True)
        )
    await db.commit()
    return {"ok": True}


async def list_staff_notifications(
    db: AsyncSession, *, actor: PermissionActor, limit: int = 30, offset: int = 0
) -> dict[str, Any]:
    cond = _staff_notif_filter(actor)
    rows = list(
        (
            await db.execute(
                select(Notification)
                .where(cond)
                .order_by(Notification.at.desc())
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    unread = int(
        (
            await db.scalar(
                select(func.count(Notification.id)).where(cond, Notification.read.is_(False))
            )
        )
        or 0
    )
    return {"items": [_notif_dict(r) for r in rows], "unreadCount": unread}


async def mark_staff_notifications_read(
    db: AsyncSession, *, actor: PermissionActor, notification_code: str | None = None
) -> dict[str, Any]:
    cond = _staff_notif_filter(actor)
    if notification_code:
        res = await db.execute(
            update(Notification)
            .where(cond, Notification.notification_code == notification_code)
            .values(read=True)
        )
        if cast(CursorResult[Any], res).rowcount == 0:
            raise AppError(code="NOT_FOUND", message="Notification not found", http_status=404)
    else:
        await db.execute(
            update(Notification).where(cond, Notification.read.is_(False)).values(read=True)
        )
    await db.commit()
    return {"ok": True}


async def get_outbox_monitor(db: AsyncSession) -> dict[str, Any]:
    counts: dict[str, int] = {"queued": 0, "sent": 0, "failed": 0, "dead": 0}
    rows = (
        await db.execute(
            select(NotificationOutbox.status, func.count(NotificationOutbox.id)).group_by(
                NotificationOutbox.status
            )
        )
    ).all()
    for st, cnt in rows:
        counts[str(st)] = int(cnt)

    recent_issues = list(
        (
            await db.execute(
                select(NotificationOutbox)
                .where(NotificationOutbox.status.in_(("failed", "dead")))
                .order_by(NotificationOutbox.updated_at.desc())
                .limit(25)
            )
        )
        .scalars()
        .all()
    )
    jobs = list((await db.execute(select(JobRun).order_by(JobRun.job_name.asc()))).scalars().all())

    return {
        "counts": counts,
        "recentIssues": [
            {
                "id": str(r.id),
                "eventType": r.event_type,
                "channel": r.channel,
                "recipientType": r.recipient_type,
                "targetRole": r.target_role,
                "warehouseCode": r.warehouse_code,
                "status": r.status,
                "attempts": r.attempts,
                "lastError": r.last_error,
                "nextAttemptAt": r.next_attempt_at.isoformat(),
            }
            for r in recent_issues
        ],
        "jobs": [
            {
                "jobName": j.job_name,
                "status": j.status,
                "lastStartedAt": j.last_started_at.isoformat() if j.last_started_at else None,
                "lastFinishedAt": j.last_finished_at.isoformat() if j.last_finished_at else None,
                "lastError": j.last_error,
                "lastResult": j.last_result_json,
            }
            for j in jobs
        ],
    }


async def retry_dead_outbox_row(db: AsyncSession, *, outbox_id: UUID) -> dict[str, Any]:
    row = await db.scalar(select(NotificationOutbox).where(NotificationOutbox.id == outbox_id))
    if row is None:
        raise AppError(code="NOT_FOUND", message="Outbox message not found", http_status=404)
    if row.status not in ("dead", "failed"):
        raise AppError(
            code="INVALID_STATE",
            message=f"Cannot retry outbox row in status '{row.status}'",
            http_status=409,
        )
    row.status = "queued"
    row.attempts = 0
    row.next_attempt_at = datetime.now(UTC)
    row.last_error = None
    await db.commit()
    return {"id": str(row.id), "status": row.status}
