"""Real per-user analytics endpoints for RoadGuard AI Overview Dashboard."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.firebase_auth import AuthenticatedUser
from app.core.rate_limit import enforce_rate_limit
from app.db.session import get_db
from app.schemas.analytics import AnalyticsSummaryResponse
from app.services.analytics_service import get_user_analytics_summary

router = APIRouter(prefix="/analytics", tags=["analytics"])

_analytics_read_limit = enforce_rate_limit(
    "analytics:read", lambda s: s.rate_limit_read_per_minute
)


@router.get(
    "/summary",
    response_model=AnalyticsSummaryResponse,
    summary="Get real aggregated dashboard analytics for the authenticated user",
)
def get_analytics_summary(
    current_user: AuthenticatedUser = Depends(_analytics_read_limit),
    db: Session = Depends(get_db),
) -> AnalyticsSummaryResponse:
    """Return SQL-backed analytics scoped strictly to the verified Firebase user UID."""
    return get_user_analytics_summary(db=db, owner_uid=current_user.uid)
