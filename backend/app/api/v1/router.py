from fastapi import APIRouter

from app.api.v1.admin_auth import router as admin_auth_router
from app.api.v1.admin_catalogue import router as admin_catalogue_router
from app.api.v1.admin_locations import router as admin_locations_router
from app.api.v1.admin_rbac import router as admin_rbac_router
from app.api.v1.admin_settings import router as admin_settings_router
from app.api.v1.admin_staff import router as admin_staff_router
from app.api.v1.admin_tools import router as admin_tools_router
from app.api.v1.auth import router as auth_router
from app.api.v1.b2b import router as b2b_router
from app.api.v1.bank_transfer import router as bank_transfer_router
from app.api.v1.batch4 import router as batch4_router
from app.api.v1.beauty_real import router as beauty_real_router
from app.api.v1.beauty_tryon import router as beauty_tryon_router
from app.api.v1.cart import router as cart_router
from app.api.v1.catalogue import router as catalogue_router
from app.api.v1.checkout import router as checkout_router
from app.api.v1.checkout_v2 import router as checkout_v2_router
from app.api.v1.cod import router as cod_router
from app.api.v1.cod_protection import router as cod_protection_router
from app.api.v1.compat import router as compat_router
from app.api.v1.custody import router as custody_router
from app.api.v1.customer import router as customer_router
from app.api.v1.delivery import router as delivery_router
from app.api.v1.demand import router as demand_router
from app.api.v1.events import router as events_router
from app.api.v1.exchange import router as exchange_router
from app.api.v1.expiry import router as expiry_router
from app.api.v1.fulfilment import router as fulfilment_router
from app.api.v1.genuine_proof import router as genuine_proof_router
from app.api.v1.health import router as health_router
from app.api.v1.heat_delivery import router as heat_delivery_router
from app.api.v1.help import router as help_router
from app.api.v1.installations import router as installations_router
from app.api.v1.inventory import router as inventory_router
from app.api.v1.locations import router as locations_router
from app.api.v1.notifications import router as notifications_router
from app.api.v1.offers_reorder import router as offers_reorder_router
from app.api.v1.operations import router as operations_router
from app.api.v1.order_actions import router as order_actions_router
from app.api.v1.order_edits import router as order_edits_router
from app.api.v1.orders import router as orders_router
from app.api.v1.payments import router as payments_router
from app.api.v1.phone_orders import router as phone_orders_router
from app.api.v1.pricing import router as pricing_router
from app.api.v1.refunds import router as refunds_router
from app.api.v1.reports import router as reports_router
from app.api.v1.returns import router as returns_router
from app.api.v1.returns_v2 import router as returns_v2_router
from app.api.v1.routine_coach import router as routine_coach_router
from app.api.v1.samples import router as samples_router
from app.api.v1.services_hub import router as services_hub_router
from app.api.v1.shipments import router as shipments_router
from app.api.v1.subscriptions import router as subscriptions_router
from app.api.v1.support import router as support_router
from app.api.v1.support_contact import router as support_contact_router
from app.api.v1.uploads import router as uploads_router
from app.api.v1.warehouse_readiness import router as warehouse_readiness_router
from app.api.v1.warranty import router as warranty_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(help_router)
api_router.include_router(events_router)
api_router.include_router(notifications_router)
api_router.include_router(auth_router)
api_router.include_router(cart_router)
api_router.include_router(catalogue_router)
api_router.include_router(checkout_router)
api_router.include_router(checkout_v2_router)
api_router.include_router(cod_router)
api_router.include_router(customer_router)
api_router.include_router(heat_delivery_router)
api_router.include_router(delivery_router)
api_router.include_router(fulfilment_router)
api_router.include_router(inventory_router)
api_router.include_router(locations_router)
api_router.include_router(operations_router)
api_router.include_router(order_actions_router)
api_router.include_router(order_edits_router)
api_router.include_router(orders_router)
api_router.include_router(payments_router)
api_router.include_router(pricing_router)
api_router.include_router(refunds_router)
api_router.include_router(reports_router)
api_router.include_router(returns_router)
api_router.include_router(returns_v2_router)
api_router.include_router(compat_router)
api_router.include_router(samples_router)
api_router.include_router(admin_auth_router)
api_router.include_router(admin_catalogue_router)
api_router.include_router(admin_locations_router)
api_router.include_router(admin_rbac_router)
api_router.include_router(admin_settings_router)
api_router.include_router(admin_tools_router)
api_router.include_router(support_router)
api_router.include_router(support_contact_router)
api_router.include_router(uploads_router)
api_router.include_router(batch4_router)
api_router.include_router(subscriptions_router)
api_router.include_router(cod_protection_router)
api_router.include_router(custody_router)
api_router.include_router(demand_router)
api_router.include_router(admin_staff_router)
api_router.include_router(warranty_router)
api_router.include_router(exchange_router)
api_router.include_router(shipments_router)
api_router.include_router(phone_orders_router)
api_router.include_router(bank_transfer_router)
api_router.include_router(warehouse_readiness_router)
api_router.include_router(services_hub_router)
api_router.include_router(installations_router)
api_router.include_router(beauty_real_router)
api_router.include_router(beauty_tryon_router)
api_router.include_router(offers_reorder_router)
api_router.include_router(b2b_router)
api_router.include_router(genuine_proof_router)
api_router.include_router(routine_coach_router)
api_router.include_router(expiry_router)
