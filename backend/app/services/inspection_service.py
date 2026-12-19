"""Inspection image storage, lookup, and Phase 3 inference orchestration."""

from datetime import date, datetime, timezone
import logging
import math
from pathlib import Path
import re
from typing import Any, Dict, List, Optional, Tuple
import uuid

from fastapi import UploadFile
from pydantic import ValidationError
from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, joinedload

from app.core.config import BACKEND_ROOT, Settings
from app.models.inspection import InspectionRecord, UploadRecord
from app.schemas.inspection import (
    ClassSeverityBreakdown,
    DamageClassName,
    DetectionItem,
    InspectionAnalyzeResponse,
    InspectionDeleteResponse,
    InspectionDetailResponse,
    InspectionHistoryItem,
    InspectionHistoryListResponse,
    InspectionUploadResponse,
    SeverityAssessment,
    SeverityLevel,
    SortByField,
    SortOrder,
)
from app.services.detection_service import (
    SUPPORTED_DAMAGE_CLASSES,
    DetectionService,
    InferenceResult,
)
from app.services.severity_service import assess_road_damage_severity
from app.utils.image_validation import ImageValidationError, validate_image_upload

UPLOAD_ID_PATTERN = re.compile(r"^UPL-[0-9A-F]{12}$")
INSPECTION_ID_PATTERN = re.compile(r"^INSP-[A-Z0-9_-]{4,27}$")
MAX_UPLOAD_ID_ATTEMPTS = 5
logger = logging.getLogger("roadguard.inspections")
SUPPORTED_STORED_EXTENSIONS: Tuple[Tuple[str, str], ...] = (
    (".jpg", "image/jpeg"),
    (".png", "image/png"),
    (".webp", "image/webp"),
)


class UploadIdFormatError(ValueError):
    """Raised when an upload_id fails strict format validation."""


class UploadNotFoundError(FileNotFoundError):
    """Raised when no image file matches the provided upload_id."""


class DuplicateUploadIdError(RuntimeError):
    """Raised when a generated upload_id collides with an existing upload."""


class UploadPersistenceError(RuntimeError):
    """Raised when persisting upload metadata to the database fails."""


class AnalysisPersistenceError(RuntimeError):
    """Raised when persisting inspection analysis results to the database fails."""


class InspectionNotFoundError(LookupError):
    """Raised when no persisted inspection matches the requested inspection_id."""


class InspectionIdFormatError(ValueError):
    """Raised when an inspection_id fails strict format validation."""


class InspectionDeleteError(RuntimeError):
    """Raised when deleting an inspection record fails."""


class HistoryQueryValidationError(ValueError):
    """Raised when history query parameters fail validation."""


def generate_upload_id() -> str:
    """Generate a new unique-format upload identifier."""
    return f"UPL-{uuid.uuid4().hex[:12].upper()}"


def generate_inspection_id() -> str:
    """Generate a new unique-format inspection identifier."""
    return f"INSP-{uuid.uuid4().hex[:12].upper()}"


def _format_stored_path(target_path: Path) -> str:
    """Store path relative to BACKEND_ROOT when inside backend root, else POSIX path."""
    try:
        return target_path.relative_to(BACKEND_ROOT).as_posix()
    except ValueError:
        return target_path.as_posix()


def _upload_id_exists(upload_id: str, upload_root: Path, db: Session) -> bool:
    """Return True if upload_id already exists on disk or in the uploads table."""
    for ext, _ in SUPPORTED_STORED_EXTENSIONS:
        if (upload_root / f"{upload_id}{ext}").exists():
            return True
    existing = db.query(UploadRecord.id).filter(UploadRecord.upload_id == upload_id).first()
    return existing is not None


def _cleanup_new_upload_file(target_path: Path, created_new_file: bool) -> None:
    """Remove a newly created upload file after a failed DB commit without touching existing files."""
    if not created_new_file:
        return
    try:
        target_path.unlink(missing_ok=True)
    except OSError:
        pass


def validate_upload_id(upload_id: str) -> str:
    """Validate upload_id format strictly to prevent path traversal."""
    normalized = upload_id.strip().upper()
    if not UPLOAD_ID_PATTERN.fullmatch(normalized):
        raise UploadIdFormatError(
            "Invalid upload_id format. Expected UPL- followed by 12 hex characters."
        )
    return normalized


def _assert_owned_upload_exists(
    *,
    db: Optional[Session],
    upload_id: str,
    owner_uid: str,
) -> UploadRecord:
    """Verify an UploadRecord exists and belongs to the authenticated Firebase UID."""
    if db is None:
        raise UploadNotFoundError(f"No uploaded inspection image found for '{upload_id}'.")

    upload_record = (
        db.query(UploadRecord)
        .filter(
            UploadRecord.upload_id == upload_id,
            UploadRecord.user_uid == owner_uid,
        )
        .first()
    )
    if upload_record is None:
        raise UploadNotFoundError(f"No uploaded inspection image found for '{upload_id}'.")
    return upload_record


def resolve_uploaded_image_path(
    upload_id: str,
    settings: Settings,
    *,
    db: Optional[Session] = None,
    owner_uid: Optional[str] = None,
) -> Tuple[Path, str]:
    """Resolve an upload_id to its stored original image path and MIME type."""
    safe_id = validate_upload_id(upload_id)
    if owner_uid is not None:
        _assert_owned_upload_exists(db=db, upload_id=safe_id, owner_uid=owner_uid)

    upload_root = settings.upload_dir.resolve()

    for ext, mime_type in SUPPORTED_STORED_EXTENSIONS:
        candidate = (upload_root / f"{safe_id}{ext}").resolve()
        if candidate.parent == upload_root and candidate.is_file():
            return candidate, mime_type

    raise UploadNotFoundError(f"No uploaded inspection image found for '{safe_id}'.")


def resolve_annotated_image_path(
    upload_id: str,
    settings: Settings,
    *,
    db: Optional[Session] = None,
    owner_uid: Optional[str] = None,
) -> Tuple[Path, str]:
    """Resolve an upload_id to its generated annotated image path and MIME type."""
    safe_id = validate_upload_id(upload_id)
    if owner_uid is not None:
        _assert_owned_upload_exists(db=db, upload_id=safe_id, owner_uid=owner_uid)

    annotated_root = settings.annotated_dir.resolve()
    candidate = (annotated_root / f"{safe_id}_annotated.jpg").resolve()

    if candidate.parent == annotated_root and candidate.is_file():
        return candidate, "image/jpeg"

    raise UploadNotFoundError(
        f"No annotated inspection image found for '{safe_id}'."
    )


async def save_uploaded_inspection_image(
    file: UploadFile,
    settings: Settings,
    db: Session,
    *,
    owner_uid: Optional[str] = None,
) -> InspectionUploadResponse:
    """Validate, store, and persist metadata for an uploaded inspection image without AI inference."""
    raw_bytes = await file.read(settings.max_upload_size_bytes + 1)
    if len(raw_bytes) > settings.max_upload_size_bytes:
        max_mb = settings.max_upload_size_bytes / (1024 * 1024)
        raise ImageValidationError(
            f"File exceeds the maximum allowed size of {max_mb:.0f} MB.",
            status_code=413,
        )

    metadata = validate_image_upload(
        original_filename=file.filename,
        declared_content_type=file.content_type,
        data=raw_bytes,
        max_size_bytes=settings.max_upload_size_bytes,
        max_dimension=settings.max_image_dimension,
        max_pixels=settings.max_image_pixels,
    )

    upload_root = settings.upload_dir.resolve()
    upload_root.mkdir(parents=True, exist_ok=True)

    upload_id = ""
    for _ in range(MAX_UPLOAD_ID_ATTEMPTS):
        candidate = generate_upload_id()
        if not _upload_id_exists(candidate, upload_root, db):
            upload_id = candidate
            break
    if not upload_id:
        raise DuplicateUploadIdError(
            "Unable to allocate a unique upload_id without colliding with an existing upload."
        )

    generated_filename = f"{upload_id}{metadata.canonical_extension}"
    target_path = (upload_root / generated_filename).resolve()

    # Defense-in-depth path traversal check
    if target_path.parent != upload_root:
        raise ImageValidationError("Invalid upload storage path.", status_code=400)

    created_new_file = False
    try:
        with open(target_path, "xb") as out_file:
            out_file.write(raw_bytes)
        created_new_file = True
    except FileExistsError as exc:
        logger.warning("Refused to overwrite existing upload file for %s", upload_id)
        raise DuplicateUploadIdError(
            f"Upload file for '{upload_id}' already exists; refusing to overwrite."
        ) from exc
    except OSError as exc:
        logger.exception("Failed writing uploaded file for %s (%s)", upload_id, type(exc).__name__)
        raise UploadPersistenceError("Failed to store uploaded inspection image.") from exc

    uploaded_at = datetime.now(timezone.utc)
    raw_original_name = Path(file.filename or generated_filename).name
    safe_original_name = re.sub(r"[\x00-\x1f\x7f]+", "", raw_original_name).strip() or generated_filename
    stored_path_str = _format_stored_path(target_path)

    record = UploadRecord(
        upload_id=upload_id,
        user_uid=owner_uid,
        original_filename=safe_original_name[:255],
        stored_filename=generated_filename,
        stored_path=stored_path_str,
        content_type=metadata.detected_mime_type,
        size_bytes=len(raw_bytes),
        image_width=metadata.width,
        image_height=metadata.height,
        uploaded_at=uploaded_at,
    )

    try:
        db.add(record)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        _cleanup_new_upload_file(target_path, created_new_file)
        logger.warning("Duplicate upload_id collision during DB commit for %s", upload_id)
        raise DuplicateUploadIdError(
            f"Duplicate upload_id '{upload_id}' prevented from overwriting existing record."
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        _cleanup_new_upload_file(target_path, created_new_file)
        logger.exception("Database error persisting upload %s (%s)", upload_id, type(exc).__name__)
        raise UploadPersistenceError(
            "Failed to persist upload metadata to the database."
        ) from exc
    except Exception as exc:
        db.rollback()
        _cleanup_new_upload_file(target_path, created_new_file)
        logger.exception("Unexpected error persisting upload %s (%s)", upload_id, type(exc).__name__)
        raise UploadPersistenceError(
            "Unexpected failure while persisting upload metadata."
        ) from exc

    return InspectionUploadResponse(
        success=True,
        upload_id=upload_id,
        filename=generated_filename,
        original_filename=safe_original_name,
        content_type=metadata.detected_mime_type,
        size_bytes=len(raw_bytes),
        image_width=metadata.width,
        image_height=metadata.height,
        uploaded_at=uploaded_at,
        status="uploaded",
        analysis_status="Image uploaded successfully — Ready for Phase 3 AI analysis.",
    )


LocationTuple = Tuple[
    Optional[float],
    Optional[float],
    Optional[float],
    Optional[datetime],
    Optional[str],
]


def _normalize_location_fields(
    *,
    latitude: Optional[float],
    longitude: Optional[float],
    location_accuracy_m: Optional[float],
    location_captured_at: Optional[datetime],
    location_source: Optional[str],
    default_captured_at: datetime,
) -> LocationTuple:
    """Validate and normalize optional GPS metadata before persistence."""
    has_lat = latitude is not None
    has_lng = longitude is not None
    if not has_lat and not has_lng:
        if (
            location_accuracy_m is not None
            or location_captured_at is not None
            or location_source is not None
        ):
            raise ValueError(
                "location_accuracy_m, location_captured_at, and location_source require latitude and longitude."
            )
        return None, None, None, None, None

    if has_lat != has_lng:
        raise ValueError("Both latitude and longitude must be provided together.")

    assert latitude is not None and longitude is not None
    lat = float(latitude)
    lng = float(longitude)
    if not math.isfinite(lat) or lat < -90.0 or lat > 90.0:
        raise ValueError("latitude must be a finite number between -90 and 90.")
    if not math.isfinite(lng) or lng < -180.0 or lng > 180.0:
        raise ValueError("longitude must be a finite number between -180 and 180.")

    acc: Optional[float] = None
    if location_accuracy_m is not None:
        acc = float(location_accuracy_m)
        if not math.isfinite(acc) or acc < 0.0:
            raise ValueError("location_accuracy_m must be a finite non-negative number.")

    if location_captured_at is not None:
        captured_at = (
            location_captured_at.replace(tzinfo=timezone.utc)
            if location_captured_at.tzinfo is None
            else location_captured_at.astimezone(timezone.utc)
        )
    else:
        captured_at = default_captured_at

    source = (location_source or "browser_geolocation").strip()[:48] or "browser_geolocation"
    return lat, lng, acc, captured_at, source


def _extract_record_location(record: InspectionRecord) -> LocationTuple:
    """Read normalized location tuple from an InspectionRecord."""
    return (
        record.latitude,
        record.longitude,
        record.location_accuracy_m,
        record.location_captured_at,
        record.location_source,
    )


def _apply_analysis_fields(
    record: InspectionRecord,
    *,
    upload_record: UploadRecord,
    annotated_image_path: str,
    analyzed_at: datetime,
    result: InferenceResult,
    severity,
    location: LocationTuple = (None, None, None, None, None),
) -> None:
    """Populate or refresh all analysis and severity fields on an InspectionRecord."""
    record.original_filename = upload_record.original_filename
    record.stored_image_path = upload_record.stored_path
    record.annotated_image_path = annotated_image_path
    record.analyzed_at = analyzed_at
    record.model_name = result.model_weights
    record.confidence_threshold = result.confidence_threshold
    record.inference_imgsz = getattr(result, "inference_imgsz", None)
    record.inference_time_ms = result.inference_time_ms
    record.image_width = result.image_width
    record.image_height = result.image_height
    record.total_detections = len(result.detections)
    record.risk_score = severity.risk_score
    record.severity_level = severity.severity_level
    record.damage_summary = severity.damage_summary
    record.recommendation = severity.recommendation
    record.is_heuristic = severity.is_heuristic
    record.class_counts = {str(k): int(v) for k, v in result.class_counts.items()}
    record.class_breakdown = {
        str(k): v.model_dump() for k, v in severity.class_breakdown.items()
    }
    record.reasoning = list(severity.reasoning)
    record.detections = [det.model_dump() for det in result.detections]
    subthreshold_items = list(getattr(result, "subthreshold_candidates", None) or [])
    record.subthreshold_candidates = [det.model_dump() for det in subthreshold_items]
    lat, lng, acc, captured_at, source = location
    if lat is not None and lng is not None:
        record.latitude = lat
        record.longitude = lng
        record.location_accuracy_m = acc
        record.location_captured_at = captured_at
        record.location_source = source
    record.updated_at = analyzed_at


def _get_inspection_by_upload_id(
    db: Session,
    upload_id: str,
) -> Optional[InspectionRecord]:
    """Fetch an existing InspectionRecord by upload_id, if present."""
    return (
        db.query(InspectionRecord)
        .filter(InspectionRecord.upload_id == upload_id)
        .first()
    )


def _persist_analysis_result(
    *,
    db: Session,
    upload_id: str,
    annotated_path: Path,
    analyzed_at: datetime,
    result: InferenceResult,
    severity,
    location: LocationTuple = (None, None, None, None, None),
    owner_uid: Optional[str] = None,
) -> Tuple[Optional[str], bool, LocationTuple]:
    """Persist or update InspectionRecord when a genuine owned UploadRecord exists.

    Legacy disk-only uploads without an UploadRecord are not rejected when
    owner_uid is omitted and do not trigger fabricated UploadRecord rows; instead,
    persistence is skipped safely (returning (None, False, location)).
    """
    upload_query = db.query(UploadRecord).filter(UploadRecord.upload_id == upload_id)
    if owner_uid is not None:
        upload_query = upload_query.filter(UploadRecord.user_uid == owner_uid)
    upload_record = upload_query.first()
    if upload_record is None:
        return None, False, location

    annotated_path_str = _format_stored_path(annotated_path)
    existing = _get_inspection_by_upload_id(db, upload_id)

    if existing is not None:
        if owner_uid is not None and existing.user_uid != owner_uid:
            raise UploadNotFoundError(f"No uploaded inspection image found for '{upload_id}'.")
        _apply_analysis_fields(
            existing,
            upload_record=upload_record,
            annotated_image_path=annotated_path_str,
            analyzed_at=analyzed_at,
            result=result,
            severity=severity,
            location=location,
        )
        try:
            db.commit()
            return existing.inspection_id, True, _extract_record_location(existing)
        except SQLAlchemyError as exc:
            db.rollback()
            logger.exception("Failed updating analysis for upload %s (%s)", upload_id, type(exc).__name__)
            raise AnalysisPersistenceError(
                "Failed to update persisted inspection analysis."
            ) from exc
        except Exception as exc:
            db.rollback()
            logger.exception("Unexpected failure updating analysis for upload %s (%s)", upload_id, type(exc).__name__)
            raise AnalysisPersistenceError(
                "Unexpected failure while updating inspection analysis."
            ) from exc

    lat, lng, acc, captured_at, source = location
    inspection_id = generate_inspection_id()
    record = InspectionRecord(
        inspection_id=inspection_id,
        upload_id=upload_id,
        user_uid=owner_uid if owner_uid is not None else upload_record.user_uid,
        created_at=analyzed_at,
        updated_at=analyzed_at,
        original_filename=upload_record.original_filename,
        stored_image_path=upload_record.stored_path,
        annotated_image_path=annotated_path_str,
        analyzed_at=analyzed_at,
        model_name=result.model_weights,
        confidence_threshold=result.confidence_threshold,
        inference_imgsz=getattr(result, "inference_imgsz", None),
        inference_time_ms=result.inference_time_ms,
        image_width=result.image_width,
        image_height=result.image_height,
        total_detections=len(result.detections),
        risk_score=severity.risk_score,
        severity_level=severity.severity_level,
        damage_summary=severity.damage_summary,
        recommendation=severity.recommendation,
        is_heuristic=severity.is_heuristic,
        class_counts={str(k): int(v) for k, v in result.class_counts.items()},
        class_breakdown={
            str(k): v.model_dump() for k, v in severity.class_breakdown.items()
        },
        reasoning=list(severity.reasoning),
        detections=[det.model_dump() for det in result.detections],
        subthreshold_candidates=[
            det.model_dump()
            for det in (getattr(result, "subthreshold_candidates", None) or [])
        ],
        latitude=lat,
        longitude=lng,
        location_accuracy_m=acc,
        location_captured_at=captured_at,
        location_source=source,
    )

    try:
        db.add(record)
        db.commit()
        return record.inspection_id, True, _extract_record_location(record)
    except IntegrityError as exc:
        db.rollback()
        # Handle concurrent insert race for the same upload_id by updating the winner row
        concurrent_existing = _get_inspection_by_upload_id(db, upload_id)
        if concurrent_existing is not None:
            if owner_uid is not None and concurrent_existing.user_uid != owner_uid:
                raise UploadNotFoundError(
                    f"No uploaded inspection image found for '{upload_id}'."
                ) from exc
            _apply_analysis_fields(
                concurrent_existing,
                upload_record=upload_record,
                annotated_image_path=annotated_path_str,
                analyzed_at=analyzed_at,
                result=result,
                severity=severity,
                location=location,
            )
            try:
                db.commit()
                return (
                    concurrent_existing.inspection_id,
                    True,
                    _extract_record_location(concurrent_existing),
                )
            except SQLAlchemyError as update_exc:
                db.rollback()
                logger.exception(
                    "Concurrent inspection update failed for upload %s (%s)",
                    upload_id,
                    type(update_exc).__name__,
                )
                raise AnalysisPersistenceError(
                    "Failed to persist inspection analysis after concurrent update."
                ) from update_exc
        logger.exception("IntegrityError persisting analysis for upload %s", upload_id)
        raise AnalysisPersistenceError(
            "Database integrity error while persisting inspection analysis."
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Database error persisting analysis for upload %s (%s)", upload_id, type(exc).__name__)
        raise AnalysisPersistenceError(
            "Failed to persist inspection analysis to the database."
        ) from exc
    except Exception as exc:
        db.rollback()
        logger.exception("Unexpected error persisting analysis for upload %s (%s)", upload_id, type(exc).__name__)
        raise AnalysisPersistenceError(
            "Unexpected failure while persisting inspection analysis."
        ) from exc


def analyze_uploaded_inspection(
    *,
    upload_id: str,
    settings: Settings,
    confidence_threshold: Optional[float] = None,
    inference_imgsz: Optional[int] = None,
    db: Optional[Session] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    location_accuracy_m: Optional[float] = None,
    location_captured_at: Optional[datetime] = None,
    location_source: Optional[str] = None,
    owner_uid: Optional[str] = None,
) -> InspectionAnalyzeResponse:
    """Run Phase 3 YOLO inference on a stored upload and persist results under owner_uid."""
    safe_id = validate_upload_id(upload_id)
    analyzed_at = datetime.now(timezone.utc)
    normalized_location = _normalize_location_fields(
        latitude=latitude,
        longitude=longitude,
        location_accuracy_m=location_accuracy_m,
        location_captured_at=location_captured_at,
        location_source=location_source,
        default_captured_at=analyzed_at,
    )
    original_path, _ = resolve_uploaded_image_path(
        safe_id,
        settings,
        db=db,
        owner_uid=owner_uid,
    )

    annotated_root = settings.annotated_dir.resolve()
    annotated_path = (annotated_root / f"{safe_id}_annotated.jpg").resolve()
    if annotated_path.parent != annotated_root:
        raise UploadIdFormatError("Invalid annotated image storage path.")

    detection_service = DetectionService(settings)
    if inference_imgsz is not None:
        result = detection_service.run_inference(
            image_path=original_path,
            annotated_output_path=annotated_path,
            confidence_threshold=confidence_threshold,
            inference_imgsz=inference_imgsz,
        )
    else:
        result = detection_service.run_inference(
            image_path=original_path,
            annotated_output_path=annotated_path,
            confidence_threshold=confidence_threshold,
        )

    subthreshold_candidates = list(getattr(result, "subthreshold_candidates", None) or [])
    severity = assess_road_damage_severity(
        result.detections,
        subthreshold_candidates=subthreshold_candidates,
        confidence_threshold=result.confidence_threshold,
    )
    analyzed_at = datetime.now(timezone.utc)

    inspection_id: Optional[str] = None
    persisted = False
    persisted_location = normalized_location
    if db is not None:
        inspection_id, persisted, persisted_location = _persist_analysis_result(
            db=db,
            upload_id=safe_id,
            annotated_path=annotated_path,
            analyzed_at=analyzed_at,
            result=result,
            severity=severity,
            location=normalized_location,
            owner_uid=owner_uid,
        )

    logger.info(
        "Inspection analyzed upload_id=%s inspection_id=%s weights=%s imgsz=%s conf=%.2f "
        "detections=%d candidates=%d risk_score=%.1f severity=%s status=%s",
        safe_id,
        inspection_id or "unpersisted",
        result.model_weights,
        getattr(result, "inference_imgsz", None),
        result.confidence_threshold,
        len(result.detections),
        len(subthreshold_candidates),
        severity.risk_score,
        severity.severity_level,
        severity.assessment_status,
    )

    lat, lng, acc, captured_at, source = persisted_location
    return InspectionAnalyzeResponse(
        success=True,
        upload_id=safe_id,
        inspection_id=inspection_id,
        persisted=persisted,
        model_weights=result.model_weights,
        confidence_threshold=result.confidence_threshold,
        inference_imgsz=getattr(result, "inference_imgsz", None),
        image_width=result.image_width,
        image_height=result.image_height,
        total_detections=len(result.detections),
        class_counts=result.class_counts,
        detections=result.detections,
        subthreshold_candidates=subthreshold_candidates,
        original_image_url=f"{settings.api_prefix}/inspections/images/original/{safe_id}",
        annotated_image_url=f"{settings.api_prefix}/inspections/images/annotated/{safe_id}",
        inference_time_ms=result.inference_time_ms,
        analyzed_at=analyzed_at,
        severity_status="computed",
        severity=severity,
        latitude=lat,
        longitude=lng,
        location_accuracy_m=acc,
        location_captured_at=captured_at,
        location_source=source,
    )


ALLOWED_SEVERITY_LEVELS: Tuple[SeverityLevel, ...] = (
    "LOW",
    "MEDIUM",
    "HIGH",
    "CRITICAL",
)
DATE_ONLY_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _escape_like(value: str) -> str:
    """Escape SQL LIKE wildcard characters for literal substring matching."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _normalize_severity_filter(severity: Optional[str]) -> Optional[SeverityLevel]:
    """Normalize optional severity query filter to uppercase or raise validation error."""
    if severity is None:
        return None
    cleaned = severity.strip().upper()
    if not cleaned:
        return None
    if cleaned not in ALLOWED_SEVERITY_LEVELS:
        raise HistoryQueryValidationError(
            "Invalid severity value. Allowed values: LOW, MEDIUM, HIGH, CRITICAL."
        )
    return cleaned  # type: ignore[return-value]


def _parse_date_filter(raw_value: Optional[str], *, is_end: bool) -> Optional[datetime]:
    """Parse ISO date or datetime query parameter into a UTC timezone-aware datetime."""
    if raw_value is None:
        return None
    cleaned = raw_value.strip()
    if not cleaned:
        return None

    try:
        if DATE_ONLY_PATTERN.fullmatch(cleaned):
            parsed_date = date.fromisoformat(cleaned)
            if is_end:
                return datetime(
                    parsed_date.year,
                    parsed_date.month,
                    parsed_date.day,
                    23,
                    59,
                    59,
                    999999,
                    tzinfo=timezone.utc,
                )
            return datetime(
                parsed_date.year,
                parsed_date.month,
                parsed_date.day,
                0,
                0,
                0,
                0,
                tzinfo=timezone.utc,
            )

        parsed_dt = datetime.fromisoformat(cleaned)
    except ValueError as exc:
        param_name = "end_date" if is_end else "start_date"
        raise HistoryQueryValidationError(
            f"Invalid {param_name} format. Expected ISO 8601 date or datetime."
        ) from exc

    if parsed_dt.tzinfo is None:
        return parsed_dt.replace(tzinfo=timezone.utc)
    return parsed_dt.astimezone(timezone.utc)


def _safe_class_counts(
    raw_counts: Any,
    warnings: Optional[List[str]] = None,
) -> Dict[DamageClassName, int]:
    """Safely normalize stored class_counts JSON to all 4 target classes."""
    counts: Dict[DamageClassName, int] = {cls: 0 for cls in SUPPORTED_DAMAGE_CLASSES}
    if not isinstance(raw_counts, dict):
        if warnings is not None:
            warnings.append("Stored class_counts JSON was malformed and defaulted to zero.")
        return counts

    for cls in SUPPORTED_DAMAGE_CLASSES:
        raw_val = raw_counts.get(cls, 0)
        try:
            int_val = int(raw_val)
            counts[cls] = max(0, int_val)
        except (TypeError, ValueError):
            if warnings is not None:
                warnings.append(
                    f"Stored class_counts['{cls}'] was invalid and defaulted to 0."
                )
    return counts


def _safe_detections(
    raw_detections: Any,
    warnings: List[str],
) -> List[DetectionItem]:
    """Safely validate stored detections JSON list without crashing on malformed entries."""
    if not isinstance(raw_detections, list):
        warnings.append("Stored detections JSON was malformed and omitted.")
        return []

    validated: List[DetectionItem] = []
    skipped = 0
    for item in raw_detections:
        try:
            validated.append(DetectionItem.model_validate(item))
        except (ValidationError, TypeError, ValueError):
            skipped += 1

    if skipped > 0:
        warnings.append(
            f"Skipped {skipped} malformed stored detection item(s) during deserialization."
        )
    return validated


def _safe_reasoning(raw_reasoning: Any, warnings: List[str]) -> List[str]:
    """Safely normalize stored reasoning JSON list."""
    if not isinstance(raw_reasoning, list):
        warnings.append("Stored reasoning JSON was malformed and omitted.")
        return []
    return [str(item) for item in raw_reasoning if item is not None]


def _safe_class_breakdown(
    raw_breakdown: Any,
    warnings: List[str],
) -> Dict[DamageClassName, ClassSeverityBreakdown]:
    """Safely validate stored class_breakdown JSON mapping."""
    breakdown: Dict[DamageClassName, ClassSeverityBreakdown] = {}
    if not isinstance(raw_breakdown, dict):
        warnings.append("Stored class_breakdown JSON was malformed and defaulted.")
        return {
            cls: ClassSeverityBreakdown(
                count=0,
                max_confidence=None,
                weighted_contribution=0.0,
            )
            for cls in SUPPORTED_DAMAGE_CLASSES
        }

    for cls in SUPPORTED_DAMAGE_CLASSES:
        raw_entry = raw_breakdown.get(cls)
        if raw_entry is None:
            breakdown[cls] = ClassSeverityBreakdown(
                count=0,
                max_confidence=None,
                weighted_contribution=0.0,
            )
            continue
        try:
            breakdown[cls] = ClassSeverityBreakdown.model_validate(raw_entry)
        except (ValidationError, TypeError, ValueError):
            warnings.append(
                f"Stored class_breakdown['{cls}'] was malformed and defaulted."
            )
            breakdown[cls] = ClassSeverityBreakdown(
                count=0,
                max_confidence=None,
                weighted_contribution=0.0,
            )
    return breakdown


def _summarize_detection_confidences(
    raw_detections: Any,
) -> Tuple[Optional[float], Optional[float], int]:
    """Compute scalar (avg_confidence, peak_confidence, sample_count) without exposing raw boxes."""
    if not isinstance(raw_detections, list) or not raw_detections:
        return None, None, 0

    valid: List[float] = []
    for entry in raw_detections:
        if not isinstance(entry, dict):
            continue
        raw_conf = entry.get("confidence")
        if isinstance(raw_conf, (int, float)):
            val = float(raw_conf)
            if math.isfinite(val) and 0.0 <= val <= 1.0:
                valid.append(val)

    if not valid:
        return None, None, 0

    return round(sum(valid) / len(valid), 4), round(max(valid), 4), len(valid)


def list_persisted_inspections(
    *,
    db: Session,
    settings: Settings,
    owner_uid: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    search: Optional[str] = None,
    severity: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    sort_by: SortByField = "analyzed_at",
    sort_order: SortOrder = "desc",
) -> InspectionHistoryListResponse:
    """Query paginated, filtered, sorted inspection summaries without loading heavy JSON fields."""
    norm_severity = _normalize_severity_filter(severity)
    start_dt = _parse_date_filter(start_date, is_end=False)
    end_dt = _parse_date_filter(end_date, is_end=True)

    if start_dt is not None and end_dt is not None and start_dt > end_dt:
        raise HistoryQueryValidationError("start_date must not be later than end_date.")

    filters = []
    if owner_uid is not None:
        filters.append(InspectionRecord.user_uid == owner_uid)
    if norm_severity is not None:
        filters.append(InspectionRecord.severity_level == norm_severity)
    if start_dt is not None:
        filters.append(InspectionRecord.analyzed_at >= start_dt)
    if end_dt is not None:
        filters.append(InspectionRecord.analyzed_at <= end_dt)

    trimmed_search = search.strip() if search is not None else ""
    if trimmed_search:
        like_pattern = f"%{_escape_like(trimmed_search)}%"
        filters.append(
            or_(
                InspectionRecord.inspection_id.ilike(like_pattern, escape="\\"),
                InspectionRecord.upload_id.ilike(like_pattern, escape="\\"),
                InspectionRecord.original_filename.ilike(like_pattern, escape="\\"),
            )
        )

    count_stmt = select(func.count(InspectionRecord.id)).where(*filters)
    total = int(db.execute(count_stmt).scalar_one())

    total_pages = math.ceil(total / page_size) if total > 0 else 0
    has_next = page < total_pages
    has_previous = page > 1 and total_pages > 0

    severity_rank_expr = case(
        (InspectionRecord.severity_level == "LOW", 1),
        (InspectionRecord.severity_level == "MEDIUM", 2),
        (InspectionRecord.severity_level == "HIGH", 3),
        (InspectionRecord.severity_level == "CRITICAL", 4),
        else_=0,
    )

    sort_column_map = {
        "analyzed_at": InspectionRecord.analyzed_at,
        "risk_score": InspectionRecord.risk_score,
        "severity_level": severity_rank_expr,
        "total_detections": InspectionRecord.total_detections,
    }
    primary_sort_col = sort_column_map[sort_by]
    order_clauses = (
        (primary_sort_col.asc(), InspectionRecord.id.asc())
        if sort_order == "asc"
        else (primary_sort_col.desc(), InspectionRecord.id.desc())
    )

    # Explicitly select only lightweight columns; heavy JSON (detections, reasoning,
    # class_breakdown) and Text (damage_summary, recommendation) columns are excluded.
    list_stmt = (
        select(
            InspectionRecord.inspection_id,
            InspectionRecord.upload_id,
            InspectionRecord.original_filename,
            InspectionRecord.analyzed_at,
            InspectionRecord.total_detections,
            InspectionRecord.risk_score,
            InspectionRecord.severity_level,
            InspectionRecord.model_name,
            InspectionRecord.image_width,
            InspectionRecord.image_height,
            InspectionRecord.inference_time_ms,
            InspectionRecord.is_heuristic,
            InspectionRecord.class_counts,
            InspectionRecord.detections,
            InspectionRecord.latitude,
            InspectionRecord.longitude,
            InspectionRecord.location_accuracy_m,
            InspectionRecord.location_captured_at,
            InspectionRecord.location_source,
        )
        .where(*filters)
        .order_by(*order_clauses)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )

    rows = db.execute(list_stmt).all()
    items: List[InspectionHistoryItem] = []
    for row in rows:
        avg_conf, peak_conf, conf_count = _summarize_detection_confidences(row.detections)
        items.append(
            InspectionHistoryItem(
                inspection_id=row.inspection_id,
                upload_id=row.upload_id,
                original_filename=row.original_filename,
                analyzed_at=row.analyzed_at,
                total_detections=row.total_detections,
                risk_score=row.risk_score,
                severity_level=row.severity_level,
                model_name=row.model_name,
                image_width=row.image_width,
                image_height=row.image_height,
                inference_time_ms=row.inference_time_ms,
                is_heuristic=row.is_heuristic,
                class_counts=_safe_class_counts(row.class_counts),
                original_image_url=f"{settings.api_prefix}/inspections/images/original/{row.upload_id}",
                annotated_image_url=f"{settings.api_prefix}/inspections/images/annotated/{row.upload_id}",
                avg_confidence=avg_conf,
                peak_confidence=peak_conf,
                confidence_sample_count=conf_count,
                latitude=row.latitude,
                longitude=row.longitude,
                location_accuracy_m=row.location_accuracy_m,
                location_captured_at=row.location_captured_at,
                location_source=row.location_source,
            )
        )

    return InspectionHistoryListResponse(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
        total_pages=total_pages,
        has_next=has_next,
        has_previous=has_previous,
    )


def get_persisted_inspection_detail(
    *,
    inspection_id: str,
    settings: Settings,
    db: Session,
    owner_uid: Optional[str] = None,
) -> InspectionDetailResponse:
    """Retrieve a single persisted inspection by inspection_id without exposing filesystem paths."""
    normalized_id = inspection_id.strip().upper()
    if not INSPECTION_ID_PATTERN.fullmatch(normalized_id):
        raise InspectionIdFormatError(
            "Invalid inspection_id format. Expected INSP- followed by alphanumeric characters."
        )

    query = db.query(InspectionRecord).options(joinedload(InspectionRecord.upload)).filter(
        InspectionRecord.inspection_id == normalized_id
    )
    if owner_uid is not None:
        query = query.filter(InspectionRecord.user_uid == owner_uid)

    record = query.first()
    if record is None:
        raise InspectionNotFoundError(
            f"No persisted inspection found for '{normalized_id}'."
        )

    warnings: List[str] = []
    class_counts = _safe_class_counts(record.class_counts, warnings=warnings)
    detections = _safe_detections(record.detections, warnings=warnings)
    subthreshold_candidates = (
        _safe_detections(record.subthreshold_candidates, warnings=warnings)
        if record.subthreshold_candidates is not None
        else []
    )
    reasoning = _safe_reasoning(record.reasoning, warnings=warnings)
    class_breakdown = _safe_class_breakdown(record.class_breakdown, warnings=warnings)

    derived_status = (
        "confirmed_damage"
        if record.total_detections > 0 or record.risk_score > 0.0
        else (
            "low_confidence_candidates"
            if len(subthreshold_candidates) > 0
            else "no_damage_detected"
        )
    )

    severity: Optional[SeverityAssessment] = None
    severity_status: str = "not_computed"
    try:
        severity = SeverityAssessment.model_validate(
            {
                "risk_score": record.risk_score,
                "severity_level": record.severity_level,
                "damage_summary": record.damage_summary,
                "class_breakdown": {k: v.model_dump() for k, v in class_breakdown.items()},
                "reasoning": reasoning,
                "recommendation": record.recommendation,
                "is_heuristic": True,
                "assessment_status": derived_status,
                "subthreshold_candidate_count": len(subthreshold_candidates),
            }
        )
        severity_status = "computed"
    except (ValidationError, TypeError, ValueError):
        warnings.append("Stored severity fields failed validation and were omitted.")

    uploaded_at = record.upload.uploaded_at if record.upload is not None else None

    return InspectionDetailResponse(
        inspection_id=record.inspection_id,
        upload_id=record.upload_id,
        original_filename=record.original_filename,
        analyzed_at=record.analyzed_at,
        uploaded_at=uploaded_at,
        created_at=record.created_at,
        updated_at=record.updated_at,
        model_name=record.model_name,
        model_weights=record.model_name,
        confidence_threshold=record.confidence_threshold,
        inference_imgsz=record.inference_imgsz,
        inference_time_ms=record.inference_time_ms,
        image_width=record.image_width,
        image_height=record.image_height,
        total_detections=record.total_detections,
        risk_score=record.risk_score,
        severity_level=record.severity_level,  # type: ignore[arg-type]
        damage_summary=record.damage_summary,
        recommendation=record.recommendation,
        is_heuristic=record.is_heuristic,
        class_counts=class_counts,
        detections=detections,
        subthreshold_candidates=subthreshold_candidates,
        severity_status=severity_status,  # type: ignore[arg-type]
        severity=severity,
        original_image_url=f"{settings.api_prefix}/inspections/images/original/{record.upload_id}",
        annotated_image_url=f"{settings.api_prefix}/inspections/images/annotated/{record.upload_id}",
        latitude=record.latitude,
        longitude=record.longitude,
        location_accuracy_m=record.location_accuracy_m,
        location_captured_at=record.location_captured_at,
        location_source=record.location_source,
        data_warnings=warnings,
    )


def _resolve_safe_managed_path(raw_path: Optional[str], allowed_root: Path) -> Optional[Path]:
    """Resolve a stored relative/absolute path strictly inside allowed_root, or return None."""
    if not raw_path or not raw_path.strip():
        return None
    root = allowed_root.resolve()
    raw = Path(raw_path.strip())
    candidate = raw.resolve() if raw.is_absolute() else (BACKEND_ROOT / raw).resolve()
    if candidate.parent != root:
        return None
    return candidate


def delete_persisted_inspection(
    *,
    inspection_id: str,
    settings: Settings,
    db: Session,
    owner_uid: str,
) -> InspectionDeleteResponse:
    """Delete an owned inspection record and safely clean up unreferenced image files."""
    normalized_id = inspection_id.strip().upper()
    if not INSPECTION_ID_PATTERN.fullmatch(normalized_id):
        raise InspectionIdFormatError(
            "Invalid inspection_id format. Expected INSP- followed by alphanumeric characters."
        )

    record = (
        db.query(InspectionRecord)
        .filter(
            InspectionRecord.inspection_id == normalized_id,
            InspectionRecord.user_uid == owner_uid,
        )
        .first()
    )
    if record is None:
        raise InspectionNotFoundError(
            f"No persisted inspection found for '{normalized_id}'."
        )

    upload_id = record.upload_id
    upload_root = settings.upload_dir.resolve()
    annotated_root = settings.annotated_dir.resolve()

    owned_upload = (
        db.query(UploadRecord)
        .filter(
            UploadRecord.upload_id == upload_id,
            UploadRecord.user_uid == owner_uid,
        )
        .first()
    )

    # Collect candidate image paths strictly contained within managed upload/annotated dirs
    candidate_paths: Dict[Path, str] = {}
    stored_orig = _resolve_safe_managed_path(record.stored_image_path, upload_root)
    if stored_orig is not None:
        candidate_paths[stored_orig] = "original"
    if owned_upload is not None:
        upload_stored = _resolve_safe_managed_path(owned_upload.stored_path, upload_root)
        if upload_stored is not None:
            candidate_paths[upload_stored] = "original"
    if UPLOAD_ID_PATTERN.fullmatch(upload_id):
        for ext, _ in SUPPORTED_STORED_EXTENSIONS:
            fallback_orig = (upload_root / f"{upload_id}{ext}").resolve()
            if fallback_orig.parent == upload_root and fallback_orig.is_file():
                candidate_paths[fallback_orig] = "original"

    stored_ann = _resolve_safe_managed_path(record.annotated_image_path, annotated_root)
    if stored_ann is not None:
        candidate_paths[stored_ann] = "annotated"
    if UPLOAD_ID_PATTERN.fullmatch(upload_id):
        fallback_ann = (annotated_root / f"{upload_id}_annotated.jpg").resolve()
        if fallback_ann.parent == annotated_root and fallback_ann.is_file():
            candidate_paths[fallback_ann] = "annotated"

    # Protect any file still referenced by another inspection or upload record
    other_inspections = (
        db.query(
            InspectionRecord.upload_id,
            InspectionRecord.stored_image_path,
            InspectionRecord.annotated_image_path,
        )
        .filter(InspectionRecord.inspection_id != normalized_id)
        .all()
    )
    other_uploads = (
        db.query(UploadRecord.stored_path)
        .filter(UploadRecord.upload_id != upload_id)
        .all()
    )

    referenced_paths: set[Path] = set()
    other_uses_same_upload_id = False
    for other_uid, other_orig, other_ann in other_inspections:
        if other_uid == upload_id:
            other_uses_same_upload_id = True
        resolved_o = _resolve_safe_managed_path(other_orig, upload_root)
        if resolved_o is not None:
            referenced_paths.add(resolved_o)
        resolved_a = _resolve_safe_managed_path(other_ann, annotated_root)
        if resolved_a is not None:
            referenced_paths.add(resolved_a)
    for (other_stored_path,) in other_uploads:
        resolved_u = _resolve_safe_managed_path(other_stored_path, upload_root)
        if resolved_u is not None:
            referenced_paths.add(resolved_u)

    files_to_unlink = [
        path for path in candidate_paths if path not in referenced_paths
    ]

    try:
        db.delete(record)
        if owned_upload is not None and not other_uses_same_upload_id:
            db.delete(owned_upload)
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Failed deleting inspection %s (%s)", normalized_id, type(exc).__name__)
        raise InspectionDeleteError(
            "Failed to delete inspection record from the database."
        ) from exc

    files_removed = 0
    for path in files_to_unlink:
        try:
            if path.is_file():
                path.unlink(missing_ok=True)
                files_removed += 1
        except OSError as exc:
            # DB record is already cleanly deleted; skip filesystem lock errors safely
            logger.warning(
                "Skipped file cleanup for deleted inspection %s (%s)",
                normalized_id,
                type(exc).__name__,
            )

    return InspectionDeleteResponse(
        success=True,
        inspection_id=normalized_id,
        upload_id=upload_id,
        deleted=True,
        files_removed=files_removed,
    )
