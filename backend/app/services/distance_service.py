"""Road distance calculation (Google Routes API with haversine*1.3 fallback) & delivery fee."""

from __future__ import annotations

import logging
import math
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.governance import Setting
from app.models.identity import CustomerAddress

logger = logging.getLogger("hypermart.distance")

DEFAULT_WAREHOUSE_LOC = {"lat": 11.0168, "lng": 76.9558, "name": "Coimbatore Hub (wh-cbe-01)"}
DEFAULT_FEE_TIERS = [
    {"maxKm": 5, "feePaise": 2500},
    {"maxKm": 10, "feePaise": 4000},
    {"maxKm": 15, "feePaise": 6000},
]
DEFAULT_FREE_ORDER_PAISE = 30000
DEFAULT_MAX_DELIVERY_KM = 15.0
DEFAULT_ROAD_FACTOR = 1.3


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in km between two WGS-84 coordinates."""
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


async def _get_setting(db: AsyncSession, key: str, default: Any) -> Any:
    row = await db.scalar(select(Setting).where(Setting.key == key))
    return row.value_json if row and row.value_json is not None else default


async def _google_route_km(
    *, api_key: str, origin_lat: float, origin_lng: float, dest_lat: float, dest_lng: float
) -> float | None:
    url = "https://routes.googleapis.com/directions/v2:computeRoutes"
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
        "X-Goog-FieldMask": "routes.distanceMeters",
    }
    for mode in ("TWO_WHEELER", "DRIVE"):
        payload = {
            "origin": {"location": {"latLng": {"latitude": origin_lat, "longitude": origin_lng}}},
            "destination": {"location": {"latLng": {"latitude": dest_lat, "longitude": dest_lng}}},
            "travelMode": mode,
        }
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                routes = resp.json().get("routes") or []
                if routes and routes[0].get("distanceMeters"):
                    return round(float(routes[0]["distanceMeters"]) / 1000.0, 2)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Google Routes API (%s) failed: %s", mode, exc)
    return None


async def compute_road_distance_km(
    db: AsyncSession, *, dest_lat: float, dest_lng: float
) -> tuple[float, str, float, float]:
    """Return (distance_km, source, origin_lat, origin_lng)."""
    wh = await _get_setting(db, "warehouse.location", DEFAULT_WAREHOUSE_LOC)
    o_lat = float(wh.get("lat", DEFAULT_WAREHOUSE_LOC["lat"]))
    o_lng = float(wh.get("lng", DEFAULT_WAREHOUSE_LOC["lng"]))
    factor = float(await _get_setting(db, "distance.haversineRoadFactor", DEFAULT_ROAD_FACTOR))

    api_key = get_settings().GOOGLE_MAPS_API_KEY.strip()
    if api_key:
        g_km = await _google_route_km(
            api_key=api_key,
            origin_lat=o_lat,
            origin_lng=o_lng,
            dest_lat=dest_lat,
            dest_lng=dest_lng,
        )
        if g_km is not None:
            return g_km, "google_routes", o_lat, o_lng

    est = round(haversine_km(o_lat, o_lng, dest_lat, dest_lng) * factor, 2)
    return est, "haversine_estimate", o_lat, o_lng


async def compute_and_save_address_distance(db: AsyncSession, addr: CustomerAddress) -> None:
    """Compute and persist road distance + outside_area on CustomerAddress if lat/lng present."""
    if addr.lat is None or addr.lng is None:
        return
    km, source, o_lat, o_lng = await compute_road_distance_km(
        db, dest_lat=addr.lat, dest_lng=addr.lng
    )
    max_km = float(await _get_setting(db, "distance.maxDeliveryKm", DEFAULT_MAX_DELIVERY_KM))
    addr.distance_km = km
    addr.distance_source = source
    addr.distance_computed_at = datetime.now(UTC)
    addr.distance_from_lat = o_lat
    addr.distance_from_lng = o_lng
    addr.outside_area = km > max_km


async def delivery_fee_paise(
    db: AsyncSession,
    *,
    order_value_paise: int,
    distance_km: float | None = None,
) -> tuple[int, int, bool]:
    """Single source of truth: return (fee_paise, free_threshold_paise, outside_area)."""
    free_at = int(await _get_setting(db, "deliveryFee.freeOrderPaise", DEFAULT_FREE_ORDER_PAISE))
    max_km = float(await _get_setting(db, "distance.maxDeliveryKm", DEFAULT_MAX_DELIVERY_KM))
    outside = distance_km is not None and distance_km > max_km
    if order_value_paise <= 0 or order_value_paise >= free_at:
        return 0, free_at, outside

    tiers = await _get_setting(db, "deliveryFee.tiers", DEFAULT_FEE_TIERS)
    sorted_tiers = sorted(tiers, key=lambda t: float(t.get("maxKm", 999)))
    if distance_km is None:
        return int(sorted_tiers[0]["feePaise"]) if sorted_tiers else 2500, free_at, False

    for tier in sorted_tiers:
        if distance_km <= float(tier["maxKm"]):
            return int(tier["feePaise"]), free_at, outside
    return int(sorted_tiers[-1]["feePaise"]) if sorted_tiers else 6000, free_at, outside


async def recompute_estimated_distances_in_session(db: AsyncSession) -> int:
    """Nightly job: upgrade haversine_estimate addresses to google_routes when key is present."""
    if not get_settings().GOOGLE_MAPS_API_KEY.strip():
        return 0
    rows = list(
        (
            await db.scalars(
                select(CustomerAddress).where(
                    CustomerAddress.lat.is_not(None),
                    CustomerAddress.lng.is_not(None),
                    CustomerAddress.distance_source == "haversine_estimate",
                )
            )
        ).all()
    )
    updated = 0
    for addr in rows:
        await compute_and_save_address_distance(db, addr)
        if addr.distance_source == "google_routes":
            updated += 1
    return updated
