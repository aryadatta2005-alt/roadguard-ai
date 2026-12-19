"""Heuristic severity intelligence module (Phase 4).

Consumes DetectionItem outputs only and remains strictly decoupled from YOLO
inference (detection_service.py). Estimates visual distress severity on a 0-100
scale using configurable class weights, bounded confidence and spatial area
modulators, convergent geometric multi-detection decay, and compound pattern rules.
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Sequence, Set, Tuple

from app.schemas.inspection import (
    ClassSeverityBreakdown,
    DamageClassName,
    DetectionItem,
    SeverityAssessment,
    SeverityLevel,
)

CLASS_ORDER: Tuple[DamageClassName, ...] = (
    "longitudinal_crack",
    "transverse_crack",
    "alligator_crack",
    "pothole",
)

CLASS_WEIGHTS: Dict[DamageClassName, float] = {
    "longitudinal_crack": 22.0,
    "transverse_crack": 28.0,
    "alligator_crack": 48.0,
    "pothole": 62.0,
}

CONFIDENCE_BASE = 0.65
CONFIDENCE_SPAN = 0.35

AREA_REFERENCE = 0.25
AREA_BASE = 0.90
AREA_SPAN = 0.25

SECONDARY_WEIGHT = 0.30
DECAY_FACTOR = 0.60

COMPOUND_POTHOLE_ALLIGATOR_BONUS = 12.0
COMPOUND_MULTI_CLASS_BONUS = 8.0
COMPOUND_ALLIGATOR_LINEAR_BONUS = 5.0

RECOMMENDATIONS: Dict[SeverityLevel, str] = {
    "LOW": (
        "No urgent surface intervention indicated. Continue routine visual "
        "monitoring; heuristic estimate based on 2D visual detections only."
    ),
    "MEDIUM": (
        "Schedule preventive crack sealing or follow-up inspection during "
        "routine maintenance. Heuristic estimate based on 2D visual detections only."
    ),
    "HIGH": (
        "Prioritize field inspection and surface patching review. Heuristic "
        "estimate based on 2D visual detections only."
    ),
    "CRITICAL": (
        "Urgent field verification recommended for severe or compound surface "
        "distress. Heuristic estimate based on 2D visual detections only."
    ),
}


def _classify_severity(risk_score: float) -> SeverityLevel:
    if risk_score < 25.0:
        return "LOW"
    if risk_score < 50.0:
        return "MEDIUM"
    if risk_score < 75.0:
        return "HIGH"
    return "CRITICAL"


def _validate_detection(det: DetectionItem, index: int) -> Tuple[float, float, float]:
    """Validate detection fields and return (confidence, normalized_area, class_weight)."""
    if det.class_name not in CLASS_WEIGHTS:
        raise ValueError(f"Unsupported damage class at index {index}: {det.class_name}")

    conf = float(det.confidence)
    if not math.isfinite(conf) or conf < 0.0 or conf > 1.0:
        raise ValueError(f"Invalid detection confidence at index {index}: {det.confidence}")

    if len(det.bbox_normalized) != 4:
        raise ValueError(f"Invalid normalized bounding box at index {index}")

    norm_w = float(det.bbox_normalized[2])
    norm_h = float(det.bbox_normalized[3])
    if (
        not math.isfinite(norm_w)
        or not math.isfinite(norm_h)
        or norm_w < 0.0
        or norm_h < 0.0
        or norm_w > 1.0
        or norm_h > 1.0
    ):
        raise ValueError(
            f"Invalid normalized bbox dimensions at index {index}: ({norm_w}, {norm_h})"
        )

    area = norm_w * norm_h
    return conf, area, CLASS_WEIGHTS[det.class_name]


def _compute_compound_bonus(present_classes: Set[DamageClassName]) -> Tuple[float, Optional[str]]:
    if "pothole" in present_classes and "alligator_crack" in present_classes:
        return (
            COMPOUND_POTHOLE_ALLIGATOR_BONUS,
            "Compound pattern bonus (+12.0): pothole and alligator_crack co-occur in frame.",
        )
    if len(present_classes) >= 3:
        return (
            COMPOUND_MULTI_CLASS_BONUS,
            f"Compound pattern bonus (+8.0): {len(present_classes)} distinct damage classes detected.",
        )
    if "alligator_crack" in present_classes and (
        "longitudinal_crack" in present_classes or "transverse_crack" in present_classes
    ):
        return (
            COMPOUND_ALLIGATOR_LINEAR_BONUS,
            "Compound pattern bonus (+5.0): alligator_crack co-occurs with linear cracking.",
        )
    return 0.0, None


def _build_damage_summary(counts: Dict[DamageClassName, int], total: int) -> str:
    if total == 0:
        return "No road surface damage detections found."
    parts: List[str] = []
    for cls_name in CLASS_ORDER:
        cnt = counts[cls_name]
        if cnt > 0:
            label = cls_name.replace("_", " ")
            parts.append(f"{cnt} {label}" if cnt == 1 else f"{cnt} {label}s")
    return f"{total} detection(s): {', '.join(parts)}."


def _summarize_subthreshold_candidates(
    candidates: Sequence[DetectionItem],
) -> Tuple[List[DetectionItem], str]:
    """Validate and summarize sub-threshold candidate detections without changing risk score."""
    validated: List[DetectionItem] = []
    for idx, cand in enumerate(candidates):
        if not isinstance(cand, DetectionItem):
            raise ValueError(
                f"Expected DetectionItem candidate at index {idx}, got {type(cand).__name__}"
            )
        _validate_detection(cand, idx)
        validated.append(cand)

    sorted_cands = sorted(validated, key=lambda d: d.confidence, reverse=True)
    summary_parts = [
        f"{cand.class_name} ({cand.confidence * 100:.1f}%)"
        for cand in sorted_cands[:3]
    ]
    return sorted_cands, ", ".join(summary_parts)


def assess_road_damage_severity(
    detections: Sequence[DetectionItem],
    *,
    subthreshold_candidates: Sequence[DetectionItem] = (),
    confidence_threshold: Optional[float] = None,
) -> SeverityAssessment:
    """Compute a deterministic, explainable 0-100 heuristic severity assessment."""
    if detections is None:
        raise ValueError("Detections sequence must not be None.")

    counts: Dict[DamageClassName, int] = {cls_name: 0 for cls_name in CLASS_ORDER}
    max_conf: Dict[DamageClassName, Optional[float]] = {cls_name: None for cls_name in CLASS_ORDER}
    contributions: Dict[DamageClassName, float] = {cls_name: 0.0 for cls_name in CLASS_ORDER}

    validated_candidates, candidate_summary = (
        _summarize_subthreshold_candidates(subthreshold_candidates)
        if subthreshold_candidates
        else ([], "")
    )
    threshold_label = (
        f"{confidence_threshold:.2f}" if confidence_threshold is not None else "active threshold"
    )

    if len(detections) == 0:
        breakdown = {
            cls_name: ClassSeverityBreakdown(
                count=0,
                max_confidence=None,
                weighted_contribution=0.0,
            )
            for cls_name in CLASS_ORDER
        }
        if validated_candidates:
            cand_count = len(validated_candidates)
            return SeverityAssessment(
                risk_score=0.0,
                severity_level="LOW",
                damage_summary=(
                    f"0 confirmed detection(s) above {threshold_label}; "
                    f"{cand_count} low-confidence candidate(s) spotted ({candidate_summary})."
                ),
                class_breakdown=breakdown,
                reasoning=[
                    (
                        f"0 detections met the active confidence threshold ({threshold_label}), "
                        "so confirmed heuristic risk_score remains 0.0."
                    ),
                    (
                        f"{cand_count} low-confidence candidate(s) detected below {threshold_label}: "
                        f"{candidate_summary}."
                    ),
                    (
                        "Manual visual inspection or re-analysis at Sensitive (0.15) / High-Res "
                        "mode is recommended before clearing this road surface."
                    ),
                ],
                recommendation=(
                    f"Low-confidence road distress candidates were detected below {threshold_label} "
                    f"({candidate_summary}). Visually inspect the frame or re-analyze at higher "
                    "sensitivity before confirming zero damage."
                ),
                is_heuristic=True,
                assessment_status="low_confidence_candidates",
                subthreshold_candidate_count=cand_count,
            )

        return SeverityAssessment(
            risk_score=0.0,
            severity_level="LOW",
            damage_summary=_build_damage_summary(counts, 0),
            class_breakdown=breakdown,
            reasoning=["No target road damage detections present (risk_score = 0.0)."],
            recommendation=RECOMMENDATIONS["LOW"],
            is_heuristic=True,
            assessment_status="no_damage_detected",
            subthreshold_candidate_count=0,
        )

    scored_items: List[Tuple[float, DamageClassName, float, float, float, float, float]] = []
    for idx, det in enumerate(detections):
        if not isinstance(det, DetectionItem):
            raise ValueError(f"Expected DetectionItem at index {idx}, got {type(det).__name__}")
        conf, area, weight = _validate_detection(det, idx)
        f_conf = CONFIDENCE_BASE + CONFIDENCE_SPAN * conf
        f_area = AREA_BASE + AREA_SPAN * min(1.0, area / AREA_REFERENCE)
        impact = weight * f_conf * f_area

        counts[det.class_name] += 1
        prev_max = max_conf[det.class_name]
        max_conf[det.class_name] = conf if prev_max is None else max(prev_max, conf)
        scored_items.append((impact, det.class_name, weight, conf, f_conf, area, f_area))

    scored_items.sort(key=lambda item: item[0], reverse=True)

    s_agg = 0.0
    for rank, item in enumerate(scored_items, start=1):
        impact, cls_name = item[0], item[1]
        factor = 1.0 if rank == 1 else SECONDARY_WEIGHT * (DECAY_FACTOR ** (rank - 2))
        decayed = impact * factor
        s_agg += decayed
        contributions[cls_name] += decayed

    present_classes = {cls_name for cls_name, cnt in counts.items() if cnt > 0}
    p_combo, combo_reason = _compute_compound_bonus(present_classes)

    raw_total = s_agg + p_combo
    clamped = min(100.0, max(0.0, raw_total))
    risk_score = round(clamped, 1)
    severity_level = _classify_severity(risk_score)

    primary = scored_items[0]
    reasoning: List[str] = [
        (
            f"Primary driver: {primary[1]} (class_weight={primary[2]:.1f}, "
            f"f_conf={primary[4]:.4f} from conf={primary[3]:.4f}, "
            f"f_area={primary[6]:.4f} from norm_area={primary[5]:.4f} -> impact={primary[0]:.2f})."
        )
    ]
    if len(scored_items) > 1:
        secondary_sum = s_agg - primary[0]
        reasoning.append(
            f"{len(scored_items) - 1} additional detection(s) contributed +{secondary_sum:.2f} "
            f"via convergent geometric decay (base=0.30, decay=0.60)."
        )
    if combo_reason:
        reasoning.append(combo_reason)
    else:
        reasoning.append("No compound multi-class distress bonus applied (+0.0).")

    if raw_total > 100.0:
        reasoning.append(
            f"Raw combined score ({raw_total:.2f}) clamped to maximum 100.0."
        )

    breakdown = {
        cls_name: ClassSeverityBreakdown(
            count=counts[cls_name],
            max_confidence=(
                round(max_conf[cls_name], 4) if max_conf[cls_name] is not None else None
            ),
            weighted_contribution=round(contributions[cls_name], 2),
        )
        for cls_name in CLASS_ORDER
    }

    if validated_candidates:
        reasoning.append(
            f"{len(validated_candidates)} additional sub-threshold candidate(s) below "
            f"{threshold_label} ({candidate_summary}) were excluded from risk scoring."
        )

    return SeverityAssessment(
        risk_score=risk_score,
        severity_level=severity_level,
        damage_summary=_build_damage_summary(counts, len(scored_items)),
        class_breakdown=breakdown,
        reasoning=reasoning,
        recommendation=RECOMMENDATIONS[severity_level],
        is_heuristic=True,
        assessment_status="confirmed_damage",
        subthreshold_candidate_count=len(validated_candidates),
    )
