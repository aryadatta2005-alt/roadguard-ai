"""Pydantic schemas for Drive Mode real-time frame detection and confirmed hazard events."""

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

from app.schemas.inspection import (
    DamageClassName,
    DetectionItem,
    SeverityAssessment,
    SeverityLevel,
)

DynamicRiskLevel = Literal["LOW", "MODERATE", "HIGH"]
DriveLocationSource = Literal["browser_geolocation"]
ReceiptVerificationStatus = Literal["verified", "invalid", "unsigned_legacy"]


class DriveRiskFactorSchema(BaseModel):
    """Single transparent factor contributing to a Dynamic Hazard Risk score."""

    key: str
    label: str
    contribution: float
    detail: str


class DriveRiskPersistenceSchema(BaseModel):
    """Bounded tracking/persistence metadata associated with a risk assessment."""

    confirmed: bool
    consecutive_frames: int = Field(..., ge=1)
    stability_applied: bool


class DriveRiskAssessmentSchema(BaseModel):
    """Structured Phase 2.1 Dynamic Hazard Risk Engine assessment."""

    risk_score: float = Field(..., ge=0.0, le=100.0)
    risk_level: DynamicRiskLevel
    risk_factors: List[DriveRiskFactorSchema]
    explanation: str
    hazard_type: DamageClassName
    confidence: float = Field(..., ge=0.0, le=1.0)
    persistence: DriveRiskPersistenceSchema
    is_experimental_prototype: Literal[True] = True


class DriveDetectResponse(BaseModel):
    """Stateless real-time detection response returned by POST /api/drive/detect."""

    success: bool = True
    persisted: Literal[False] = False
    model_weights: str
    confidence_threshold: float
    image_width: int
    image_height: int
    total_detections: int = Field(..., ge=0)
    class_counts: Dict[DamageClassName, int]
    detections: List[DetectionItem]
    inference_time_ms: float = Field(..., ge=0.0)
    detected_at: datetime
    severity_status: Literal["computed"] = "computed"
    severity: SeverityAssessment
    risk_assessment: Optional[DriveRiskAssessmentSchema] = None
    detection_risks: List[DriveRiskAssessmentSchema] = Field(default_factory=list)


class DriveHazardEventCreateRequest(BaseModel):
    """Payload submitted when frontend temporal stability confirms a unique hazard."""

    session_id: str = Field(
        ...,
        pattern=r"^DRV-[A-Za-z0-9_-]{6,48}$",
        description="Client-generated Drive Mode session identifier",
    )
    primary_class: DamageClassName
    hazard_classes: List[DamageClassName] = Field(..., min_length=1, max_length=16)
    detection_count: int = Field(..., ge=1, le=200)
    peak_confidence: float = Field(..., ge=0.0, le=1.0, allow_inf_nan=False)
    severity_level: SeverityLevel
    risk_score: float = Field(..., ge=0.0, le=100.0, allow_inf_nan=False)
    bbox_normalized: Optional[List[float]] = Field(
        default=None,
        min_length=4,
        max_length=4,
        description="Optional normalized [xc, yc, w, h] box of primary hazard",
    )
    confirmed: bool = True
    consecutive_frames: int = Field(default=2, ge=1, le=10000)
    latitude: Optional[float] = Field(
        default=None,
        ge=-90.0,
        le=90.0,
        allow_inf_nan=False,
    )
    longitude: Optional[float] = Field(
        default=None,
        ge=-180.0,
        le=180.0,
        allow_inf_nan=False,
    )
    location_accuracy_m: Optional[float] = Field(
        default=None,
        ge=0.0,
        allow_inf_nan=False,
    )
    location_captured_at: Optional[datetime] = None
    location_source: Optional[DriveLocationSource] = None
    detected_at: Optional[datetime] = None

    @model_validator(mode="after")
    def validate_location_pair(self) -> "DriveHazardEventCreateRequest":
        """Ensure coordinates are paired and reject orphan location metadata."""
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


class DriveHazardEventResponse(BaseModel):
    """Serialized confirmed Drive Mode hazard event record."""

    event_id: str
    session_id: str
    primary_class: DamageClassName
    hazard_classes: List[DamageClassName]
    detection_count: int
    peak_confidence: float
    severity_level: SeverityLevel
    risk_score: float
    risk_level: DynamicRiskLevel
    risk_factors: List[DriveRiskFactorSchema] = Field(default_factory=list)
    risk_explanation: Optional[str] = None
    consecutive_frames: int = 2
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_accuracy_m: Optional[float] = None
    location_captured_at: Optional[datetime] = None
    location_source: Optional[str] = None
    receipt_status: ReceiptVerificationStatus = "unsigned_legacy"
    receipt_verified: bool = False
    receipt_version: Optional[int] = None
    receipt_key_id: Optional[str] = None
    detected_at: datetime
    created_at: datetime


class DriveHazardReceiptVerifyResponse(BaseModel):
    """Integrity verification result for a confirmed Drive Mode hazard event."""

    event_id: str
    receipt_status: ReceiptVerificationStatus
    verified: bool
    is_legacy_unsigned: bool
    receipt_version: Optional[int] = None
    receipt_key_id: Optional[str] = None
    message: str


class DriveHazardEventListResponse(BaseModel):
    """List envelope for GET /api/drive/events."""

    items: List[DriveHazardEventResponse]
    total: int = Field(..., ge=0)


class DriveHazardEventDeleteResponse(BaseModel):
    """Structured response returned when a user deletes an owned Drive Mode hazard event."""

    success: Literal[True] = True
    event_id: str
    deleted: Literal[True] = True
