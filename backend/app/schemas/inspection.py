"""Pydantic schemas for road inspection upload, AI inference, and severity assessment."""

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

DamageClassName = Literal[
    "longitudinal_crack",
    "transverse_crack",
    "alligator_crack",
    "pothole",
]

SeverityLevel = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
AssessmentStatus = Literal[
    "confirmed_damage",
    "no_damage_detected",
    "low_confidence_candidates",
]
InferenceImgszOption = Literal[640, 960, 1280]
LocationSource = Literal["browser_geolocation", "upload_geolocation"]
SortByField = Literal[
    "analyzed_at",
    "risk_score",
    "severity_level",
    "total_detections",
]
SortOrder = Literal["asc", "desc"]


class InspectionUploadResponse(BaseModel):
    """Structured response returned after a validated road image upload."""

    success: bool
    upload_id: str
    filename: str
    original_filename: str
    content_type: str
    size_bytes: int
    image_width: Optional[int] = None
    image_height: Optional[int] = None
    uploaded_at: datetime
    status: Literal["uploaded"]
    analysis_status: str


class InspectionAnalyzeRequest(BaseModel):
    """Request payload for running YOLO road damage inference on an uploaded image."""

    upload_id: str = Field(
        ...,
        pattern=r"^UPL-[0-9A-F]{12}$",
        description="Upload reference ID returned by POST /api/inspections/upload",
    )
    confidence_threshold: Optional[float] = Field(
        default=None,
        ge=0.05,
        le=0.95,
        description="Optional override for model confidence threshold",
    )
    inference_imgsz: Optional[InferenceImgszOption] = Field(
        default=None,
        description="Optional override for Photo Inspection inference resolution (640, 960, or 1280)",
    )
    latitude: Optional[float] = Field(
        default=None,
        ge=-90.0,
        le=90.0,
        allow_inf_nan=False,
        description="Optional WGS84 latitude captured at inspection time",
    )
    longitude: Optional[float] = Field(
        default=None,
        ge=-180.0,
        le=180.0,
        allow_inf_nan=False,
        description="Optional WGS84 longitude captured at inspection time",
    )
    location_accuracy_m: Optional[float] = Field(
        default=None,
        ge=0.0,
        allow_inf_nan=False,
        description="Optional horizontal GPS accuracy radius in meters",
    )
    location_captured_at: Optional[datetime] = Field(
        default=None,
        description="Optional ISO-8601 UTC timestamp when browser GPS coordinates were obtained",
    )
    location_source: Optional[LocationSource] = Field(
        default=None,
        description="Optional provenance indicator for captured coordinates",
    )

    @model_validator(mode="after")
    def validate_location_fields(self) -> "InspectionAnalyzeRequest":
        """Ensure latitude and longitude are paired and reject orphan location metadata."""
        has_lat = self.latitude is not None
        has_lng = self.longitude is not None
        if has_lat != has_lng:
            raise ValueError("Both latitude and longitude must be provided together.")
        if not has_lat and (
            self.location_accuracy_m is not None
            or self.location_captured_at is not None
            or self.location_source is not None
        ):
            raise ValueError(
                "location_accuracy_m, location_captured_at, and location_source require latitude and longitude."
            )
        return self


class DetectionItem(BaseModel):
    """Single detected road defect bounding box from YOLO inference."""

    class_id: int = Field(..., ge=0, le=3)
    class_name: DamageClassName
    confidence: float = Field(..., ge=0.0, le=1.0)
    bbox_xyxy: List[float] = Field(..., min_length=4, max_length=4)
    bbox_normalized: List[float] = Field(..., min_length=4, max_length=4)


class ClassSeverityBreakdown(BaseModel):
    """Per-class contribution summary for heuristic severity scoring."""

    count: int = Field(..., ge=0)
    max_confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    weighted_contribution: float = Field(..., ge=0.0)


class SeverityAssessment(BaseModel):
    """Transparent, explainable Phase 4 heuristic severity assessment."""

    risk_score: float = Field(..., ge=0.0, le=100.0)
    severity_level: SeverityLevel
    damage_summary: str
    class_breakdown: Dict[DamageClassName, ClassSeverityBreakdown]
    reasoning: List[str]
    recommendation: str
    is_heuristic: Literal[True] = True
    assessment_status: Optional[AssessmentStatus] = None
    subthreshold_candidate_count: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def _populate_default_assessment_status(self) -> "SeverityAssessment":
        if self.assessment_status is None:
            if self.subthreshold_candidate_count > 0 and self.risk_score <= 0.0:
                self.assessment_status = "low_confidence_candidates"
            elif self.risk_score > 0.0:
                self.assessment_status = "confirmed_damage"
            else:
                self.assessment_status = "no_damage_detected"
        return self


class InspectionAnalyzeResponse(BaseModel):
    """Structured Phase 3 AI analysis output with Phase 4 heuristic severity."""

    success: bool
    upload_id: str
    inspection_id: Optional[str] = None
    persisted: bool = False
    model_weights: str
    confidence_threshold: float
    inference_imgsz: Optional[int] = None
    image_width: int
    image_height: int
    total_detections: int
    class_counts: Dict[DamageClassName, int]
    detections: List[DetectionItem]
    subthreshold_candidates: List[DetectionItem] = Field(default_factory=list)
    original_image_url: str
    annotated_image_url: str
    inference_time_ms: float
    analyzed_at: datetime
    severity_status: Literal["not_computed", "computed"] = "not_computed"
    severity: Optional[SeverityAssessment] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_accuracy_m: Optional[float] = None
    location_captured_at: Optional[datetime] = None
    location_source: Optional[str] = None


class InspectionHistoryItem(BaseModel):
    """Lightweight persisted inspection summary for paginated history lists."""

    inspection_id: str
    upload_id: str
    original_filename: str
    analyzed_at: datetime
    total_detections: int
    risk_score: float
    severity_level: SeverityLevel
    model_name: str
    image_width: int
    image_height: int
    inference_time_ms: float
    is_heuristic: bool
    class_counts: Dict[DamageClassName, int]
    original_image_url: str
    annotated_image_url: str
    avg_confidence: Optional[float] = None
    peak_confidence: Optional[float] = None
    confidence_sample_count: int = 0
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_accuracy_m: Optional[float] = None
    location_captured_at: Optional[datetime] = None
    location_source: Optional[str] = None


class InspectionHistoryListResponse(BaseModel):
    """Paginated response envelope for GET /api/inspections."""

    items: List[InspectionHistoryItem]
    page: int = Field(..., ge=1)
    page_size: int = Field(..., ge=1, le=100)
    total: int = Field(..., ge=0)
    total_pages: int = Field(..., ge=0)
    has_next: bool
    has_previous: bool


class InspectionDetailResponse(BaseModel):
    """Full persisted inspection detail response for GET /api/inspections/{inspection_id}."""

    inspection_id: str
    upload_id: str
    original_filename: str
    analyzed_at: datetime
    uploaded_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    model_name: str
    model_weights: str
    confidence_threshold: float
    inference_imgsz: Optional[int] = None
    inference_time_ms: float
    image_width: int
    image_height: int
    total_detections: int
    risk_score: float
    severity_level: SeverityLevel
    damage_summary: str
    recommendation: str
    is_heuristic: bool
    class_counts: Dict[DamageClassName, int]
    detections: List[DetectionItem]
    subthreshold_candidates: List[DetectionItem] = Field(default_factory=list)
    severity_status: Literal["not_computed", "computed"] = "computed"
    severity: Optional[SeverityAssessment] = None
    original_image_url: str
    annotated_image_url: str
    avg_confidence: Optional[float] = None
    peak_confidence: Optional[float] = None
    confidence_sample_count: int = 0
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_accuracy_m: Optional[float] = None
    location_captured_at: Optional[datetime] = None
    location_source: Optional[str] = None
    data_warnings: List[str] = Field(default_factory=list)


class InspectionDeleteResponse(BaseModel):
    """Structured response returned when a user deletes an owned inspection."""

    success: Literal[True] = True
    inspection_id: str
    upload_id: str
    deleted: Literal[True] = True
    files_removed: int = Field(..., ge=0)
