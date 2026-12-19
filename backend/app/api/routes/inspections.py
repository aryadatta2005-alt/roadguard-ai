"""Inspection endpoints (Phase 2 upload + Phase 3 inference & image retrieval)."""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import enforce_rate_limit
from app.db.session import get_db
from app.schemas.inspection import (
    InspectionAnalyzeRequest,
    InspectionAnalyzeResponse,
    InspectionDeleteResponse,
    InspectionDetailResponse,
    InspectionHistoryListResponse,
    InspectionUploadResponse,
    SortByField,
    SortOrder,
)
from app.services.detection_service import (
    InferenceBusyError,
    InferenceExecutionError,
    ModelLoadError,
    ModelNotConfiguredError,
)
from app.services.inspection_service import (
    AnalysisPersistenceError,
    DuplicateUploadIdError,
    HistoryQueryValidationError,
    InspectionDeleteError,
    InspectionIdFormatError,
    InspectionNotFoundError,
    UploadIdFormatError,
    UploadNotFoundError,
    UploadPersistenceError,
    analyze_uploaded_inspection,
    delete_persisted_inspection,
    get_persisted_inspection_detail,
    list_persisted_inspections,
    resolve_annotated_image_path,
    resolve_uploaded_image_path,
    save_uploaded_inspection_image,
)
from app.utils.image_validation import ImageValidationError

router = APIRouter(prefix="/inspections", tags=["inspections"])
logger = logging.getLogger("roadguard.api.inspections")

_read_limit = enforce_rate_limit("inspections:read", lambda s: s.rate_limit_read_per_minute)
_upload_limit = enforce_rate_limit("inspections:upload", lambda s: s.rate_limit_upload_per_minute)
_analyze_limit = enforce_rate_limit(
    "inspections:analyze", lambda s: s.rate_limit_analyze_per_minute
)
_delete_limit = enforce_rate_limit(
    "inspections:delete", lambda s: s.rate_limit_delete_per_minute
)


@router.get(
    "",
    response_model=InspectionHistoryListResponse,
    summary="List persisted road damage inspections with pagination, search, filtering, and sorting",
)
def list_inspections(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    search: Optional[str] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    sort_by: SortByField = Query(default="analyzed_at"),
    sort_order: SortOrder = Query(default="desc"),
    current_user: AuthenticatedUser = Depends(_read_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> InspectionHistoryListResponse:
    """Return paginated persisted inspection summaries for the authenticated user."""
    try:
        return list_persisted_inspections(
            db=db,
            settings=settings,
            owner_uid=current_user.uid,
            page=page,
            page_size=page_size,
            search=search,
            severity=severity,
            start_date=start_date,
            end_date=end_date,
            sort_by=sort_by,
            sort_order=sort_order,
        )
    except HistoryQueryValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc


@router.post(
    "/upload",
    response_model=InspectionUploadResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload and validate a road inspection image",
)
async def upload_inspection_image(
    file: UploadFile = File(...),
    current_user: AuthenticatedUser = Depends(_upload_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> InspectionUploadResponse:
    """Validate and store an uploaded road image owned by the authenticated user."""
    try:
        return await save_uploaded_inspection_image(
            file=file,
            settings=settings,
            db=db,
            owner_uid=current_user.uid,
        )
    except ImageValidationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except DuplicateUploadIdError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except UploadPersistenceError as exc:
        logger.error("Upload persistence error (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to store uploaded inspection image.",
        ) from exc
    except Exception as exc:  # pragma: no cover - safe error masking
        logger.exception("Unexpected error during inspection image upload (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to store uploaded inspection image.",
        ) from exc
    finally:
        await file.close()


@router.post(
    "/analyze",
    response_model=InspectionAnalyzeResponse,
    summary="Run YOLO road damage inference on an uploaded image",
)
def analyze_inspection(
    payload: InspectionAnalyzeRequest,
    current_user: AuthenticatedUser = Depends(_analyze_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> InspectionAnalyzeResponse:
    """Run cached YOLO detection on an owned upload and generate an annotated image."""
    try:
        return analyze_uploaded_inspection(
            upload_id=payload.upload_id,
            settings=settings,
            confidence_threshold=payload.confidence_threshold,
            inference_imgsz=payload.inference_imgsz,
            db=db,
            latitude=payload.latitude,
            longitude=payload.longitude,
            location_accuracy_m=payload.location_accuracy_m,
            location_captured_at=payload.location_captured_at,
            location_source=payload.location_source,
            owner_uid=current_user.uid,
        )
    except UploadIdFormatError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except UploadNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except ModelNotConfiguredError as exc:
        logger.warning("Inspection analyze attempted while AI model unavailable.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI detection model is not configured. Inference is currently unavailable.",
        ) from exc
    except ModelLoadError as exc:
        logger.error("AI model loading failed during inspection analysis.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to load the AI detection model.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except InferenceBusyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
            headers={"Retry-After": "2"},
        ) from exc
    except InferenceExecutionError as exc:
        logger.error("AI inference execution failed during inspection analysis.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="AI model inference failed while analyzing the inspection image.",
        ) from exc
    except AnalysisPersistenceError as exc:
        logger.error("Analysis persistence failed during inspection analysis.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to persist inspection analysis results.",
        ) from exc
    except Exception as exc:  # pragma: no cover - safe error masking
        logger.exception("Unexpected failure while analyzing inspection image (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unexpected failure while analyzing inspection image.",
        ) from exc


@router.get(
    "/images/original/{upload_id}",
    summary="Retrieve an original uploaded inspection image",
)
def get_original_inspection_image(
    upload_id: str,
    current_user: AuthenticatedUser = Depends(_read_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> FileResponse:
    """Safely serve a validated original uploaded image owned by the caller."""
    try:
        image_path, media_type = resolve_uploaded_image_path(
            upload_id,
            settings,
            db=db,
            owner_uid=current_user.uid,
        )
        return FileResponse(path=image_path, media_type=media_type)
    except UploadIdFormatError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except UploadNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get(
    "/images/annotated/{upload_id}",
    summary="Retrieve an AI-annotated inspection image",
)
def get_annotated_inspection_image(
    upload_id: str,
    current_user: AuthenticatedUser = Depends(_read_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> FileResponse:
    """Safely serve a generated annotated image owned by the caller."""
    try:
        image_path, media_type = resolve_annotated_image_path(
            upload_id,
            settings,
            db=db,
            owner_uid=current_user.uid,
        )
        return FileResponse(path=image_path, media_type=media_type)
    except UploadIdFormatError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except UploadNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get(
    "/{inspection_id}",
    response_model=InspectionDetailResponse,
    summary="Get full persisted detail for a single inspection",
)
def get_inspection_detail(
    inspection_id: str,
    current_user: AuthenticatedUser = Depends(_read_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> InspectionDetailResponse:
    """Retrieve complete persisted analysis, severity, and image metadata owned by the caller."""
    try:
        return get_persisted_inspection_detail(
            inspection_id=inspection_id,
            settings=settings,
            db=db,
            owner_uid=current_user.uid,
        )
    except InspectionIdFormatError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except InspectionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc


@router.delete(
    "/{inspection_id}",
    response_model=InspectionDeleteResponse,
    summary="Delete an owned inspection record and safely clean up unreferenced images",
)
def delete_inspection(
    inspection_id: str,
    current_user: AuthenticatedUser = Depends(_delete_limit),
    settings: Settings = Depends(get_settings),
    db: Session = Depends(get_db),
) -> InspectionDeleteResponse:
    """Delete a persisted inspection belonging exclusively to the authenticated caller."""
    try:
        return delete_persisted_inspection(
            inspection_id=inspection_id,
            settings=settings,
            db=db,
            owner_uid=current_user.uid,
        )
    except InspectionIdFormatError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except InspectionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InspectionDeleteError as exc:
        logger.error("Inspection delete failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete inspection record.",
        ) from exc
