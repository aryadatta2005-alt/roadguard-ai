"""Pydantic schemas for authenticated per-user Overview Dashboard analytics."""

from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.drive import DynamicRiskLevel
from app.schemas.inspection import DamageClassName, SeverityLevel

ActivitySource = Literal["inspection", "drive"]


class HazardClassDistributionItem(BaseModel):
    """Combined per-class counts across photo inspections and Drive Mode events."""

    class_name: DamageClassName
    label: str
    inspection_count: int = Field(..., ge=0)
    drive_event_count: int = Field(..., ge=0)
    total_count: int = Field(..., ge=0)


class RecentActivityItem(BaseModel):
    """Unified recent activity entry combining static inspections and Drive Mode hazards."""

    id: str
    source: ActivitySource
    title: str
    primary_hazard: Optional[DamageClassName] = None
    detection_count: int = Field(..., ge=0)
    severity_or_risk: str
    risk_score: float = Field(..., ge=0.0, le=100.0)
    confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    has_gps: bool = False
    timestamp: datetime
    detail_path: str


class PriorityHazardItem(BaseModel):
    """Highest-priority recent hazard across photo inspections and Drive Mode events."""

    id: str
    source: ActivitySource
    title: str
    primary_hazard: Optional[DamageClassName] = None
    severity_or_risk: str
    risk_score: float = Field(..., ge=0.0, le=100.0)
    detection_count: int = Field(..., ge=0)
    has_gps: bool = False
    timestamp: datetime
    detail_path: str


class AnalyticsSummaryResponse(BaseModel):
    """Real database-backed dashboard analytics scoped strictly to the authenticated user."""

    is_demo_data: Literal[False] = False
    has_any_data: bool
    total_inspections: int = Field(..., ge=0)
    total_drive_events: int = Field(..., ge=0)
    total_inspection_detections: int = Field(..., ge=0)
    high_risk_drive_events: int = Field(..., ge=0)
    high_or_critical_inspections: int = Field(..., ge=0)
    total_high_risk_hazards: int = Field(..., ge=0)
    average_confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    confidence_sample_count: int = Field(..., ge=0)
    inspection_severity_distribution: Dict[SeverityLevel, int]
    drive_risk_distribution: Dict[DynamicRiskLevel, int]
    hazard_class_distribution: List[HazardClassDistributionItem]
    recent_activity: List[RecentActivityItem]
    priority_hazards: List[PriorityHazardItem]
    generated_at: datetime
