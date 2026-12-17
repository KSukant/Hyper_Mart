from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.permissions import PermissionActor, require_permission
from app.db.session import get_session
from app.schemas.common import StrictRequestModel, ok_response
from app.services.customer_contact import reveal_customer_contact

router = APIRouter(prefix="/support", tags=["support-contact"])


class RevealContactRequest(StrictRequestModel):
    reason: str = Field(..., min_length=3, max_length=255)


@router.post("/customers/{customer_id}/reveal-contact")
async def reveal_contact_endpoint(
    customer_id: UUID,
    body: RevealContactRequest,
    actor: PermissionActor = require_permission("customer.view_contact"),
    db: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Audited endpoint for Support to reveal unmasked customer contact details."""
    data = await reveal_customer_contact(
        db, actor=actor, customer_id=customer_id, reason=body.reason
    )
    return ok_response(data)
