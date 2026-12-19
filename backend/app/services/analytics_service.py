"""Database-backed analytics aggregation scoped strictly by verified Firebase UID."""

from __future__ import annotations

from datetime import datetime, timezone
import math
from typing import Any, Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.drive import DriveHazardEvent
from app.models.inspection import InspectionRecord
from app.schemas.analytics import (
    AnalyticsSummaryResponse,
    HazardClassDistributionItem,
    PriorityHazardItem,
    RecentActivityItem,
)
from app.schemas.drive import DynamicRiskLevel
from app.schemas.inspection import DamageClassName, SeverityLevel
from app.services.detection_service import SUPPORTED_DAMAGE_CLASSES
from app.services.drive_risk_engine import classify_dynamic_risk_level

INSPECTION_SEVERITY_LEVELS: tuple[SeverityLevel, ...] = (
    "LOW",
    "MEDIUM",
    "HIGH",
    "CRITICAL",
)
DRIVE_RISK_LEVELS: tuple[DynamicRiskLevel, ...] = ("LOW", "MODERATE", "HIGH")

CLASS_LABELS: Dict[DamageClassName, str] = {
    "longitudinal_crack": "Longitudinal Crack",
    "transverse_crack": "Transverse Crack",
    "alligator_crack": "Alligator Crack",
    "pothole": "Pothole",
}


def _to_utc(dt: Optional[datetime], fallback: datetime) -> datetime:
    if dt is None:
        return fallback
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _extract_primary_class(class_counts: Any) -> Optional[DamageClassName]:
    """Return dominant damage class from class_counts dict, or None if zero detections."""
    if not isinstance(class_counts, dict):
        return None
    best_cls: Optional[DamageClassName] = None
    best_count = 0
    for cls_name in SUPPORTED_DAMAGE_CLASSES:
        raw_val = class_counts.get(cls_name, 0)
        count = int(raw_val) if isinstance(raw_val, (int, float)) and raw_val > 0 else 0
        if count > best_count:
            best_count = count
            best_cls = cls_name
    return best_cls


def _extract_inspection_confidences(detections: Any) -> List[float]:
    """Extract valid [0, 1] confidence scores from an inspection detections JSON list."""
    if not isinstance(detections, list):
        return []
    values: List[float] = []
    for item in detections:
        if not isinstance(item, dict):
            continue
        raw_conf = item.get("confidence")
        if isinstance(raw_conf, (int, float)):
            val = float(raw_conf)
            if math.isfinite(val) and 0.0 <= val <= 1.0:
                values.append(val)
    return values


def get_user_analytics_summary(
    *,
    db: Session,
    owner_uid: str,
) -> AnalyticsSummaryResponse:
    """Aggregate real dashboard analytics strictly for the verified owner_uid."""
    now_utc = datetime.now(timezone.utc)

    # 1. SQL-level counts & severity distribution for inspections
    inspection_totals_row = (
        db.query(
            func.count(InspectionRecord.id),
            func.coalesce(func.sum(InspectionRecord.total_detections), 0),
        )
        .filter(InspectionRecord.user_uid == owner_uid)
        .one()
    )
    total_inspections = int(inspection_totals_row[0] or 0)
    total_inspection_detections = int(inspection_totals_row[1] or 0)

    inspection_severity_distribution: Dict[SeverityLevel, int] = {
        lvl: 0 for lvl in INSPECTION_SEVERITY_LEVELS
    }
    sev_rows = (
        db.query(InspectionRecord.severity_level, func.count(InspectionRecord.id))
        .filter(InspectionRecord.user_uid == owner_uid)
        .group_by(InspectionRecord.severity_level)
        .all()
    )
    for raw_level, raw_count in sev_rows:
        if raw_level in inspection_severity_distribution:
            inspection_severity_distribution[raw_level] = int(raw_count or 0)

    high_or_critical_inspections = (
        inspection_severity_distribution["HIGH"]
        + inspection_severity_distribution["CRITICAL"]
    )

    # 2. Lightweight column-only read for inspection class counts + confidence samples
    inspection_class_totals: Dict[DamageClassName, int] = {
        cls_name: 0 for cls_name in SUPPORTED_DAMAGE_CLASSES
    }
    confidence_sum = 0.0
    confidence_count = 0

    if total_inspections > 0:
        insp_metric_rows = (
            db.query(InspectionRecord.class_counts, InspectionRecord.detections)
            .filter(InspectionRecord.user_uid == owner_uid)
            .all()
        )
        for class_counts, detections in insp_metric_rows:
            if isinstance(class_counts, dict):
                for cls_name in SUPPORTED_DAMAGE_CLASSES:
                    val = class_counts.get(cls_name, 0)
                    if isinstance(val, (int, float)) and val > 0:
                        inspection_class_totals[cls_name] += int(val)
            for conf in _extract_inspection_confidences(detections):
                confidence_sum += conf
                confidence_count += 1

    # 3. Lightweight Drive Mode metrics aggregation (safe for legacy rows lacking risk_level)
    drive_risk_distribution: Dict[DynamicRiskLevel, int] = {
        lvl: 0 for lvl in DRIVE_RISK_LEVELS
    }
    drive_class_totals: Dict[DamageClassName, int] = {
        cls_name: 0 for cls_name in SUPPORTED_DAMAGE_CLASSES
    }

    drive_metric_rows = (
        db.query(
            DriveHazardEvent.primary_class,
            DriveHazardEvent.peak_confidence,
            DriveHazardEvent.risk_level,
            DriveHazardEvent.risk_score,
        )
        .filter(DriveHazardEvent.user_uid == owner_uid)
        .all()
    )
    total_drive_events = len(drive_metric_rows)

    for primary_class, peak_confidence, risk_level, risk_score in drive_metric_rows:
        resolved_level: DynamicRiskLevel = (
            risk_level
            if risk_level in drive_risk_distribution
            else classify_dynamic_risk_level(float(risk_score or 0.0))
        )
        drive_risk_distribution[resolved_level] += 1

        if primary_class in drive_class_totals:
            drive_class_totals[primary_class] += 1

        if isinstance(peak_confidence, (int, float)):
            conf_val = float(peak_confidence)
            if math.isfinite(conf_val) and 0.0 <= conf_val <= 1.0:
                confidence_sum += conf_val
                confidence_count += 1

    high_risk_drive_events = drive_risk_distribution["HIGH"]
    total_high_risk_hazards = high_risk_drive_events + high_or_critical_inspections

    average_confidence = (
        round(confidence_sum / confidence_count, 4) if confidence_count > 0 else None
    )

    hazard_class_distribution = [
        HazardClassDistributionItem(
            class_name=cls_name,
            label=CLASS_LABELS[cls_name],
            inspection_count=inspection_class_totals[cls_name],
            drive_event_count=drive_class_totals[cls_name],
            total_count=inspection_class_totals[cls_name] + drive_class_totals[cls_name],
        )
        for cls_name in SUPPORTED_DAMAGE_CLASSES
    ]

    # 4. Five most recent combined activities
    recent_inspections = (
        db.query(
            InspectionRecord.inspection_id,
            InspectionRecord.original_filename,
            InspectionRecord.class_counts,
            InspectionRecord.detections,
            InspectionRecord.total_detections,
            InspectionRecord.severity_level,
            InspectionRecord.risk_score,
            InspectionRecord.latitude,
            InspectionRecord.longitude,
            InspectionRecord.analyzed_at,
        )
        .filter(InspectionRecord.user_uid == owner_uid)
        .order_by(InspectionRecord.analyzed_at.desc(), InspectionRecord.id.desc())
        .limit(5)
        .all()
    )

    recent_drive_events = (
        db.query(
            DriveHazardEvent.event_id,
            DriveHazardEvent.primary_class,
            DriveHazardEvent.detection_count,
            DriveHazardEvent.peak_confidence,
            DriveHazardEvent.risk_level,
            DriveHazardEvent.risk_score,
            DriveHazardEvent.latitude,
            DriveHazardEvent.longitude,
            DriveHazardEvent.detected_at,
        )
        .filter(DriveHazardEvent.user_uid == owner_uid)
        .order_by(DriveHazardEvent.detected_at.desc(), DriveHazardEvent.id.desc())
        .limit(5)
        .all()
    )

    combined_recent: List[RecentActivityItem] = []
    for row in recent_inspections:
        confs = _extract_inspection_confidences(row.detections)
        mean_conf = round(sum(confs) / len(confs), 4) if confs else None
        combined_recent.append(
            RecentActivityItem(
                id=row.inspection_id,
                source="inspection",
                title=row.original_filename,
                primary_hazard=_extract_primary_class(row.class_counts),
                detection_count=int(row.total_detections),
                severity_or_risk=row.severity_level,
                risk_score=round(float(row.risk_score), 1),
                confidence=mean_conf,
                has_gps=row.latitude is not None and row.longitude is not None,
                timestamp=_to_utc(row.analyzed_at, now_utc),
                detail_path=f"/history/{row.inspection_id}",
            )
        )

    for row in recent_drive_events:
        resolved_level = (
            row.risk_level
            if row.risk_level in DRIVE_RISK_LEVELS
            else classify_dynamic_risk_level(float(row.risk_score or 0.0))
        )
        readable_hazard = CLASS_LABELS.get(row.primary_class, row.primary_class)
        combined_recent.append(
            RecentActivityItem(
                id=row.event_id,
                source="drive",
                title=f"Drive Mode · {readable_hazard}",
                primary_hazard=row.primary_class if row.primary_class in CLASS_LABELS else None,
                detection_count=int(row.detection_count),
                severity_or_risk=resolved_level,
                risk_score=round(float(row.risk_score), 1),
                confidence=round(float(row.peak_confidence), 4)
                if row.peak_confidence is not None
                else None,
                has_gps=row.latitude is not None and row.longitude is not None,
                timestamp=_to_utc(row.detected_at, now_utc),
                detail_path="/drive",
            )
        )

    combined_recent.sort(key=lambda item: item.timestamp, reverse=True)
    recent_activity = combined_recent[:5]

    # 5. Top 5 highest-priority recent hazards (excluding zero-detection clean inspections)
    top_inspections = (
        db.query(
            InspectionRecord.inspection_id,
            InspectionRecord.original_filename,
            InspectionRecord.class_counts,
            InspectionRecord.total_detections,
            InspectionRecord.severity_level,
            InspectionRecord.risk_score,
            InspectionRecord.latitude,
            InspectionRecord.longitude,
            InspectionRecord.analyzed_at,
        )
        .filter(
            InspectionRecord.user_uid == owner_uid,
            InspectionRecord.total_detections > 0,
        )
        .order_by(InspectionRecord.risk_score.desc(), InspectionRecord.analyzed_at.desc())
        .limit(5)
        .all()
    )

    top_drive = (
        db.query(
            DriveHazardEvent.event_id,
            DriveHazardEvent.primary_class,
            DriveHazardEvent.detection_count,
            DriveHazardEvent.risk_level,
            DriveHazardEvent.risk_score,
            DriveHazardEvent.latitude,
            DriveHazardEvent.longitude,
            DriveHazardEvent.detected_at,
        )
        .filter(DriveHazardEvent.user_uid == owner_uid)
        .order_by(DriveHazardEvent.risk_score.desc(), DriveHazardEvent.detected_at.desc())
        .limit(5)
        .all()
    )

    combined_priority: List[PriorityHazardItem] = []
    for row in top_inspections:
        combined_priority.append(
            PriorityHazardItem(
                id=row.inspection_id,
                source="inspection",
                title=row.original_filename,
                primary_hazard=_extract_primary_class(row.class_counts),
                severity_or_risk=row.severity_level,
                risk_score=round(float(row.risk_score), 1),
                detection_count=int(row.total_detections),
                has_gps=row.latitude is not None and row.longitude is not None,
                timestamp=_to_utc(row.analyzed_at, now_utc),
                detail_path=f"/history/{row.inspection_id}",
            )
        )

    for row in top_drive:
        resolved_level = (
            row.risk_level
            if row.risk_level in DRIVE_RISK_LEVELS
            else classify_dynamic_risk_level(float(row.risk_score or 0.0))
        )
        readable_hazard = CLASS_LABELS.get(row.primary_class, row.primary_class)
        combined_priority.append(
            PriorityHazardItem(
                id=row.event_id,
                source="drive",
                title=f"Drive Mode · {readable_hazard}",
                primary_hazard=row.primary_class if row.primary_class in CLASS_LABELS else None,
                severity_or_risk=resolved_level,
                risk_score=round(float(row.risk_score), 1),
                detection_count=int(row.detection_count),
                has_gps=row.latitude is not None and row.longitude is not None,
                timestamp=_to_utc(row.detected_at, now_utc),
                detail_path="/drive",
            )
        )

    combined_priority.sort(
        key=lambda item: (item.risk_score, item.timestamp.timestamp()),
        reverse=True,
    )
    priority_hazards = combined_priority[:5]

    return AnalyticsSummaryResponse(
        is_demo_data=False,
        has_any_data=(total_inspections + total_drive_events) > 0,
        total_inspections=total_inspections,
        total_drive_events=total_drive_events,
        total_inspection_detections=total_inspection_detections,
        high_risk_drive_events=high_risk_drive_events,
        high_or_critical_inspections=high_or_critical_inspections,
        total_high_risk_hazards=total_high_risk_hazards,
        average_confidence=average_confidence,
        confidence_sample_count=confidence_count,
        inspection_severity_distribution=inspection_severity_distribution,
        drive_risk_distribution=drive_risk_distribution,
        hazard_class_distribution=hazard_class_distribution,
        recent_activity=recent_activity,
        priority_hazards=priority_hazards,
        generated_at=now_utc,
    )
