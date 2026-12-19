"""Drive Mode real-time frame detection and confirmed hazard event endpoints."""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser
from app.core.rate_limit import enforce_rate_limit
from app.db.session import get_db
from app.schemas.drive import (
    DriveDetectResponse,
    DriveHazardEventCreateRequest,
    DriveHazardEventDeleteResponse,
    DriveHazardEventListResponse,
    DriveHazardEventResponse,
    DriveHazardReceiptVerifyResponse,
)
from app.services.detection_service import (
    InferenceBusyError,
    InferenceExecutionError,
    ModelLoadError,
    ModelNotConfiguredError,
)
from app.services.drive_receipt_service import DriveReceiptConfigurationError
from app.services.drive_service import (
    DriveEventDeleteError,
    DriveEventIdFormatError,
    DriveEventNotFoundError,
    DriveEventPersistenceError,
    DriveQueryValidationError,
    create_confirmed_hazard_event,
    delete_confirmed_hazard_event,
    detect_live_drive_frame,
    list_confirmed_hazard_events,
    verify_confirmed_hazard_event_receipt,
)
from app.utils.image_validation import ImageValidationError

router = APIRouter(prefix="/drive", tags=["drive"])
logger = logging.getLogger("roadguard.api.drive")

_detect_limit = enforce_rate_limit(
    "drive:detect", lambda s: s.rate_limit_drive_detect_per_minute
)
_events_write_limit = enforce_rate_limit(
    "drive:events:write", lambda s: s.rate_limit_drive_events_per_minute
)
_events_read_limit = enforce_rate_limit(
    "drive:events:read", lambda s: s.rate_limit_read_per_minute
)
_events_delete_limit = enforce_rate_limit(
    "drive:events:delete", lambda s: s.rate_limit_delete_per_minute
)


@router.post(
    "/detect",
    response_model=DriveDetectResponse,
    summary="Run stateless real-time YOLO detection on a single Drive Mode frame",
)
async def detect_drive_frame(
    file: UploadFile = File(...),
    confidence_threshold: Optional[float] = Form(default=None, ge=0.05, le=0.95),
    _current_user: AuthenticatedUser = Depends(_detect_limit),
    settings: Settings = Depends(get_settings),
) -> DriveDetectResponse:
    """Analyze a single live camera frame without saving files or creating DB rows."""
    try:
        return await detect_live_drive_frame(
            file=file,
            settings=settings,
            confidence_threshold=confidence_threshold,
        )
    except ImageValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except ModelNotConfiguredError as exc:
        logger.warning("Drive detection attempted while AI model unavailable.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI detection model is not configured. Live detection is currently unavailable.",
        ) from exc
    except ModelLoadError as exc:
        logger.error("AI model loading failed during Drive Mode detection.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to load the AI detection model.",
        ) from exc
    except InferenceBusyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
            headers={"Retry-After": "2"},
        ) from exc
    except InferenceExecutionError as exc:
        logger.error("AI inference execution failed during Drive Mode detection.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="AI model inference failed while processing the live camera frame.",
        ) from exc
    except Exception as exc:  # pragma: no cover - safe error masking
        logger.exception("Unexpected error during Drive Mode frame detection (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unexpected failure while processing live camera frame.",
        ) from exc
    finally:
        await file.close()


@router.post(
    "/events",
    response_model=DriveHazardEventResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Persist a confirmed Drive Mode hazard event",
)
def record_drive_hazard_event(
    payload: DriveHazardEventCreateRequest,
    current_user: AuthenticatedUser = Depends(_events_write_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> DriveHazardEventResponse:
    """Save a deduplicated, temporally confirmed road hazard event for the caller."""
    try:
        return create_confirmed_hazard_event(
            payload=payload,
            owner_uid=current_user.uid,
            db=db,
            settings=settings,
        )
    except DriveEventPersistenceError as exc:
        logger.error("Drive hazard event persistence failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save confirmed drive hazard event.",
        ) from exc


@router.get(
    "/events",
    response_model=DriveHazardEventListResponse,
    summary="List confirmed Drive Mode hazard events for the authenticated caller",
)
def get_drive_hazard_events(
    session_id: Optional[str] = Query(default=None),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
    current_user: AuthenticatedUser = Depends(_events_read_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> DriveHazardEventListResponse:
    """Retrieve confirmed Drive Mode hazard events owned by the authenticated user."""
    try:
        return list_confirmed_hazard_events(
            db=db,
            owner_uid=current_user.uid,
            session_id=session_id,
            start_date=start_date,
            end_date=end_date,
            limit=limit,
            settings=settings,
        )
    except DriveQueryValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except DriveReceiptConfigurationError as exc:
        logger.error("Drive hazard receipt verification unavailable (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Drive hazard receipt verification is temporarily unavailable.",
        ) from exc


@router.get(
    "/events/{event_id}/verify",
    response_model=DriveHazardReceiptVerifyResponse,
    summary="Verify integrity receipt for an owned confirmed Drive Mode hazard event",
)
def verify_drive_hazard_event(
    event_id: str,
    current_user: AuthenticatedUser = Depends(_events_read_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> DriveHazardReceiptVerifyResponse:
    """Verify server-side HMAC-SHA256 integrity receipt without modifying the event."""
    try:
        return verify_confirmed_hazard_event_receipt(
            event_id=event_id,
            owner_uid=current_user.uid,
            db=db,
            settings=settings,
        )
    except DriveEventIdFormatError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except DriveEventNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except DriveReceiptConfigurationError as exc:
        logger.error("Drive hazard receipt verification failed safely (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Drive hazard receipt verification is temporarily unavailable.",
        ) from exc


@router.delete(
    "/events/{event_id}",
    response_model=DriveHazardEventDeleteResponse,
    summary="Delete an owned confirmed Drive Mode hazard event",
)
def remove_drive_hazard_event(
    event_id: str,
    current_user: AuthenticatedUser = Depends(_events_delete_limit),
    db: Session = Depends(get_db),
) -> DriveHazardEventDeleteResponse:
    """Delete a confirmed Drive Mode hazard event belonging exclusively to the caller."""
    try:
        return delete_confirmed_hazard_event(
            event_id=event_id,
            owner_uid=current_user.uid,
            db=db,
        )
    except DriveEventIdFormatError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except DriveEventNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except DriveEventDeleteError as exc:
        logger.error("Drive hazard event deletion failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete confirmed Drive Mode hazard event.",
        ) from exc
