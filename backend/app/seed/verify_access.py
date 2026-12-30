"""Verify role-based HTTP access across all 14 roles against permission_matrix.py."""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path
from urllib.parse import urlparse, urlunparse

import pyotp
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.auth.permission_matrix import ROLE_DEFS, ROLE_GRANTS
from app.core.config import get_settings
from app.core.security import decrypt_secret, encrypt_secret
from app.db.session import get_session_factory
from app.models.identity import Staff

# Representative staff employee_id per role from master_data
_ROLE_EMPLOYEE: dict[str, str] = {
    "super_admin": "ADM-001",
    "catalogue_manager": "ADM-002",
    "support_lead": "SUP-101",
    "support_agent": "SUP-102",
    "finance_manager": "FIN-201",
    "finance_executive": "FIN-202",
    "operations_manager": "OPS-301",
    "warehouse_manager": "WH-401",
    "picker": "WH-411",
    "packer": "WH-421",
    "quality_checker": "WH-431",
    "inventory_officer": "WH-441",
    "delivery_partner": "DL-501",
    "order_assistant": "OA-601",
}

_PORTAL_FOR_ROLE: dict[str, str] = {
    "super_admin": "admin",
    "catalogue_manager": "admin",
    "support_lead": "support",
    "support_agent": "support",
    "finance_manager": "finance",
    "finance_executive": "finance",
    "operations_manager": "operations",
    "warehouse_manager": "warehouse",
    "picker": "warehouse",
    "packer": "warehouse",
    "quality_checker": "warehouse",
    "inventory_officer": "warehouse",
    "delivery_partner": "delivery",
    "order_assistant": "operations",
}

# (label, path, req) or (label, method, path, req, json_body)
EndpointDef = (
    tuple[str, str, list[str] | str]
    | tuple[str, str, str, list[str] | str, dict[str, object] | None]
)

ENDPOINTS: list[EndpointDef] = [
    ("cart", "/api/v1/cart", "customer"),
    (
        "cart_preferred_slot",
        "PATCH",
        "/api/v1/cart/preferred-slot",
        "customer",
        {"slotCode": "S1", "slotDate": "2026-12-31"},
    ),
    (
        "admin_beauty_conflicts",
        "/api/v1/admin/beauty/conflicts",
        ["beauty.content.edit"],
    ),
    (
        "me_routine_items",
        "POST",
        "/api/v1/me/routine/items",
        "customer",
        {"productSlug": "nonexistent-slug", "period": "AM"},
    ),
    ("beauty_tryon_config", "/api/v1/beauty/try-on/config", "public"),
    ("beauty_tryon_catalog", "/api/v1/beauty/try-on/catalog", "public"),
    ("admin_tryon_incomplete", "/api/v1/admin/beauty/try-on/incomplete", ["beauty.content.edit"]),
    (
        "admin_tryon_bulk_toggle",
        "POST",
        "/api/v1/admin/beauty/try-on/bulk-toggle",
        ["beauty.content.edit"],
        {"skuCodes": ["NONEXISTENT"], "enabled": True},
    ),
    ("admin_settings", "/api/v1/admin/settings", ["settings.manage"]),
    ("admin_rbac", "/api/v1/admin/rbac/roles", ["rbac.manage"]),
    ("admin_audit", "/api/v1/admin/audit-logs", ["audit.view"]),
    ("price_approvals", "/api/v1/admin/catalogue/price-approvals", ["price.edit", "price.approve"]),
    (
        "ops_orders",
        "/api/v1/operations/orders",
        ["order.release", "order.hold", "audit.view", "task.pick.assign", "dispatch.handover"],
    ),
    ("pick_my", "/api/v1/fulfilment/picking/my", ["task.pick.complete"]),
    ("pack_my", "/api/v1/fulfilment/packing/my", ["task.pack.complete"]),
    ("qc_my", "/api/v1/fulfilment/qc/my", ["qc.decide"]),
    (
        "inv_adjustments",
        "/api/v1/inventory/adjustments",
        ["stock.receive", "stock.adjust.request", "stock.adjust.approve", "task.pick.assign"],
    ),
    ("delivery_my", "/api/v1/delivery/my", ["delivery.complete"]),
    ("cod_summary", "/api/v1/cod/summary", ["cod.deposit.verify", "cod.settlement.approve"]),
    ("refunds_list", "/api/v1/refunds", ["refund.prepare", "refund.approve", "refund.release"]),
    (
        "reports_sales",
        "/api/v1/reports/sales",
        ["refund.prepare", "refund.approve", "refund.release", "cod.deposit.verify", "audit.view"],
    ),
    ("support_cases", "/api/v1/support/cases", ["case.reply", "case.escalate"]),
    # Batch 4 endpoints
    ("b4_profile", "GET", "/api/v1/me/profile", "customer", None),
    ("b4_feedback", "GET", "/api/v1/me/feedback/pending", "customer", None),
    ("b4_insights", "GET", "/api/v1/products/fresh-tomatoes/insights", "public", None),
    (
        "b4_questions",
        "POST",
        "/api/v1/products/nonexistent-slug/questions",
        "customer",
        {"question": "Check access?"},
    ),
    ("b4_routine", "GET", "/api/v1/me/routine", "customer", None),
    (
        "b4_freshness_claim",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/items/00000000-0000-0000-0000-000000000000/freshness-claim",
        "customer",
        {"reason": "bruised", "photoUrl": "/api/v1/uploads/test.jpg"},
    ),
    (
        "b4_arrival_staff",
        "POST",
        "/api/v1/delivery/HM-000000-0000/arrived",
        ["delivery.complete"],
        {},
    ),
    (
        "b4_arrival_cust",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/arrival-response",
        "customer",
        {"response": "coming_down"},
    ),
    ("b4_guard_pass_cust", "GET", "/api/v1/me/orders/HM-000000-0000/guard-pass", "customer", None),
    ("b4_guard_pass_pub", "GET", "/api/v1/pass/nonexistent-token", "public", None),
    (
        "b4_slot_action",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/slot-action",
        "customer",
        {"action": "confirm"},
    ),
    ("b4_pay_online", "POST", "/api/v1/me/orders/HM-000000-0000/pay-online", "customer", {}),
    (
        "b4_heavy_decision",
        "POST",
        "/api/v1/delivery/assignments/HM-000000-0000/load-decision",
        ["delivery.complete"],
        {"accept": True},
    ),
    ("b4_earnings", "GET", "/api/v1/delivery/partner/earnings", ["delivery.complete"], None),
    # Round 2 Part 1 endpoints
    (
        "r2_edit_preview",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/edit-preview",
        "customer",
        {"changes": [{"kind": "remove", "lineId": "HM-000000-0000-L01"}]},
    ),
    (
        "r2_edit_apply",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/edit",
        "customer",
        {"changes": [{"kind": "remove", "lineId": "HM-000000-0000-L01"}], "quoteVersion": 1},
    ),
    (
        "r2_edit_verify",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/edit/verify-payment",
        "customer",
        {"gatewayOrderId": "order_x", "gatewayPaymentId": "pay_x", "signature": "x"},
    ),
    ("r2_open_orders", "GET", "/api/v1/me/open-orders/eligible", "customer", None),
    (
        "r2_add_items",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/add-items",
        "customer",
        {"items": [{"skuId": "SKU-X", "qty": 1}], "quoteVersion": 1},
    ),
    (
        "r2_subst_prefs",
        "PUT",
        "/api/v1/me/orders/HM-000000-0000/substitution-prefs",
        "customer",
        {"default": "best_match", "lines": []},
    ),
    ("r2_subst_active", "GET", "/api/v1/me/substitutions/active", "customer", None),
    (
        "r2_subst_decide",
        "POST",
        "/api/v1/me/substitutions/00000000-0000-0000-0000-000000000000/decide",
        "customer",
        {"skip": True},
    ),
    (
        "r2_pick_short",
        "POST",
        "/api/v1/fulfilment/pick-lines/00000000-0000-0000-0000-000000000000/short",
        ["fulfilment.substitution.offer"],
        {"shortQty": 1},
    ),
    (
        "r2_pick_offer",
        "POST",
        "/api/v1/fulfilment/pick-lines/00000000-0000-0000-0000-000000000000/offer-substitution",
        ["fulfilment.substitution.offer"],
        {"shortQty": 1, "skuIds": []},
    ),
    (
        "r2_subst_status",
        "GET",
        "/api/v1/fulfilment/substitution-requests/00000000-0000-0000-0000-000000000000",
        ["fulfilment.substitution.offer"],
        None,
    ),
    ("r2_admin_subst", "GET", "/api/v1/admin/substitutions", ["substitution.monitor"], None),
    ("r2_admin_calls", "GET", "/api/v1/admin/ops-call-tasks", ["ops.calltask.manage"], None),
    # Round 2 Part 2 endpoints
    (
        "r2b_elig",
        "GET",
        "/api/v1/me/orders/HM-000000-0000/returns/eligibility",
        "customer",
        None,
    ),
    (
        "r2b_create",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/returns",
        "customer",
        {
            "lines": [{"lineId": "HM-000000-0000-L01", "qty": 1, "reason": "doesnt_fit"}],
            "resolution": "refund",
            "pickupSlotId": "s-09",
        },
    ),
    (
        "r2b_mine",
        "GET",
        "/api/v1/me/returns",
        "customer",
        None,
    ),
    (
        "r2b_detail",
        "GET",
        "/api/v1/me/returns/RT-0000",
        "customer",
        None,
    ),
    (
        "r2b_code",
        "GET",
        "/api/v1/me/returns/RT-0000/pickup-code",
        "customer",
        None,
    ),
    (
        "r2b_handover",
        "POST",
        "/api/v1/me/returns/RT-0000/handover-confirm",
        "customer",
        {"kind": "handover"},
    ),
    (
        "r2b_receipt",
        "GET",
        "/api/v1/me/returns/RT-0000/receipt.pdf",
        "customer",
        None,
    ),
    (
        "r2b_cancel",
        "POST",
        "/api/v1/me/returns/RT-0000/cancel",
        "customer",
        {},
    ),
    (
        "r2b_qcchoice",
        "POST",
        "/api/v1/me/returns/RT-0000/qc-choice",
        "customer",
        {"choice": "send_back"},
    ),
    (
        "r2b_rider_list",
        "GET",
        "/api/v1/delivery/returns/mine",
        ["returns.pickup.check"],
        None,
    ),
    (
        "r2b_scan",
        "POST",
        "/api/v1/delivery/returns/scan",
        ["returns.pickup.check"],
        {"shortCode": "000000"},
    ),
    (
        "r2b_check",
        "POST",
        "/api/v1/delivery/returns/RT-0000/check",
        ["returns.pickup.check"],
        {"checklist": [{"key": "unworn", "pass": True}]},
    ),
    (
        "r2b_otp",
        "POST",
        "/api/v1/delivery/returns/RT-0000/handover-otp",
        ["returns.pickup.check"],
        {"otp": "000000"},
    ),
    (
        "r2b_exch",
        "POST",
        "/api/v1/delivery/returns/RT-0000/exchange-handover",
        ["returns.pickup.check"],
        {},
    ),
    (
        "r2b_complete",
        "POST",
        "/api/v1/delivery/returns/RT-0000/complete",
        ["returns.pickup.check"],
        {},
    ),
    (
        "r2b_qcq",
        "GET",
        "/api/v1/warehouse/returns/qc-queue",
        ["returns.qc"],
        None,
    ),
    (
        "r2b_qc",
        "POST",
        "/api/v1/warehouse/returns/RT-0000/qc",
        ["returns.qc"],
        {"result": "passed"},
    ),
    (
        "r2b_sup_list",
        "GET",
        "/api/v1/support/returns-v2",
        ["return.approve", "returns.partial_refund"],
        None,
    ),
    (
        "r2b_sup_one",
        "GET",
        "/api/v1/support/returns-v2/RT-0000",
        ["return.approve", "returns.partial_refund"],
        None,
    ),
    (
        "r2b_partial",
        "POST",
        "/api/v1/support/returns/RT-0000/partial-refund",
        ["returns.partial_refund"],
        {"amountPaise": 100, "note": "check"},
    ),
    (
        "r2b_pol_list",
        "GET",
        "/api/v1/admin/return-policies",
        ["returns.policy.manage"],
        None,
    ),
    (
        "r2b_pol_create",
        "POST",
        "/api/v1/admin/return-policies",
        ["returns.policy.manage"],
        {
            "policyCode": "rp-fashion",
            "label": "Access probe",
            "rules": {"type": "returnable", "windowDays": 7},
        },
    ),
    (
        "r2b_ver_list",
        "GET",
        "/api/v1/admin/return-policies/00000000-0000-0000-0000-000000000000/versions",
        ["returns.policy.manage"],
        None,
    ),
    (
        "r2b_ver_new",
        "POST",
        "/api/v1/admin/return-policies/00000000-0000-0000-0000-000000000000/versions",
        ["returns.policy.manage"],
        {"rules": {"type": "returnable", "windowDays": 7}},
    ),
    # Round 2 Part 3 endpoints (accessory fit)
    ("r2c_models", "GET", "/api/v1/device-models?q=galaxy", "public", None),
    (
        "r2c_pcompat",
        "GET",
        "/api/v1/products/fresh-tomatoes/compatibility?device=DM-00001",
        "public",
        None,
    ),
    ("r2c_pmodels", "GET", "/api/v1/products/fresh-tomatoes/compatible-models", "public", None),
    (
        "r2c_request",
        "POST",
        "/api/v1/products/fresh-tomatoes/compat-requests",
        "customer",
        {"deviceModelId": "DM-00001"},
    ),
    ("r2c_fit_list", "GET", "/api/v1/me/fit-devices", "customer", None),
    ("r2c_fit_add", "POST", "/api/v1/me/fit-devices", "customer", {"deviceModelId": "DM-00001"}),
    (
        "r2c_fit_patch",
        "PATCH",
        "/api/v1/me/fit-devices/00000000-0000-0000-0000-000000000000",
        "customer",
        {"nickname": "x"},
    ),
    (
        "r2c_fit_del",
        "DELETE",
        "/api/v1/me/fit-devices/00000000-0000-0000-0000-000000000000",
        "customer",
        None,
    ),
    ("r2c_adm_models", "GET", "/api/v1/admin/device-models", ["compat.manage"], None),
    (
        "r2c_adm_model_new",
        "POST",
        "/api/v1/admin/device-models",
        ["compat.manage"],
        {"type": "phone", "brand": "ProbeBrand", "model": "Probe 1", "active": False},
    ),
    (
        "r2c_adm_model_patch",
        "PATCH",
        "/api/v1/admin/device-models/DM-00000",
        ["compat.manage"],
        {"active": True},
    ),
    (
        "r2c_adm_model_import",
        "POST",
        "/api/v1/admin/device-models/import",
        ["compat.manage"],
        {"csv": "type,brand,model\n"},
    ),
    (
        "r2c_adm_compat_get",
        "GET",
        "/api/v1/admin/compatibility?productId=p-elec-005",
        ["compat.manage"],
        None,
    ),
    (
        "r2c_adm_compat_put",
        "PUT",
        "/api/v1/admin/compatibility",
        ["compat.manage"],
        {"rows": [{"productId": "no-such-product", "deviceModelId": "DM-00000", "status": ""}]},
    ),
    (
        "r2c_adm_compat_import",
        "POST",
        "/api/v1/admin/compatibility/import",
        ["compat.manage"],
        {"csv": "product_sku_or_slug,brand,model,variant,status,note\n"},
    ),
    (
        "r2c_adm_acc_type",
        "PUT",
        "/api/v1/admin/compatibility/accessory-type",
        ["compat.manage"],
        {"productId": "no-such-product", "accessoryType": "charger"},
    ),
    ("r2c_adm_settings", "GET", "/api/v1/admin/compatibility/settings", ["compat.manage"], None),
    (
        "r2c_adm_requests",
        "GET",
        "/api/v1/admin/compat-requests",
        ["compat.requests.view", "compat.manage"],
        None,
    ),
    # Checkout v2 endpoints
    ("cv2_smart_defaults", "GET", "/api/v1/checkout/smart-defaults", "customer", None),
    ("cv2_session_get", "GET", "/api/v1/checkout/sessions/CS-000000", "customer", None),
    ("cv2_order_ics", "GET", "/api/v1/orders/HM-000000-0000/calendar.ics", "customer", None),
    (
        "cv2_funnel",
        "GET",
        "/api/v1/admin/reports/checkout-funnel",
        ["refund.prepare", "refund.approve", "refund.release", "cod.deposit.verify", "audit.view"],
        None,
    ),
    # Critical Part 1: Morning Basket subscriptions
    ("c1_sub_my", "GET", "/api/v1/me/subscriptions", "customer", None),
    ("c1_sub_rider", "GET", "/api/v1/delivery/morning-run", ["delivery.complete"], None),
    ("c1_sub_admin", "GET", "/api/v1/admin/subscriptions/overview", ["subscriptions.view"], None),
    # Critical Part 2: Fake COD protection
    ("c2_cod_trust", "GET", "/api/v1/me/cod-trust", "customer", None),
    ("c2_cod_ops", "GET", "/api/v1/operations/cod-protection", ["cod.protection.manage"], None),
    # Critical Part 3: Transit damage proof
    ("c3_custody_me", "GET", "/api/v1/me/orders/HM-000000-0000/custody", "customer", None),
    ("c3_damage_list", "GET", "/api/v1/support/damage-cases", ["case.reply"], None),
    ("c3_inv_serials", "GET", "/api/v1/inventory/serials", ["stock.receive"], None),
    # Critical Part 4: Warranty
    ("c4_warranties_me", "GET", "/api/v1/me/warranties", "customer", None),
    ("c4_warranty_claims", "GET", "/api/v1/support/warranty-claims", ["warranty.manage"], None),
    (
        "c4_warranty_tmpls",
        "GET",
        "/api/v1/admin/warranty-templates",
        ["catalogue.edit"],
        None,
    ),
    # Critical Part 5: Phone exchange
    ("c5_exchange_cards", "GET", "/api/v1/exchange/rate-cards", "public", None),
    ("c5_exchange_admin", "GET", "/api/v1/admin/exchange/log", ["catalogue.edit"], None),
    # Critical Part 6: Restricted goods & shipments
    ("c6_shipments_me", "GET", "/api/v1/me/orders/HM-000000-0000/shipments", "customer", None),
    # Order actions
    ("oa_track_public", "GET", "/api/v1/track/nonexistent-token-0000", "public", None),
    ("c6_courier_rules", "GET", "/api/v1/admin/courier-rules", ["settings.manage"], None),
    # Step 8: technician visit, waitlist, rent enquiries
    (
        "s8_tech_visit",
        "POST",
        "/api/v1/support/cases",
        "customer",
        {
            "orderCode": None,
            "category": "service_visit",
            "message": "Technician visit check",
            "contactPreference": "phone",
        },
    ),
    (
        "s8_waitlist_join",
        "POST",
        "/api/v1/me/waitlist",
        "customer",
        {"product": "nonexistent-product", "size": "M"},
    ),
    ("s8_waitlist_adm", "GET", "/api/v1/admin/waitlist", ["catalogue.edit"], None),
    (
        "s8_rent_new",
        "POST",
        "/api/v1/me/rent-enquiries",
        "customer",
        {"product": "nonexistent-product", "size": "M"},
    ),
    ("s8_rent_adm", "GET", "/api/v1/admin/rent-enquiries", ["catalogue.edit"], None),
    # Step 8b: Admin Users (staff list, invite/activation, role change, deactivate, reset TOTP)
    ("s8b_staff_list", "GET", "/api/v1/admin/staff", ["staff.manage"], None),
    (
        "s8b_staff_invite",
        "POST",
        "/api/v1/admin/staff",
        ["staff.manage"],
        {
            "employeeId": "ADM-001",
            "name": "Verify Access",
            "roleCode": "picker",
            "portal": "warehouse",
        },
    ),
    (
        "s8b_staff_act_link",
        "POST",
        "/api/v1/admin/staff/NONEXISTENT-999/activation-link",
        ["staff.manage"],
        None,
    ),
    (
        "s8b_staff_activate",
        "POST",
        "/api/v1/staff/activate",
        "public",
        {"token": "nonexistent-token-00000000000000", "newSecret": "482915"},
    ),
    (
        "s8b_staff_role",
        "PATCH",
        "/api/v1/admin/staff/NONEXISTENT-999",
        ["staff.manage"],
        {"roleCode": "picker"},
    ),
    (
        "s8b_staff_active",
        "PATCH",
        "/api/v1/admin/staff/NONEXISTENT-999",
        ["staff.manage"],
        {"active": False},
    ),
    (
        "s8b_staff_totp_rst",
        "POST",
        "/api/v1/admin/staff/NONEXISTENT-999/reset-totp",
        ["staff.secret.reset"],
        None,
    ),
    # Phone orders ("Order on call")
    ("po_public_info", "GET", "/api/v1/phone-orders/public-info", "public", None),
    (
        "po_cust_lookup",
        "POST",
        "/api/v1/phone-orders/customers/lookup",
        ["customers.lookup_by_phone"],
        {"phone": "9876543210"},
    ),
    (
        "po_cust_create",
        "POST",
        "/api/v1/phone-orders/customers",
        ["customers.create_basic"],
        {
            "phone": "9876543210",
            "name": "Verify Access",
            "address": {"line1": "123 St", "area": "Peelamedu", "pincode": "641004"},
        },
    ),
    (
        "po_cust_reveal",
        "POST",
        "/api/v1/phone-orders/customers/00000000-0000-0000-0000-000000000000/reveal",
        ["phone_orders.create"],
        {"field": "phone", "reason": "Verify access check"},
    ),
    (
        "po_prod_search",
        "GET",
        "/api/v1/phone-orders/products/search?q=tomato",
        ["phone_orders.create"],
        None,
    ),
    (
        "po_sess_create",
        "POST",
        "/api/v1/phone-orders/sessions",
        ["phone_orders.create"],
        {"customerId": "00000000-0000-0000-0000-000000000000"},
    ),
    (
        "po_sess_last",
        "POST",
        "/api/v1/phone-orders/sessions/PO-000000/same-as-last",
        ["phone_orders.create"],
        None,
    ),
    (
        "po_sess_patch",
        "PATCH",
        "/api/v1/phone-orders/sessions/PO-000000",
        ["phone_orders.create"],
        {},
    ),
    (
        "po_sess_send",
        "POST",
        "/api/v1/phone-orders/sessions/PO-000000/send-otp",
        ["phone_orders.create"],
        None,
    ),
    (
        "po_sess_verify",
        "POST",
        "/api/v1/phone-orders/sessions/PO-000000/verify-otp",
        ["phone_orders.create"],
        {"otp": "123456", "quoteVersion": 1},
    ),
    ("po_mine", "GET", "/api/v1/phone-orders/mine", ["phone_orders.view_own"], None),
    ("po_detail", "GET", "/api/v1/phone-orders/HM-000000-0000", ["phone_orders.view_own"], None),
    (
        "po_link_resend",
        "POST",
        "/api/v1/phone-orders/HM-000000-0000/payment-link/resend",
        ["phone_orders.create"],
        None,
    ),
    (
        "po_switch_cod",
        "POST",
        "/api/v1/phone-orders/HM-000000-0000/switch-to-cod",
        ["phone_orders.create"],
        None,
    ),
    (
        "po_cancel",
        "POST",
        "/api/v1/phone-orders/HM-000000-0000/cancel",
        ["phone_orders.create"],
        {"reason": "Verify access check"},
    ),
    ("po_pay_summary", "GET", "/api/v1/pay/nonexistent-token-0000", "public", None),
    ("po_pay_start", "POST", "/api/v1/pay/nonexistent-token-0000/start", "public", None),
    ("po_adm_list", "GET", "/api/v1/admin/phone-orders", ["phone_orders.view_all"], None),
    ("po_adm_report", "GET", "/api/v1/admin/phone-orders/report", ["phone_orders.reports"], None),
    # Round 3A Part 1: Bank transfer & Finance statement matching
    ("bt_me_get", "GET", "/api/v1/me/orders/HM-000000-0000/bank-transfer", "customer", None),
    (
        "bt_me_utr",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/bank-transfer/utr",
        "customer",
        {"utr": "HDFC123456789012"},
    ),
    ("bt_fin_imports_list", "GET", "/api/v1/finance/bank-statements", ["bank.view"], None),
    ("bt_fin_lines", "GET", "/api/v1/finance/bank-lines", ["bank.view"], None),
    ("bt_fin_exps", "GET", "/api/v1/finance/bank-expectations", ["bank.view"], None),
    (
        "bt_fin_confirm",
        "POST",
        "/api/v1/finance/bank-lines/00000000-0000-0000-0000-000000000000/confirm",
        ["bank.match"],
        {},
    ),
    (
        "bt_fin_manual",
        "POST",
        "/api/v1/finance/bank-lines/00000000-0000-0000-0000-000000000000/manual-match",
        ["bank.match"],
        {"orderCode": "HM-000000-0000", "reason": "probe"},
    ),
    (
        "bt_fin_ignore",
        "POST",
        "/api/v1/finance/bank-lines/00000000-0000-0000-0000-000000000000/ignore",
        ["bank.match"],
        {"reason": "probe"},
    ),
    (
        "bt_fin_approve",
        "POST",
        "/api/v1/finance/bank-matches/00000000-0000-0000-0000-000000000000/approve",
        ["bank.match.approve"],
        {},
    ),
    (
        "bt_fin_reject",
        "POST",
        "/api/v1/finance/bank-matches/00000000-0000-0000-0000-000000000000/reject",
        ["bank.match.approve"],
        {"reason": "probe"},
    ),
    ("bt_fin_recon", "GET", "/api/v1/finance/bank-reconciliation", ["bank.view"], None),
    # Round 3A Part 2: Offers forecast/live, public promise, reorder radar
    ("p2_promise", "GET", "/api/v1/catalogue/promise", "public", None),
    (
        "p2_offer_forecast",
        "POST",
        "/api/v1/admin/offers/forecast",
        ["offers.forecast"],
        {
            "skuIds": [],
            "dealPricePaise": 59900,
            "startsAt": "2026-12-30T00:00:00Z",
            "endsAt": "2026-12-31T00:00:00Z",
        },
    ),
    (
        "p2_offer_live",
        "GET",
        "/api/v1/admin/offers/00000000-0000-0000-0000-000000000000/live",
        ["offers.forecast"],
        None,
    ),
    ("p2_reorder_list", "GET", "/api/v1/inventory/reorder-suggestions", ["reorder.manage"], None),
    (
        "p2_reorder_order",
        "POST",
        "/api/v1/inventory/reorder-suggestions/00000000-0000-0000-0000-000000000000/order",
        ["reorder.manage"],
        {},
    ),
    (
        "p2_reorder_dismiss",
        "POST",
        "/api/v1/inventory/reorder-suggestions/00000000-0000-0000-0000-000000000000/dismiss",
        ["reorder.manage"],
        {"reason": "probe"},
    ),
    # Round 3A Part 3: Business (B2B) accounts & quotes
    ("b2b_me_get", "GET", "/api/v1/me/business-account", "customer", None),
    ("b2b_me_quotes", "GET", "/api/v1/me/quotes", "customer", None),
    ("b2b_me_quote_get", "GET", "/api/v1/me/quotes/QT-000000-0000", "customer", None),
    ("b2b_me_quote_accept", "POST", "/api/v1/me/quotes/QT-000000-0000/accept", "customer", {}),
    ("b2b_me_quote_decline", "POST", "/api/v1/me/quotes/QT-000000-0000/decline", "customer", {}),
    ("b2b_me_quote_reorder", "POST", "/api/v1/me/quotes/QT-000000-0000/reorder", "customer", {}),
    ("b2b_staff_apps", "GET", "/api/v1/b2b/applications", ["b2b.view"], None),
    (
        "b2b_staff_app_approve",
        "POST",
        "/api/v1/b2b/applications/00000000-0000-0000-0000-000000000000/approve",
        ["b2b.approve"],
        {},
    ),
    (
        "b2b_staff_app_reject",
        "POST",
        "/api/v1/b2b/applications/00000000-0000-0000-0000-000000000000/reject",
        ["b2b.approve"],
        {"reason": "probe"},
    ),
    (
        "b2b_staff_app_suspend",
        "POST",
        "/api/v1/b2b/applications/00000000-0000-0000-0000-000000000000/suspend",
        ["b2b.approve"],
        {"reason": "probe"},
    ),
    ("b2b_staff_quotes", "GET", "/api/v1/b2b/quotes", ["b2b.view"], None),
    (
        "b2b_staff_quote_price",
        "PUT",
        "/api/v1/b2b/quotes/QT-000000-0000/price",
        ["b2b.quote.price"],
        {
            "pricedLines": [
                {"skuId": "00000000-0000-0000-0000-000000000000", "qty": 1, "unitPricePaise": 1000}
            ]
        },
    ),
    (
        "b2b_staff_quote_send",
        "POST",
        "/api/v1/b2b/quotes/QT-000000-0000/send",
        ["b2b.quote.price"],
        {},
    ),
    (
        "b2b_staff_quote_cancel",
        "POST",
        "/api/v1/b2b/quotes/QT-000000-0000/cancel",
        ["b2b.quote.price"],
        {"reason": "probe"},
    ),
    # Round 3B Part 1: Warehouse readiness + packing checklist
    ("r3b_board", "GET", "/api/v1/fulfilment/board?view=pick", ["fulfilment.board.view"], None),
    (
        "r3b_pkg_checklist_get",
        "GET",
        "/api/v1/fulfilment/packages/NONEXISTENT/checklist",
        ["fulfilment.board.view"],
        None,
    ),
    (
        "r3b_pkg_checklist_set",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/checklist",
        ["fulfilment.checklist.complete"],
        {"checkedKeys": []},
    ),
    (
        "r3b_pkg_complete",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/complete",
        ["fulfilment.checklist.complete"],
        None,
    ),
    (
        "r3b_picklist_pdf",
        "GET",
        "/api/v1/fulfilment/my-pick-list.pdf",
        ["fulfilment.picklist.print"],
        None,
    ),
    ("r3b_bays", "GET", "/api/v1/fulfilment/bays", ["fulfilment.board.view"], None),
    (
        "r3b_bay_override",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/bay",
        ["warehouse.config.manage"],
        {"bayCode": "B1", "reason": "probe"},
    ),
    (
        "r3b_late_packs",
        "GET",
        "/api/v1/warehouse/reports/late-packs",
        ["warehouse.reports.view"],
        None,
    ),
    (
        "r3b_adm_checklists_get",
        "GET",
        "/api/v1/admin/packing-checklists",
        ["warehouse.config.manage"],
        None,
    ),
    (
        "r3b_adm_checklists_put",
        "PUT",
        "/api/v1/admin/packing-checklists",
        ["warehouse.config.manage"],
        {"profile": "default", "items": [], "active": True},
    ),
    (
        "r3b_adm_bays_get",
        "GET",
        "/api/v1/admin/dispatch-bays",
        ["warehouse.config.manage"],
        None,
    ),
    (
        "r3b_adm_bays_put",
        "PUT",
        "/api/v1/admin/dispatch-bays",
        ["warehouse.config.manage"],
        {"bays": []},
    ),
    (
        "r3b_adm_zones_get",
        "GET",
        "/api/v1/admin/zone-travel-times",
        ["warehouse.config.manage"],
        None,
    ),
    (
        "r3b_adm_zones_put",
        "PUT",
        "/api/v1/admin/zone-travel-times",
        ["warehouse.config.manage"],
        {"zones": []},
    ),
    # Round 3B Part 2: Services hub, refurbished, home-made & regional, smart search
    ("r3b_services_hub", "GET", "/api/v1/services/hub", "public", None),
    ("r3b_refurb_list", "GET", "/api/v1/refurbished", "public", None),
    ("r3b_refurb_get", "GET", "/api/v1/refurbished/RF-000000-0000", "public", None),
    ("r3b_homemade", "GET", "/api/v1/food/home-made", "public", None),
    ("r3b_maker_get", "GET", "/api/v1/makers/nonexistent-maker", "public", None),
    ("r3b_smart_search", "GET", "/api/v1/search/smart?q=murukku", "public", None),
    ("r3b_staff_refurb_list", "GET", "/api/v1/staff/refurbished", ["refurb.manage"], None),
    (
        "r3b_staff_refurb_intake",
        "POST",
        "/api/v1/staff/refurbished",
        ["refurb.manage"],
        {"skuCode": "NONEXISTENT", "serialNumber": "SN-0", "pricePaise": 1000},
    ),
    (
        "r3b_staff_refurb_inspect",
        "POST",
        "/api/v1/staff/refurbished/RF-000000-0000/inspect",
        ["refurb.manage"],
        {"checks": [], "grade": "A", "pricePaise": 1000, "publish": False},
    ),
    ("r3b_adm_reg_tags_get", "GET", "/api/v1/admin/regional-tags", ["regional.manage"], None),
    (
        "r3b_adm_reg_tags_put",
        "PUT",
        "/api/v1/admin/regional-tags",
        ["regional.manage"],
        {"tags": []},
    ),
    ("r3b_adm_syn_get", "GET", "/api/v1/admin/search-synonyms", ["regional.manage"], None),
    (
        "r3b_adm_syn_put",
        "PUT",
        "/api/v1/admin/search-synonyms",
        ["regional.manage"],
        {"entries": []},
    ),
    # Round 3B Part 3: Appliance installation & fit check
    (
        "r3b_fit_template",
        "GET",
        "/api/v1/fit-check/templates/elec-tv",
        "public",
        None,
    ),
    (
        "r3b_fit_submit",
        "POST",
        "/api/v1/fit-check",
        "public",
        {"product": "nonexistent-product", "answers": {}},
    ),
    (
        "r3b_inst_terms",
        "GET",
        "/api/v1/installation-terms/elec-tv",
        "public",
        None,
    ),
    ("r3b_my_inst_list", "GET", "/api/v1/me/installations", "customer", None),
    (
        "r3b_my_inst_get",
        "GET",
        "/api/v1/me/installations/INST-000000-0000",
        "customer",
        None,
    ),
    (
        "r3b_my_inst_rate",
        "POST",
        "/api/v1/me/installations/INST-000000-0000/rate",
        "customer",
        {"rating": 5, "feedback": "Great"},
    ),
    ("r3b_staff_inst_list", "GET", "/api/v1/staff/installations", ["installation.manage"], None),
    (
        "r3b_staff_inst_reg",
        "POST",
        "/api/v1/staff/installations/INST-000000-0000/register-brand",
        ["installation.manage"],
        {"brandTicketNo": "BT-001"},
    ),
    (
        "r3b_staff_inst_status",
        "POST",
        "/api/v1/staff/installations/INST-000000-0000/status",
        ["installation.manage"],
        {"status": "completed", "note": "Done"},
    ),
    (
        "r3b_adm_fit_tmpl_get",
        "GET",
        "/api/v1/admin/fit-check-templates",
        ["installation.manage"],
        None,
    ),
    (
        "r3b_adm_fit_tmpl_put",
        "PUT",
        "/api/v1/admin/fit-check-templates",
        ["installation.manage"],
        {"categoryCode": "default", "questions": [], "active": True},
    ),
    (
        "r3b_adm_inst_terms_get",
        "GET",
        "/api/v1/admin/installation-terms",
        ["installation.manage"],
        None,
    ),
    (
        "r3b_adm_inst_terms_put",
        "PUT",
        "/api/v1/admin/installation-terms",
        ["installation.manage"],
        {
            "categoryCode": "default",
            "includedText": "Included",
            "extraChargesText": "Extra",
            "slaHours": 48,
            "active": True,
        },
    ),
    # Beauty Real Part 1: beauty content, brand documents, batch QC
    (
        "br_adm_prod_beauty_put",
        "PUT",
        "/api/v1/admin/products/NONEXISTENT/beauty",
        ["beauty.content.edit"],
        {"beautyType": "other"},
    ),
    (
        "br_adm_sku_beauty_put",
        "PUT",
        "/api/v1/admin/skus/NONEXISTENT/beauty",
        ["beauty.content.edit"],
        {"format": "full"},
    ),
    ("br_adm_docs_get", "GET", "/api/v1/admin/brand-documents", ["brand.documents.manage"], None),
    (
        "br_adm_docs_post",
        "POST",
        "/api/v1/admin/brand-documents",
        ["brand.documents.manage"],
        {
            "brand": "Lakme",
            "docType": "authorisation_letter",
            "title": "Auth",
            "validFrom": "2026-01-01",
        },
    ),
    (
        "br_adm_docs_verify",
        "POST",
        "/api/v1/admin/brand-documents/00000000-0000-0000-0000-000000000000/verify",
        ["brand.documents.verify"],
        None,
    ),
    (
        "br_adm_docs_reject",
        "POST",
        "/api/v1/admin/brand-documents/00000000-0000-0000-0000-000000000000/reject",
        ["brand.documents.verify"],
        {"reason": "Expired"},
    ),
    (
        "br_wh_batch_qc_post",
        "POST",
        "/api/v1/warehouse/batches/00000000-0000-0000-0000-000000000000/qc-check",
        ["batch.qc.record"],
        {"sealOk": True, "packagingOk": True, "expiryLabelMatches": True},
    ),
    (
        "br_wh_batch_qc_get",
        "GET",
        "/api/v1/warehouse/batches/00000000-0000-0000-0000-000000000000/qc-checks",
        ["batch.qc.record"],
        None,
    ),
    # Beauty Real Part 2: sample credits & avoid ingredients
    ("br_me_sample_credits", "GET", "/api/v1/me/sample-credits", "customer", None),
    ("br_me_avoid_get", "GET", "/api/v1/me/beauty-profile/avoid-ingredients", "customer", None),
    (
        "br_me_avoid_put",
        "PUT",
        "/api/v1/me/beauty-profile/avoid-ingredients",
        "customer",
        {"ingredients": ["paraben"]},
    ),
    # Beauty Upgrades Part 2: Genuine proof
    ("bu_verify_seal", "GET", "/api/v1/seals/NONEXISTENT/verify", "public", None),
    (
        "bu_prod_provenance",
        "GET",
        "/api/v1/products/nonexistent-product/provenance",
        "public",
        None,
    ),
    (
        "bu_me_item_prov",
        "GET",
        "/api/v1/me/orders/HM-000000-0000/items/00000000-0000-0000-0000-000000000000/provenance",
        "customer",
        None,
    ),
    (
        "bu_me_auth_claim_post",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/items/00000000-0000-0000-0000-000000000000/authenticity-claims",
        "customer",
        {"photos": ["a.jpg", "b.jpg"], "description": "Seal looks tampered"},
    ),
    ("bu_me_auth_claims", "GET", "/api/v1/me/authenticity-claims", "customer", None),
    (
        "bu_pkg_seals_print",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/seals/print",
        ["seal.print"],
        None,
    ),
    (
        "bu_pkg_seal_apply",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/seals/NONEXISTENT/apply",
        ["seal.apply"],
        None,
    ),
    (
        "bu_pkg_seal_reprint",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/seals/NONEXISTENT/reprint",
        ["seal.print"],
        None,
    ),
    (
        "bu_staff_auth_claims",
        "GET",
        "/api/v1/authenticity-claims",
        ["auth_claim.manage"],
        None,
    ),
    (
        "bu_staff_claim_status",
        "POST",
        "/api/v1/authenticity-claims/AC-000000-0000/status",
        ["auth_claim.manage"],
        {"status": "checking_with_brand", "note": "Checking"},
    ),
    (
        "bu_staff_claim_decide",
        "POST",
        "/api/v1/authenticity-claims/AC-000000-0000/decide",
        ["auth_claim.decide"],
        {"outcome": "genuine", "note": "Verified"},
    ),
    (
        "bu_adm_batch_hold",
        "POST",
        "/api/v1/admin/batches/00000000-0000-0000-0000-000000000000/hold",
        ["batch.hold.manage"],
        {"reason": "Quality check"},
    ),
    (
        "bu_adm_batch_release",
        "POST",
        "/api/v1/admin/batches/00000000-0000-0000-0000-000000000000/release",
        ["batch.hold.manage"],
        {"reason": "Cleared"},
    ),
    # Beauty Upgrades Part 3: Heat-safe delivery
    ("bu_heat_status", "GET", "/api/v1/delivery/heat-status", "public", None),
    (
        "bu_consent_text",
        "GET",
        "/api/v1/delivery/consent-texts/leave_at_door_heat",
        "public",
        None,
    ),
    (
        "bu_me_drop_pref",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/drop-preference",
        "customer",
        {"dropPreference": "hand_to_me"},
    ),
    (
        "bu_pkg_heat_pouch",
        "POST",
        "/api/v1/fulfilment/packages/NONEXISTENT/heat-pouch",
        ["fulfilment.checklist.complete"],
        {"applied": True},
    ),
    (
        "bu_rider_box_open",
        "POST",
        "/api/v1/delivery/orders/HM-000000-0000/heat-box-open",
        ["delivery.complete"],
        None,
    ),
    (
        "bu_rider_left_door",
        "POST",
        "/api/v1/delivery/orders/HM-000000-0000/left-at-door",
        ["delivery.complete"],
        {"dropSpot": "Shaded shoe rack"},
    ),
    (
        "bu_rider_door_refusal",
        "POST",
        "/api/v1/delivery/orders/HM-000000-0000/door-refusal",
        ["delivery.complete"],
        {"reason": "Melted", "resolution": "redeliver"},
    ),
    (
        "bu_rider_return_wh",
        "POST",
        "/api/v1/delivery/orders/HM-000000-0000/return-to-warehouse",
        ["delivery.complete"],
        {"reason": "Customer not home"},
    ),
    ("bu_ops_heat_board", "GET", "/api/v1/ops/heat-board", ["heat.board.view"], None),
    (
        "bu_adm_heat_override",
        "PUT",
        "/api/v1/admin/heat/override",
        ["heat.manage"],
        {"hotDay": True, "reason": "Probe"},
    ),
    (
        "bu_adm_consent_put",
        "PUT",
        "/api/v1/admin/consent-texts/leave_at_door_heat",
        ["consent.texts.manage"],
        {"title": "Leave at door", "bodyText": "Consent text for leaving beauty items at door."},
    ),
    # Beauty Upgrades Part 4: Routine coach
    ("bu_coach_preview", "GET", "/api/v1/me/routine/preview", "customer", None),
    (
        "bu_coach_item_patch",
        "PATCH",
        "/api/v1/me/routine/items/NONEXISTENT",
        "customer",
        {"nightReminder": False},
    ),
    (
        "bu_coach_checkin",
        "POST",
        "/api/v1/me/routine/items/NONEXISTENT/checkin",
        "customer",
        {"feeling": "great"},
    ),
    (
        "bu_adm_coach_rules_get",
        "GET",
        "/api/v1/admin/beauty/routine-rules",
        ["beauty.content.edit"],
        None,
    ),
    (
        "bu_adm_coach_rules_put",
        "PUT",
        "/api/v1/admin/beauty/routine-rules",
        ["beauty.content.edit"],
        {"rules": []},
    ),
    (
        "bu_adm_coach_plans_get",
        "GET",
        "/api/v1/admin/beauty/intro-plans",
        ["beauty.content.edit"],
        None,
    ),
    (
        "bu_adm_coach_plans_put",
        "PUT",
        "/api/v1/admin/beauty/intro-plans",
        ["beauty.content.edit"],
        {"plans": []},
    ),
    # Food Real Part 2: Expiry & Disposal
    (
        "fr_expiry_summary",
        "GET",
        "/api/v1/inventory/expiry-summary",
        ["inventory.expiry.view"],
        None,
    ),
    (
        "fr_disposal_list",
        "GET",
        "/api/v1/inventory/disposal-tasks",
        ["inventory.disposal.manage"],
        None,
    ),
    (
        "fr_disposal_done",
        "POST",
        "/api/v1/inventory/disposal-tasks/00000000-0000-0000-0000-000000000000/done",
        ["inventory.disposal.manage"],
        {"disposedQty": 1, "reason": "disposed"},
    ),
    (
        "fr_pick_batch_override",
        "POST",
        "/api/v1/fulfilment/picks/00000000-0000-0000-0000-000000000000/batch-override",
        ["fulfilment.batch.override"],
        {"batchNo": "B-01", "reason": "Manual override"},
    ),
    # Food Real Part 3: Cart patch & catalogue option-prices / substitute-preview
    (
        "fr_cart_patch",
        "PATCH",
        "/api/v1/cart",
        "customer",
        {"substitutionDefault": "best_match"},
    ),
    (
        "fr_option_prices",
        "GET",
        "/api/v1/catalogue/products/NONEXISTENT/option-prices",
        "public",
        None,
    ),
    (
        "fr_subst_preview",
        "GET",
        "/api/v1/catalogue/products/NONEXISTENT/substitute-preview",
        "public",
        None,
    ),
    # Food Real Part 4: Quality claims
    (
        "fr_quality_claims",
        "POST",
        "/api/v1/me/orders/HM-000000-0000/items/00000000-0000-0000-0000-000000000000/quality-claims",
        "customer",
        {"reason": "Spoiled produce", "photoKey": "k.jpg"},
    ),
    # Food Real Part 5: Distance & delivery fee
    (
        "fr_adm_del_fee_get",
        "GET",
        "/api/v1/admin/delivery-fee",
        ["delivery.fee.manage"],
        None,
    ),
    (
        "fr_adm_del_fee_put",
        "PUT",
        "/api/v1/admin/delivery-fee",
        ["delivery.fee.manage"],
        {"freeOrderPaise": 30000, "tiers": [{"maxKm": 5, "feePaise": 2500}]},
    ),
    (
        "fr_adm_recompute_dist",
        "POST",
        "/api/v1/admin/addresses/recompute-distances",
        ["addresses.distance.recompute"],
        None,
    ),
    # Food Real Part 7: Food details editor
    (
        "fr_adm_food_details_get",
        "GET",
        "/api/v1/admin/catalogue/food-details",
        ["food.content.edit"],
        None,
    ),
    (
        "fr_adm_food_details_put",
        "PUT",
        "/api/v1/admin/catalogue/products/NONEXISTENT/food-details",
        ["food.content.edit"],
        {"storage": "chilled"},
    ),
    # Food Real Part 8: Public food policy endpoint
    (
        "fr_policies_food",
        "GET",
        "/api/v1/policies/food",
        "public",
        None,
    ),
]


def _force_test_db_env() -> None:
    """Ensure verify_access NEVER runs against the dev database 'hypermart'."""
    env_path = Path(__file__).resolve().parents[2] / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip("'\""))

    for key in ("DATABASE_URL", "MIGRATION_DATABASE_URL"):
        raw = os.environ.get(key, "")
        if raw:
            parsed = urlparse(raw)
            os.environ[key] = urlunparse(parsed._replace(path="/hypermart_test"))

    os.environ["APP_ENV"] = "development"
    os.environ["DEV_RELAXED_RATE_LIMITS"] = "true"
    get_settings.cache_clear()

    db_name = urlparse(get_settings().DATABASE_URL).path.lstrip("/")
    if db_name != "hypermart_test":
        raise RuntimeError(f"Refusing to run verify_access on non-test DB '{db_name}'")


def _expected_status(role: str, req: list[str] | str) -> int:
    if req == "public":
        return 200
    if req == "customer":
        return 200 if role == "customer" else 401
    if role == "customer":
        return 403
    grants = ROLE_GRANTS.get(role, {})
    return 200 if any(p in grants for p in req) else 403


async def _login_customer(client: AsyncClient, phone: str = "9876543210") -> None:
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies.get("hm_csrf") or ""
    r1 = await client.post(
        "/api/v1/auth/customer/otp/send",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone},
    )
    if r1.status_code == 429:
        wait_s = int(r1.json().get("error", {}).get("details", {}).get("retryAfterSeconds", 2))
        await asyncio.sleep(wait_s + 0.5)
        r1 = await client.post(
            "/api/v1/auth/customer/otp/send",
            headers={"X-CSRF-Token": csrf},
            json={"phone": phone},
        )
    if r1.status_code != 200:
        raise RuntimeError(f"Customer OTP send failed: {r1.status_code} {r1.text}")
    inbox = await client.get(f"/api/v1/dev/otp-inbox?phone={phone}")
    code = inbox.json()["data"]["code"]
    csrf = client.cookies.get("hm_csrf") or csrf
    r2 = await client.post(
        "/api/v1/auth/customer/otp/verify",
        headers={"X-CSRF-Token": csrf},
        json={"phone": phone, "code": code},
    )
    if r2.status_code != 200:
        raise RuntimeError(f"Customer OTP verify failed: {r2.status_code} {r2.text}")


async def _login_staff(client: AsyncClient, employee_id: str, portal: str, tier: int) -> None:
    settings = get_settings()
    await client.get("/api/v1/auth/csrf")
    csrf = client.cookies.get("hm_csrf") or ""
    cred = settings.DEV_STAFF_PIN if tier == 3 else settings.DEV_STAFF_PASSWORD
    res = await client.post(
        "/api/v1/auth/staff/login",
        headers={"X-CSRF-Token": csrf},
        json={"employeeId": employee_id, "credential": cred, "portal": portal},
    )
    if res.status_code != 200:
        raise RuntimeError(f"Staff login failed for {employee_id}: {res.status_code} {res.text}")
    data = res.json().get("data", {})
    if data.get("totpRequired") or data.get("requiresTotp"):
        async with get_session_factory()() as db:
            st = await db.scalar(select(Staff).where(Staff.employee_id == employee_id))
            assert st is not None
            enc_key = settings.TOTP_ENCRYPTION_KEY or ""
            if not st.totp_secret_enc:
                secret = pyotp.random_base32()
                st.totp_secret_enc = encrypt_secret(secret, enc_key)
                st.totp_enabled = True
            else:
                secret = decrypt_secret(st.totp_secret_enc, enc_key)
            st.totp_last_used_step = None
            await db.commit()
        totp_code = pyotp.TOTP(secret).now()
        csrf = client.cookies.get("hm_csrf") or csrf
        res2 = await client.post(
            "/api/v1/auth/staff/totp/verify",
            headers={"X-CSRF-Token": csrf},
            json={"code": totp_code},
        )
        if res2.status_code != 200:
            raise RuntimeError(
                f"TOTP verify failed for {employee_id}: {res2.status_code} {res2.text}"
            )


async def run_verify_access() -> int:
    _force_test_db_env()
    from app.main import app
    from app.seed.dev_credentials import run_dev_credentials
    from app.seed.load_master import sync_permissions

    async with get_session_factory()() as db:
        await sync_permissions(db)
        oa = await db.scalar(select(Staff).where(Staff.employee_id == "OA-601"))
        if oa is None:
            db.add(
                Staff(
                    employee_id="OA-601",
                    name="Kiran Phone Assistant",
                    role_code="order_assistant",
                    portal="operations",
                    active=True,
                )
            )
        await db.commit()

    await run_dev_credentials()

    mismatches = 0
    rows: list[str] = []

    roles_order = ["customer", *_ROLE_EMPLOYEE.keys()]
    tier_by_role = {r.code: r.tier for r in ROLE_DEFS}

    for role in roles_order:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://127.0.0.1:8000",
            headers={"Origin": "http://localhost:3000"},
        ) as client:
            if role == "customer":
                await _login_customer(client)
            else:
                emp = _ROLE_EMPLOYEE[role]
                await _login_staff(client, emp, _PORTAL_FOR_ROLE[role], tier_by_role[role])

            for ep in ENDPOINTS:
                if len(ep) == 3:
                    ep_name, path, req = ep
                    method, body = "GET", None
                else:
                    ep_name, method, path, req, body = ep
                expected = _expected_status(role, req)
                if method == "GET":
                    resp = await client.get(path)
                else:
                    csrf = client.cookies.get("hm_csrf") or ""
                    resp = await client.request(
                        method,
                        path,
                        headers={
                            "X-CSRF-Token": csrf,
                            "Idempotency-Key": f"verify-access-{ep_name}",
                        },
                        json=body,
                    )
                actual = resp.status_code
                # For authorized calls to dummy IDs (404), passing auth/RBAC is what matters
                allowed_ok: tuple[int, ...] = (200, 201, 404, 409)
                if ep_name == "s8b_staff_activate":
                    allowed_ok = (200, 400)
                ok = (actual in allowed_ok) if expected == 200 else (actual == expected)
                if not ok:
                    mismatches += 1
                mark = "OK" if ok else "MISMATCH"
                rows.append(f"{role:<20} | {ep_name:<18} | exp={expected} | act={actual} | {mark}")

    print("\n".join(rows))
    print(f"\nSummary: {len(rows)} checks, {mismatches} mismatches")
    return 0 if mismatches == 0 else 1


def main() -> None:
    rc = asyncio.run(run_verify_access())
    sys.exit(rc)


if __name__ == "__main__":
    main()
