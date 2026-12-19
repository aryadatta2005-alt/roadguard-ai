"""Health and system status endpoints."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.engine import make_url

from app.core.config import Settings, get_settings
from app.core.rate_limit import rate_limiter
from app.db.session import check_database_connection
from app.schemas.health import DatabaseStatus, HealthResponse, RateLimitStatus, StorageStatus
from app.services.detection_service import DetectionService

router = APIRouter(tags=["health"])


def _safe_database_dialect(database_url: str) -> str:
    """Extract database backend dialect safely without exposing URL paths or credentials."""
    try:
        return make_url(database_url).get_backend_name()
    except Exception:
        return (
            database_url.split("://", 1)[0].split("+", 1)[0]
            if "://" in database_url
            else "unknown"
        )


@router.get("/health", response_model=HealthResponse, summary="Check API and subsystem status")
def get_health(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return real-time backend, database, storage, and AI model configuration status."""
    detection_service = DetectionService(settings)
    is_production = settings.is_production
    model_status = detection_service.get_model_status()
    if is_production:
        model_status = model_status.model_copy(
            update={
                "weights_path": "configured" if model_status.configured else "not_configured",
                "message": (
                    "Model weights configured and ready for inference."
                    if model_status.configured
                    else "Model weights are not configured. Inference is disabled."
                ),
            }
        )

    db_ok, db_message = check_database_connection()
    dialect = _safe_database_dialect(settings.database_url)

    if is_production:
        safe_db_message = (
            "Database connection ready."
            if db_ok
            else "Database connection unavailable."
        )
    else:
        safe_db_message = db_message if db_ok else "Database connection check failed."

    database_status = DatabaseStatus(
        configured=True,
        dialect=dialect,
        status="ready" if db_ok else "error",
        message=safe_db_message,
    )

    upload_dir_exists = settings.upload_dir.is_dir()
    models_dir_exists = settings.models_dir.is_dir()
    storage_status = StorageStatus(
        upload_dir=(
            "configured" if upload_dir_exists else "not_configured"
        )
        if is_production
        else str(settings.upload_dir),
        upload_dir_exists=upload_dir_exists,
        models_dir=(
            "configured" if models_dir_exists else "not_configured"
        )
        if is_production
        else str(settings.models_dir),
        models_dir_exists=models_dir_exists,
    )

    rate_limit_snapshot = rate_limiter.check_health(settings)
    rate_limit_status = RateLimitStatus(
        enabled=rate_limit_snapshot.enabled,
        backend=rate_limit_snapshot.backend,
        redis_configured=rate_limit_snapshot.redis_configured,
        status=rate_limit_snapshot.status,
        message=rate_limit_snapshot.message,
    )

    overall_ok = db_ok and rate_limit_snapshot.status in ("ready", "disabled")

    return HealthResponse(
        status="ok" if overall_ok else "degraded",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=datetime.now(timezone.utc),
        model=model_status,
        database=database_status,
        storage=storage_status,
        rate_limit=rate_limit_status,
    )
