from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class CustomerOtpSendRequest(BaseModel):
    phone: str = Field(..., min_length=10, max_length=16)


class CustomerOtpVerifyRequest(BaseModel):
    phone: str = Field(..., min_length=10, max_length=16)
    code: str = Field(..., min_length=4, max_length=8)


class LogoutRequest(BaseModel):
    scope: Literal["customer", "staff", "all"] = "all"


class StaffLoginRequest(BaseModel):
    employeeId: str = Field(..., min_length=2, max_length=32)
    credential: str = Field(..., min_length=1, max_length=128)
    portal: str | None = Field(default=None, max_length=32)


class StaffTotpConfirmRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=8)


class StaffTotpVerifyRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=8)


class StaffPasswordChangeRequest(BaseModel):
    currentCredential: str = Field(..., min_length=1, max_length=128)
    newCredential: str = Field(..., min_length=4, max_length=128)


class AdminStaffResetSecretRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=255)
    newSecret: str | None = Field(default=None, min_length=4, max_length=128)


class AdminStaffUnlockRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=255)
