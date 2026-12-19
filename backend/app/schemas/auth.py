from __future__ import annotations

from typing import Literal

from pydantic import Field

from app.schemas.common import StrictRequestModel


class CustomerOtpSendRequest(StrictRequestModel):
    phone: str = Field(..., min_length=10, max_length=16)


class CustomerOtpVerifyRequest(StrictRequestModel):
    phone: str = Field(..., min_length=10, max_length=16)
    code: str = Field(..., min_length=4, max_length=8)


class CustomerEmailOtpSendRequest(StrictRequestModel):
    email: str = Field(..., min_length=5, max_length=255)


class CustomerEmailOtpVerifyRequest(StrictRequestModel):
    email: str = Field(..., min_length=5, max_length=255)
    code: str = Field(..., min_length=4, max_length=8)


class LogoutRequest(StrictRequestModel):
    scope: Literal["customer", "staff", "all"] = "all"


class StaffLoginRequest(StrictRequestModel):
    employeeId: str = Field(..., min_length=2, max_length=32)
    credential: str = Field(..., min_length=1, max_length=128)
    portal: str | None = Field(default=None, max_length=32)


class StaffTotpConfirmRequest(StrictRequestModel):
    code: str = Field(..., min_length=6, max_length=8)


class StaffTotpVerifyRequest(StrictRequestModel):
    code: str = Field(..., min_length=6, max_length=8)


class StaffPasswordChangeRequest(StrictRequestModel):
    currentCredential: str = Field(..., min_length=1, max_length=128)
    newCredential: str = Field(..., min_length=4, max_length=128)


class AdminStaffResetSecretRequest(StrictRequestModel):
    reason: str | None = Field(default=None, max_length=255)
    newSecret: str | None = Field(default=None, min_length=4, max_length=128)


class AdminStaffUnlockRequest(StrictRequestModel):
    reason: str | None = Field(default=None, max_length=255)
