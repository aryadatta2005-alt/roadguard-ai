"""Drive Mode stateless frame inference and confirmed hazard event persistence."""

from __future__ import annotations

from dataclasses import asdict
from datetime import datetime, time as dt_time, timedelta, timezone
import logging
import re
from typing import List, Optional
import uuid

import anyio
from fastapi import UploadFile
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models.drive import DriveHazardEvent
from app.schemas.drive import (
    DriveDetectResponse,
    DriveHazardEventCreateRequest,
    DriveHazardEventDeleteResponse,
    DriveHazardEventListResponse,
    DriveHazardEventResponse,
    DriveHazardReceiptVerifyResponse,
    DriveRiskAssessmentSchema,
    DriveRiskFactorSchema,
    DriveRiskPersistenceSchema,
)
from app.services.detection_service import DetectionService
from app.services.drive_receipt_service import (
    DriveReceiptConfigurationError,
    sign_drive_hazard_event,
    verify_drive_hazard_receipt,
)
from app.services.drive_risk_engine import (
    DynamicRiskAssessment,
    classify_dynamic_risk_level,
    evaluate_frame_hazards,
    evaluate_hazard_risk,
)
from app.services.severity_service import assess_road_damage_severity
from app.utils.image_validation import ImageValidationError, validate_image_upload


DRIVE_EVENT_ID_PATTERN = re.compile(r"^HAZ-[A-Z0-9_-]{4,28}$")
logger = logging.getLogger("roadguard.drive")


class DriveEventPersistenceError(RuntimeError):
    """Raised when saving a confirmed Drive Mode hazard event fails."""


class DriveQueryValidationError(ValueError):
    """Raised when GET /api/drive/events receives invalid filter parameters."""


class DriveEventIdFormatError(ValueError):
    """Raised when a Drive Mode event_id fails strict format validation."""


class DriveEventNotFoundError(LookupError):
    """Raised when no owned Drive Mode hazard event matches event_id."""


class DriveEventDeleteError(RuntimeError):
    """Raised when deleting a confirmed Drive Mode hazard event fails."""


def _parse_filter_date(raw_value: Optional[str], *, field_name: str) -> Optional[datetime]:
    if raw_value is None or not raw_value.strip():
        return None
    cleaned = raw_value.strip()
    try:
        parsed_date = datetime.strptime(cleaned, "%Y-%m-%d").date()
    except ValueError as exc:
        raise DriveQueryValidationError(
            f"Invalid {field_name} '{cleaned}'. Expected YYYY-MM-DD."
        ) from exc
    return datetime.combine(parsed_date, dt_time.min, tzinfo=timezone.utc)


def _to_utc(dt: Optional[datetime], fallback: datetime) -> datetime:
    if dt is None:
        return fallback
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _to_risk_schema(assessment: DynamicRiskAssessment) -> DriveRiskAssessmentSchema:
    return DriveRiskAssessmentSchema(
        risk_score=assessment.risk_score,
        risk_level=assessment.risk_level,
        risk_factors=[
            DriveRiskFactorSchema(**asdict(factor))
            for factor in assessment.risk_factors
        ],
        explanation=assessment.explanation,
        hazard_type=assessment.hazard_type,
        confidence=assessment.confidence,
        persistence=DriveRiskPersistenceSchema(**asdict(assessment.persistence)),
        is_experimental_prototype=True,
    )


def _run_drive_frame_inference_sync(
    *,
    raw_bytes: bytes,
    original_filename: str,
    declared_content_type: Optional[str],
    settings: Settings,
    confidence_threshold: Optional[float],
) -> DriveDetectResponse:
    """Validate and run CPU-bound YOLO + severity/risk evaluation inside a worker thread."""
    validate_image_upload(
        original_filename=original_filename,
        declared_content_type=declared_content_type,
        data=raw_bytes,
        max_size_bytes=settings.max_drive_frame_size_bytes,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )

    detection_service = DetectionService(settings)
    result = detection_service.run_inference_on_bytes(
        image_bytes=raw_bytes,
        confidence_threshold=confidence_threshold,
    )
    severity = assess_road_damage_severity(result.detections)
    highest_risk, per_det_risks = evaluate_frame_hazards(
        detections=result.detections,
        image_width=result.image_width,
        image_height=result.image_height,
        severity=severity,
    )
    detected_at = datetime.now(timezone.utc)

    return DriveDetectResponse(
        success=True,
        persisted=False,
        model_weights=result.model_weights,
        confidence_threshold=result.confidence_threshold,
        image_width=result.image_width,
        image_height=result.image_height,
        total_detections=len(result.detections),
        class_counts=result.class_counts,
        detections=result.detections,
        inference_time_ms=result.inference_time_ms,
        detected_at=detected_at,
        severity_status="computed",
        severity=severity,
        risk_assessment=_to_risk_schema(highest_risk) if highest_risk else None,
        detection_risks=[_to_risk_schema(item) for item in per_det_risks],
    )


async def detect_live_drive_frame(
    *,
    file: UploadFile,
    settings: Settings,
    confidence_threshold: Optional[float] = None,
) -> DriveDetectResponse:
    """Validate an uploaded camera frame in memory and run stateless YOLO inference off-loop."""
    raw_bytes = await file.read(settings.max_drive_frame_size_bytes + 1)
    if len(raw_bytes) > settings.max_drive_frame_size_bytes:
        max_mb = settings.max_drive_frame_size_bytes / (1024 * 1024)
        raise ImageValidationError(
            f"Live camera frame exceeds the maximum size of {max_mb:.0f} MB.",
            status_code=413,
        )

    return await anyio.to_thread.run_sync(
        lambda: _run_drive_frame_inference_sync(
            raw_bytes=raw_bytes,
            original_filename=file.filename or "drive_frame.jpg",
            declared_content_type=file.content_type,
            settings=settings,
            confidence_threshold=confidence_threshold,
        )
    )


def create_confirmed_hazard_event(
    *,
    payload: DriveHazardEventCreateRequest,
    owner_uid: str,
    db: Session,
    settings: Optional[Settings] = None,
) -> DriveHazardEventResponse:
    """Evaluate dynamic risk, attach HMAC integrity receipt, and persist a confirmed Drive event."""
    active_settings = settings or get_settings()
    now_utc = datetime.now(timezone.utc)
    detected_at = _to_utc(payload.detected_at, now_utc)
    loc_captured_at = (
        _to_utc(payload.location_captured_at, detected_at)
        if payload.latitude is not None
        else None
    )
    loc_source = (
        payload.location_source or "browser_geolocation"
        if payload.latitude is not None
        else None
    )

    assessed = evaluate_hazard_risk(
        hazard_type=payload.primary_class,
        confidence=payload.peak_confidence,
        bbox_normalized=payload.bbox_normalized,
        confirmed=payload.confirmed,
        consecutive_frames=payload.consecutive_frames,
        total_frame_detections=payload.detection_count,
        severity_level=payload.severity_level,
    )

    event_id = f"HAZ-{uuid.uuid4().hex[:12].upper()}"
    seen_classes: List[str] = []
    for cls_name in payload.hazard_classes:
        if cls_name not in seen_classes:
            seen_classes.append(cls_name)

    record = DriveHazardEvent(
        event_id=event_id,
        user_uid=owner_uid,
        session_id=payload.session_id,
        primary_class=payload.primary_class,
        hazard_classes=seen_classes,
        detection_count=payload.detection_count,
        peak_confidence=payload.peak_confidence,
        severity_level=payload.severity_level,
        risk_score=assessed.risk_score,
        risk_level=assessed.risk_level,
        risk_factors=[asdict(factor) for factor in assessed.risk_factors],
        risk_explanation=assessed.explanation,
        consecutive_frames=assessed.persistence.consecutive_frames,
        latitude=payload.latitude,
        longitude=payload.longitude,
        location_accuracy_m=payload.location_accuracy_m,
        location_captured_at=loc_captured_at,
        location_source=loc_source,
        detected_at=detected_at,
        created_at=now_utc,
    )

    try:
        sign_drive_hazard_event(record, active_settings)
    except DriveReceiptConfigurationError as exc:
        logger.error("Refused to persist unsigned Drive hazard event (%s)", type(exc).__name__)
        raise DriveEventPersistenceError(
            "Drive hazard receipt signing is unavailable."
        ) from exc

    try:
        db.add(record)
        db.commit()
        db.refresh(record)
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Failed persisting drive hazard event (%s)", type(exc).__name__)
        raise DriveEventPersistenceError(
            "Failed to save confirmed drive hazard event."
        ) from exc

    return _to_event_response(record, settings=active_settings)


def list_confirmed_hazard_events(
    *,
    db: Session,
    owner_uid: str,
    session_id: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    limit: int = 50,
    settings: Optional[Settings] = None,
) -> DriveHazardEventListResponse:
    """List confirmed Drive Mode hazard events owned by the authenticated user."""
    active_settings = settings or get_settings()
    start_dt = _parse_filter_date(start_date, field_name="start_date")
    end_dt = _parse_filter_date(end_date, field_name="end_date")
    if start_dt and end_dt and start_dt > end_dt:
        raise DriveQueryValidationError("start_date cannot be later than end_date.")

    query = db.query(DriveHazardEvent).filter(DriveHazardEvent.user_uid == owner_uid)
    if session_id and session_id.strip():
        query = query.filter(DriveHazardEvent.session_id == session_id.strip())
    if start_dt is not None:
        query = query.filter(DriveHazardEvent.detected_at >= start_dt)
    if end_dt is not None:
        query = query.filter(DriveHazardEvent.detected_at < end_dt + timedelta(days=1))

    total = int(query.count())
    rows = (
        query.order_by(DriveHazardEvent.detected_at.desc(), DriveHazardEvent.id.desc())
        .limit(max(1, min(limit, 500)))
        .all()
    )
    return DriveHazardEventListResponse(
        items=[_to_event_response(row, settings=active_settings) for row in rows],
        total=total,
    )


def verify_confirmed_hazard_event_receipt(
    *,
    event_id: str,
    owner_uid: str,
    db: Session,
    settings: Settings,
) -> DriveHazardReceiptVerifyResponse:
    """Verify the HMAC-SHA256 integrity receipt for an owned Drive Mode hazard event."""
    normalized_id = event_id.strip().upper()
    if not DRIVE_EVENT_ID_PATTERN.fullmatch(normalized_id):
        raise DriveEventIdFormatError(
            "Invalid event_id format. Expected HAZ- followed by alphanumeric characters."
        )

    record = (
        db.query(DriveHazardEvent)
        .filter(
            DriveHazardEvent.event_id == normalized_id,
            DriveHazardEvent.user_uid == owner_uid,
        )
        .first()
    )
    if record is None:
        raise DriveEventNotFoundError(
            f"No confirmed Drive Mode hazard event found for '{normalized_id}'."
        )

    result = verify_drive_hazard_receipt(record, settings)
    return DriveHazardReceiptVerifyResponse(
        event_id=record.event_id,
        receipt_status=result.receipt_status,
        verified=result.verified,
        is_legacy_unsigned=result.is_legacy_unsigned,
        receipt_version=result.receipt_version,
        receipt_key_id=result.receipt_key_id,
        message=result.message,
    )


def delete_confirmed_hazard_event(
    *,
    event_id: str,
    owner_uid: str,
    db: Session,
) -> DriveHazardEventDeleteResponse:
    """Delete a confirmed Drive Mode hazard event owned exclusively by owner_uid."""
    normalized_id = event_id.strip().upper()
    if not DRIVE_EVENT_ID_PATTERN.fullmatch(normalized_id):
        raise DriveEventIdFormatError(
            "Invalid event_id format. Expected HAZ- followed by alphanumeric characters."
        )

    record = (
        db.query(DriveHazardEvent)
        .filter(
            DriveHazardEvent.event_id == normalized_id,
            DriveHazardEvent.user_uid == owner_uid,
        )
        .first()
    )
    if record is None:
        raise DriveEventNotFoundError(
            f"No confirmed Drive Mode hazard event found for '{normalized_id}'."
        )

    try:
        db.delete(record)
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Failed deleting drive hazard event %s (%s)", normalized_id, type(exc).__name__)
        raise DriveEventDeleteError(
            "Failed to delete confirmed Drive Mode hazard event."
        ) from exc

    return DriveHazardEventDeleteResponse(
        success=True,
        event_id=normalized_id,
        deleted=True,
    )


def _to_event_response(
    record: DriveHazardEvent,
    *,
    settings: Optional[Settings] = None,
) -> DriveHazardEventResponse:
    resolved_level = record.risk_level or classify_dynamic_risk_level(record.risk_score)
    raw_factors = record.risk_factors if isinstance(record.risk_factors, list) else []
    factors = [
        DriveRiskFactorSchema.model_validate(item)
        for item in raw_factors
        if isinstance(item, dict)
    ]
    verification = verify_drive_hazard_receipt(record, settings or get_settings())

    return DriveHazardEventResponse(
        event_id=record.event_id,
        session_id=record.session_id,
        primary_class=record.primary_class,  # type: ignore[arg-type]
        hazard_classes=list(record.hazard_classes),  # type: ignore[arg-type]
        detection_count=record.detection_count,
        peak_confidence=record.peak_confidence,
        severity_level=record.severity_level,  # type: ignore[arg-type]
        risk_score=record.risk_score,
        risk_level=resolved_level,  # type: ignore[arg-type]
        risk_factors=factors,
        risk_explanation=record.risk_explanation,
        consecutive_frames=record.consecutive_frames or 2,
        latitude=record.latitude,
        longitude=record.longitude,
        location_accuracy_m=record.location_accuracy_m,
        location_captured_at=record.location_captured_at,
        location_source=record.location_source,
        receipt_status=verification.receipt_status,
        receipt_verified=verification.verified,
        receipt_version=verification.receipt_version,
        receipt_key_id=verification.receipt_key_id,
        detected_at=record.detected_at,
        created_at=record.created_at,
    )
