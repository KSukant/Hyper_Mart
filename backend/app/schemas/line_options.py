"""Typed LineOptions schema shared across cart, checkout v2, orders, and fulfilment."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from app.schemas.common import StrictRequestModel

GradeOption = Literal["A", "B", "C"]
RipenessOption = Literal["raw", "ready_to_eat", "very_ripe"]
SubstitutionOption = Literal["best_match", "ask", "remove_refund"]


class LineOptions(StrictRequestModel):
    grade: GradeOption | None = None
    ripeness: RipenessOption | None = None
    weightGrams: int | None = Field(default=None, ge=1, le=100000)
    substitution: SubstitutionOption | None = None
    deliveryDate: str | None = Field(default=None, max_length=16)
    timeSlot: str | None = Field(default=None, max_length=48)


def normalize_grade(grade: str | None) -> str:
    g = (grade or "A").strip().upper()
    return g if g in ("A", "B", "C") else "A"


def options_key_from(
    grade: str | None = None,
    ripeness: str | None = None,
    substitution: str | None = None,
) -> str:
    g = normalize_grade(grade)
    r = (ripeness or "").strip().lower()
    s = (substitution or "").strip().lower()
    return f"{g}:{r}:{s}"
