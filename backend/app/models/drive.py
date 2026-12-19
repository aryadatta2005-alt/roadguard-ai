"""SQLAlchemy ORM model for lightweight confirmed Drive Mode road hazard events."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    Float,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base


def _utcnow() -> datetime:
    """Return current timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class DriveHazardEvent(Base):
    """Confirmed Drive Mode hazard metadata (never stores raw video frames)."""

    __tablename__ = "drive_hazard_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_id: Mapped[str] = mapped_column(
        String(32),
        unique=True,
        nullable=False,
        index=True,
    )
    user_uid: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    primary_class: Mapped[str] = mapped_column(String(32), nullable=False)
    hazard_classes: Mapped[List[str]] = mapped_column(JSON, nullable=False)
    detection_count: Mapped[int] = mapped_column(Integer, nullable=False)
    peak_confidence: Mapped[float] = mapped_column(Float, nullable=False)
    severity_level: Mapped[str] = mapped_column(String(16), nullable=False)
    risk_score: Mapped[float] = mapped_column(Float, nullable=False)
    risk_level: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
    risk_factors: Mapped[Optional[List[Dict[str, Any]]]] = mapped_column(
        JSON,
        nullable=True,
    )
    risk_explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    consecutive_frames: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    latitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    longitude: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    location_accuracy_m: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    location_captured_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    location_source: Mapped[Optional[str]] = mapped_column(String(48), nullable=True)
    receipt_version: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    receipt_key_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    receipt_signature: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    detected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=_utcnow,
    )

    __table_args__ = (
        CheckConstraint(
            "severity_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')",
            name="ck_drive_events_severity_level",
        ),
        CheckConstraint(
            "risk_level IS NULL OR risk_level IN ('LOW', 'MODERATE', 'HIGH')",
            name="ck_drive_events_risk_level",
        ),
        CheckConstraint(
            "risk_score >= 0.0 AND risk_score <= 100.0",
            name="ck_drive_events_risk_score_range",
        ),
        CheckConstraint(
            "detection_count >= 1",
            name="ck_drive_events_detection_count_pos",
        ),
        CheckConstraint(
            "peak_confidence >= 0.0 AND peak_confidence <= 1.0",
            name="ck_drive_events_peak_conf_range",
        ),
        CheckConstraint(
            "latitude IS NULL OR (latitude >= -90.0 AND latitude <= 90.0)",
            name="ck_drive_events_latitude_range",
        ),
        CheckConstraint(
            "longitude IS NULL OR (longitude >= -180.0 AND longitude <= 180.0)",
            name="ck_drive_events_longitude_range",
        ),
        CheckConstraint(
            "location_accuracy_m IS NULL OR location_accuracy_m >= 0.0",
            name="ck_drive_events_location_accuracy_nonneg",
        ),
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL)",
            name="ck_drive_events_lat_lng_pair",
        ),
        Index("ix_drive_events_uid_detected_at", "user_uid", "detected_at"),
        Index("ix_drive_events_uid_session_id", "user_uid", "session_id"),
    )
