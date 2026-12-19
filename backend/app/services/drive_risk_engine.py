"""Modular Dynamic Hazard Risk Engine for Drive Mode (Phase 2.1).

Evaluates confirmed or candidate 2D visual road hazard detections using ONLY
available visual and tracking inputs (hazard class, model confidence, relative
frame coverage, 2D frame position, bounded persistence, and optional severity
context). Strictly an experimental driver-assistance prototype — does NOT claim
physical depth, real-world hazard dimensions, vehicle speed, or metric distance.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Dict, List, Literal, Optional, Sequence, Tuple

from app.schemas.inspection import (
    DamageClassName,
    DetectionItem,
    SeverityAssessment,
    SeverityLevel,
)

DynamicRiskLevel = Literal["LOW", "MODERATE", "HIGH"]

# Experimental prototype thresholds (0-100 scale, NOT certified danger thresholds).
LOW_THRESHOLD_MAX = 35.0       # [0, 35)  -> LOW
MODERATE_THRESHOLD_MAX = 70.0  # [35, 70) -> MODERATE, [70, 100] -> HIGH

# Transparent component weights summing to 100.0 points maximum before gating.
MAX_CLASS_WEIGHT = 35.0
MAX_CONFIDENCE_WEIGHT = 18.0
MAX_SIZE_WEIGHT = 20.0
MAX_POSITION_WEIGHT = 17.0
MAX_STABILITY_BONUS = 6.0
MAX_CONTEXT_BONUS = 4.0

CLASS_BASE_SCORES: Dict[DamageClassName, float] = {
    "pothole": 35.0,
    "alligator_crack": 22.0,
    "transverse_crack": 15.0,
    "longitudinal_crack": 10.0,
}

# Frame area ratio at which the relative bounding-box size contribution saturates.
SIZE_REFERENCE_AREA = 0.20

# Low-confidence gating bounds to prevent weak detections from producing HIGH alerts.
VERY_LOW_CONFIDENCE_CUTOFF = 0.25
VERY_LOW_CONFIDENCE_MAX_SCORE = 34.0
LOW_CONFIDENCE_CUTOFF = 0.40
LOW_CONFIDENCE_MAX_SCORE = 55.0


@dataclass(frozen=True)
class RiskFactorItem:
    """Single transparent contributor inside a Dynamic Hazard Risk assessment."""

    key: str
    label: str
    contribution: float
    detail: str


@dataclass(frozen=True)
class RiskPersistenceInfo:
    """Bounded tracking/stability summary attached to a hazard assessment."""

    confirmed: bool
    consecutive_frames: int
    stability_applied: bool


@dataclass(frozen=True)
class DynamicRiskAssessment:
    """Structured Dynamic Hazard Risk Engine output."""

    risk_score: float
    risk_level: DynamicRiskLevel
    risk_factors: List[RiskFactorItem]
    explanation: str
    hazard_type: DamageClassName
    confidence: float
    persistence: RiskPersistenceInfo
    is_experimental_prototype: bool = True


@dataclass(frozen=True)
class RiskEngineThresholds:
    """Configurable thresholds for Dynamic Hazard Risk Engine classification."""

    low_max: float = LOW_THRESHOLD_MAX
    moderate_max: float = MODERATE_THRESHOLD_MAX
    very_low_conf_cutoff: float = VERY_LOW_CONFIDENCE_CUTOFF
    very_low_conf_cap: float = VERY_LOW_CONFIDENCE_MAX_SCORE
    low_conf_cutoff: float = LOW_CONFIDENCE_CUTOFF
    low_conf_cap: float = LOW_CONFIDENCE_MAX_SCORE


def classify_dynamic_risk_level(
    risk_score: float,
    thresholds: RiskEngineThresholds = RiskEngineThresholds(),
) -> DynamicRiskLevel:
    """Classify a bounded 0-100 score into LOW, MODERATE, or HIGH."""
    if risk_score < thresholds.low_max:
        return "LOW"
    if risk_score < thresholds.moderate_max:
        return "MODERATE"
    return "HIGH"


def _resolve_normalized_box(
    *,
    bbox_normalized: Optional[Sequence[float]],
    bbox_xyxy: Optional[Sequence[float]],
    image_width: Optional[int],
    image_height: Optional[int],
) -> Optional[Tuple[float, float, float, float]]:
    """Return validated [xc, yc, w, h] in [0, 1] or None when geometry is unavailable."""
    if bbox_normalized is not None and len(bbox_normalized) == 4:
        vals = [float(v) for v in bbox_normalized]
        if all(math.isfinite(v) for v in vals):
            xc = max(0.0, min(1.0, vals[0]))
            yc = max(0.0, min(1.0, vals[1]))
            w = max(0.0, min(1.0, vals[2]))
            h = max(0.0, min(1.0, vals[3]))
            return xc, yc, w, h

    if (
        bbox_xyxy is not None
        and len(bbox_xyxy) == 4
        and image_width is not None
        and image_height is not None
        and image_width > 0
        and image_height > 0
    ):
        coords = [float(v) for v in bbox_xyxy]
        if all(math.isfinite(v) for v in coords):
            x1 = max(0.0, min(float(image_width), coords[0]))
            y1 = max(0.0, min(float(image_height), coords[1]))
            x2 = max(0.0, min(float(image_width), coords[2]))
            y2 = max(0.0, min(float(image_height), coords[3]))
            w = max(0.0, x2 - x1) / float(image_width)
            h = max(0.0, y2 - y1) / float(image_height)
            xc = ((x1 + x2) / 2.0) / float(image_width)
            yc = ((y1 + y2) / 2.0) / float(image_height)
            return xc, yc, w, h

    return None


def _compute_position_score(xc: float, yc: float) -> Tuple[float, str]:
    """Compute central driving-view positional contribution (0..MAX_POSITION_WEIGHT).

    Hazards horizontally centered in the camera frame and within the lower-to-mid
    forward road band score higher than hazards near lateral/top edges.
    """
    horizontal_centrality = max(0.0, 1.0 - abs(xc - 0.5) / 0.5)
    if 0.35 <= yc <= 0.90:
        vertical_relevance = 1.0
    elif yc < 0.35:
        vertical_relevance = max(0.35, yc / 0.35)
    else:
        vertical_relevance = max(0.70, 1.0 - (yc - 0.90) * 3.0)

    factor = horizontal_centrality * vertical_relevance
    score = round(MAX_POSITION_WEIGHT * factor, 2)

    if horizontal_centrality >= 0.65 and vertical_relevance >= 0.85:
        zone = "central driving zone"
    elif horizontal_centrality >= 0.40:
        zone = "mid-frame zone"
    else:
        zone = "outer frame edge"
    return score, zone


def evaluate_hazard_risk(
    *,
    hazard_type: DamageClassName,
    confidence: float,
    bbox_normalized: Optional[Sequence[float]] = None,
    bbox_xyxy: Optional[Sequence[float]] = None,
    image_width: Optional[int] = None,
    image_height: Optional[int] = None,
    confirmed: bool = False,
    consecutive_frames: int = 1,
    total_frame_detections: int = 1,
    severity_level: Optional[SeverityLevel] = None,
    thresholds: RiskEngineThresholds = RiskEngineThresholds(),
) -> DynamicRiskAssessment:
    """Compute a deterministic, bounded 0-100 risk assessment from available hazard data."""
    if hazard_type not in CLASS_BASE_SCORES:
        raise ValueError(f"Unsupported hazard type: {hazard_type}")

    safe_conf = float(confidence)
    if not math.isfinite(safe_conf):
        safe_conf = 0.0
    safe_conf = max(0.0, min(1.0, safe_conf))

    safe_frames = max(1, int(consecutive_frames))
    safe_count = max(1, int(total_frame_detections))

    factors: List[RiskFactorItem] = []

    # 1. Hazard class contribution
    class_score = CLASS_BASE_SCORES[hazard_type]
    readable_class = hazard_type.replace("_", " ")
    factors.append(
        RiskFactorItem(
            key="hazard_class",
            label="Hazard class",
            contribution=round(class_score, 1),
            detail=f"{readable_class} base weight ({class_score:.1f}/{MAX_CLASS_WEIGHT:.0f})",
        )
    )

    # 2. Model confidence contribution
    conf_score = MAX_CONFIDENCE_WEIGHT * safe_conf
    factors.append(
        RiskFactorItem(
            key="confidence",
            label="Model confidence",
            contribution=round(conf_score, 1),
            detail=f"{safe_conf * 100:.0f}% detection confidence",
        )
    )

    # 3 & 4. Relative 2D frame coverage and frame position
    norm_box = _resolve_normalized_box(
        bbox_normalized=bbox_normalized,
        bbox_xyxy=bbox_xyxy,
        image_width=image_width,
        image_height=image_height,
    )
    if norm_box is not None:
        xc, yc, w, h = norm_box
        area_ratio = max(0.0, min(1.0, w * h))
        size_factor = min(1.0, math.sqrt(area_ratio / SIZE_REFERENCE_AREA))
        size_score = MAX_SIZE_WEIGHT * size_factor
        factors.append(
            RiskFactorItem(
                key="box_size",
                label="Relative frame coverage",
                contribution=round(size_score, 1),
                detail=f"{area_ratio * 100:.1f}% of camera frame",
            )
        )

        pos_score, zone_label = _compute_position_score(xc, yc)
        factors.append(
            RiskFactorItem(
                key="frame_position",
                label="Frame position",
                contribution=round(pos_score, 1),
                detail=f"Located in {zone_label}",
            )
        )
    else:
        area_ratio = None
        size_score = 0.0
        pos_score = 0.0
        zone_label = "unknown frame position"
        factors.append(
            RiskFactorItem(
                key="geometry_unavailable",
                label="Spatial geometry",
                contribution=0.0,
                detail="Bounding-box coordinates omitted; size and position weights set to 0",
            )
        )

    # 5. Bounded stability confirmation bonus (capped at confirmation, never grows with duration)
    stability_applied = bool(confirmed or safe_frames >= 2)
    stability_score = MAX_STABILITY_BONUS if stability_applied else 0.0
    factors.append(
        RiskFactorItem(
            key="stability",
            label="Temporal persistence",
            contribution=round(stability_score, 1),
            detail=(
                f"Confirmed across {min(safe_frames, 2)}+ frames (bounded)"
                if stability_applied
                else "Single-frame unconfirmed observation"
            ),
        )
    )

    # 6. Optional context bonus (multi-detection / high static severity)
    context_score = 0.0
    if safe_count >= 2:
        context_score += 2.0
    if severity_level in ("HIGH", "CRITICAL"):
        context_score += 2.0
    context_score = min(MAX_CONTEXT_BONUS, context_score)
    if context_score > 0.0:
        factors.append(
            RiskFactorItem(
                key="scene_context",
                label="Hazard context",
                contribution=round(context_score, 1),
                detail=(
                    f"{safe_count} visible hazards"
                    + (f" · severity {severity_level}" if severity_level else "")
                ),
            )
        )

    raw_score = (
        class_score + conf_score + size_score + pos_score + stability_score + context_score
    )

    # Guardrail: low-confidence detections must never auto-produce HIGH risk.
    gated = False
    capped_score = raw_score
    if safe_conf < thresholds.very_low_conf_cutoff and capped_score > thresholds.very_low_conf_cap:
        capped_score = thresholds.very_low_conf_cap
        gated = True
    elif safe_conf < thresholds.low_conf_cutoff and capped_score > thresholds.low_conf_cap:
        capped_score = thresholds.low_conf_cap
        gated = True

    if gated:
        factors.append(
            RiskFactorItem(
                key="confidence_gate",
                label="Low-confidence guardrail",
                contribution=round(capped_score - raw_score, 1),
                detail=f"Score capped at {capped_score:.0f} due to confidence below {thresholds.low_conf_cutoff * 100:.0f}%",
            )
        )

    final_score = round(max(0.0, min(100.0, capped_score)), 1)
    risk_level = classify_dynamic_risk_level(final_score, thresholds=thresholds)

    # Build concise human-readable explanation grounded strictly in observed inputs
    explanation_parts = [
        f"{readable_class.capitalize()} ({safe_conf * 100:.0f}% confidence)"
    ]
    if area_ratio is not None:
        explanation_parts.append(
            f"covering {area_ratio * 100:.1f}% of frame in {zone_label}"
        )
    if stability_applied:
        explanation_parts.append("confirmed across frames")
    if gated:
        explanation_parts.append("capped by low-confidence guardrail")

    explanation = ", ".join(explanation_parts) + "."

    return DynamicRiskAssessment(
        risk_score=final_score,
        risk_level=risk_level,
        risk_factors=factors,
        explanation=explanation,
        hazard_type=hazard_type,
        confidence=round(safe_conf, 4),
        persistence=RiskPersistenceInfo(
            confirmed=stability_applied,
            consecutive_frames=safe_frames,
            stability_applied=stability_applied,
        ),
    )


def evaluate_frame_hazards(
    *,
    detections: Sequence[DetectionItem],
    image_width: int,
    image_height: int,
    severity: Optional[SeverityAssessment] = None,
    thresholds: RiskEngineThresholds = RiskEngineThresholds(),
) -> Tuple[Optional[DynamicRiskAssessment], List[DynamicRiskAssessment]]:
    """Evaluate all detections in a frame and return (highest_risk, per_detection_risks)."""
    if not detections:
        return None, []

    severity_level = severity.severity_level if severity is not None else None
    assessments: List[DynamicRiskAssessment] = []
    for det in detections:
        assessments.append(
            evaluate_hazard_risk(
                hazard_type=det.class_name,
                confidence=det.confidence,
                bbox_normalized=det.bbox_normalized,
                bbox_xyxy=det.bbox_xyxy,
                image_width=image_width,
                image_height=image_height,
                confirmed=False,
                consecutive_frames=1,
                total_frame_detections=len(detections),
                severity_level=severity_level,
                thresholds=thresholds,
            )
        )

    highest = max(
        assessments,
        key=lambda item: (item.risk_score, CLASS_BASE_SCORES[item.hazard_type], item.confidence),
    )
    return highest, assessments
