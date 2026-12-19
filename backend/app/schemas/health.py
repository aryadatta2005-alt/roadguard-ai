"""Schemas for health, system readiness, and model configuration status."""

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class ModelStatus(BaseModel):
    """Explicit readiness status of the Computer Vision detection model."""

    configured: bool
    status: Literal["configured", "not_configured"]
    weights_path: str
    supported_classes: List[str] = Field(
        default_factory=lambda: [
            "longitudinal_crack",
            "transverse_crack",
            "alligator_crack",
            "pothole",
        ]
    )
    confidence_threshold: float
    photo_confidence_threshold: Optional[float] = None
    photo_model_status: Optional[Literal["dedicated", "fallback", "not_configured"]] = None
    message: str


class StorageStatus(BaseModel):
    """Local filesystem storage readiness."""

    upload_dir: str
    upload_dir_exists: bool
    models_dir: str
    models_dir_exists: bool


class DatabaseStatus(BaseModel):
    """Database engine configuration status."""

    configured: bool
    dialect: str
    status: Literal["ready", "not_initialized", "error"]
    message: str


class RateLimitStatus(BaseModel):
    """Rate limiter and shared Redis backend status (never exposes URLs or secrets)."""

    enabled: bool
    backend: Literal["redis", "memory"]
    redis_configured: bool
    status: Literal["ready", "degraded", "unavailable", "disabled"]
    message: str


class HealthResponse(BaseModel):
    """Response payload for GET /api/health."""

    status: Literal["ok", "degraded"]
    service: str
    version: str
    environment: str
    timestamp: datetime
    model: ModelStatus
    database: DatabaseStatus
    storage: StorageStatus
    rate_limit: RateLimitStatus
