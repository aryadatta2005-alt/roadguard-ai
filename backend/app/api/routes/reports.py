"""Inspection report endpoints (Phase 6 implementation)."""

from fastapi import APIRouter, Depends

from app.core.firebase_auth import AuthenticatedUser
from app.core.rate_limit import enforce_rate_limit

router = APIRouter(prefix="/reports", tags=["reports"])

_reports_read_limit = enforce_rate_limit(
    "reports:read", lambda s: s.rate_limit_read_per_minute
)


@router.get("", summary="List inspection reports (Phase 6)")
def list_reports(
    _current_user: AuthenticatedUser = Depends(_reports_read_limit),
) -> dict:
    """Return empty report list until Phase 6 report generation is implemented."""
    return {
        "items": [],
        "total": 0,
        "implemented": False,
        "message": "Inspection report generation will be implemented in Phase 6.",
    }
