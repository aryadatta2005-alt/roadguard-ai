"""Unit and integration tests for Phase 4 heuristic severity scoring engine."""

from __future__ import annotations

import hashlib
import math
from pathlib import Path
import sys
import unittest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import get_settings
from app.schemas.inspection import DamageClassName, DetectionItem
from app.services.detection_service import _get_or_load_yolo_model
from app.services.inspection_service import analyze_uploaded_inspection
from app.services.severity_service import assess_road_damage_severity


def make_detection(
    class_id: int,
    class_name: DamageClassName,
    confidence: float,
    norm_w: float,
    norm_h: float,
) -> DetectionItem:
    return DetectionItem(
        class_id=class_id,
        class_name=class_name,
        confidence=confidence,
        bbox_xyxy=[0.0, 0.0, norm_w * 540.0, norm_h * 360.0],
        bbox_normalized=[0.5, 0.5, norm_w, norm_h],
    )


class SeverityServiceTests(unittest.TestCase):
    def test_zero_detections(self) -> None:
        res = assess_road_damage_severity([])
        self.assertEqual(res.risk_score, 0.0)
        self.assertEqual(res.severity_level, "LOW")
        self.assertTrue(res.is_heuristic)
        self.assertEqual(sum(v.count for v in res.class_breakdown.values()), 0)

    def test_one_longitudinal_crack(self) -> None:
        # c=0.75, area=0.25*0.20=0.05 -> fc=0.9125, fa=0.95 -> s=19.07125 -> 19.1
        det = make_detection(0, "longitudinal_crack", 0.75, 0.25, 0.20)
        res = assess_road_damage_severity([det])
        self.assertEqual(res.risk_score, 19.1)
        self.assertEqual(res.severity_level, "LOW")
        self.assertEqual(res.class_breakdown["longitudinal_crack"].count, 1)

    def test_four_longitudinal_cracks(self) -> None:
        # 19.07125 * (1 + 0.30 + 0.18 + 0.108) = 30.2851 -> 30.3
        dets = [make_detection(0, "longitudinal_crack", 0.75, 0.25, 0.20) for _ in range(4)]
        res = assess_road_damage_severity(dets)
        self.assertEqual(res.risk_score, 30.3)
        self.assertEqual(res.severity_level, "MEDIUM")
        self.assertEqual(res.class_breakdown["longitudinal_crack"].count, 4)

    def test_one_pothole_real_values(self) -> None:
        # Real UPL-560BA8341036 values: conf=0.4247770607471466, w=0.592525, h=0.446825
        det = make_detection(3, "pothole", 0.4247770607471466, 0.592525, 0.446825)
        res = assess_road_damage_severity([det])
        self.assertEqual(res.risk_score, 56.9)
        self.assertEqual(res.severity_level, "HIGH")
        self.assertEqual(res.class_breakdown["pothole"].count, 1)

    def test_pothole_plus_alligator_crack(self) -> None:
        pothole = make_detection(3, "pothole", 0.4247770607471466, 0.592525, 0.446825)
        alligator = make_detection(2, "alligator_crack", 0.70, 0.50, 0.30)  # area=0.15
        res = assess_road_damage_severity([pothole, alligator])
        self.assertEqual(res.risk_score, 82.5)
        self.assertEqual(res.severity_level, "CRITICAL")
        self.assertTrue(any("+12.0" in line for line in res.reasoning))

    def test_compound_bonuses_multi_class_and_alligator_linear(self) -> None:
        # >=3 unique classes (+8.0)
        dets_3 = [
            make_detection(0, "longitudinal_crack", 0.5, 0.2, 0.2),
            make_detection(1, "transverse_crack", 0.5, 0.2, 0.2),
            make_detection(3, "pothole", 0.5, 0.2, 0.2),
        ]
        res_3 = assess_road_damage_severity(dets_3)
        self.assertTrue(any("+8.0" in line for line in res_3.reasoning))

        # alligator + linear (+5.0)
        dets_2 = [
            make_detection(2, "alligator_crack", 0.5, 0.2, 0.2),
            make_detection(0, "longitudinal_crack", 0.5, 0.2, 0.2),
        ]
        res_2 = assess_road_damage_severity(dets_2)
        self.assertTrue(any("+5.0" in line for line in res_2.reasoning))

    def test_twenty_five_minor_cracks(self) -> None:
        # c=0.80, area=0.05 -> fc=0.93, fa=0.95 -> s=19.4370 -> S_agg=34.0146 -> 34.0
        dets = [make_detection(0, "longitudinal_crack", 0.80, 0.25, 0.20) for _ in range(25)]
        res = assess_road_damage_severity(dets)
        self.assertEqual(res.risk_score, 34.0)
        self.assertEqual(res.severity_level, "MEDIUM")

    def test_fifty_extreme_minor_cracks_never_high_or_critical(self) -> None:
        # c=1.0, area=0.25 -> fc=1.0, fa=1.15 -> s=25.3 -> S_agg=44.2750 -> 44.3
        dets = [make_detection(0, "longitudinal_crack", 1.0, 0.50, 0.50) for _ in range(50)]
        res = assess_road_damage_severity(dets)
        self.assertEqual(res.risk_score, 44.3)
        self.assertEqual(res.severity_level, "MEDIUM")
        self.assertLess(res.risk_score, 50.0)

    def test_saturation_clamping_to_100(self) -> None:
        dets = [make_detection(3, "pothole", 0.95, 0.60, 0.50) for _ in range(5)]
        dets.append(make_detection(2, "alligator_crack", 0.90, 0.60, 0.50))
        res = assess_road_damage_severity(dets)
        self.assertEqual(res.risk_score, 100.0)
        self.assertEqual(res.severity_level, "CRITICAL")
        self.assertTrue(any("clamped to maximum 100.0" in line for line in res.reasoning))

    def test_subthreshold_candidate_warning_without_confirmed_detections(self) -> None:
        candidate = make_detection(3, "pothole", 0.16, 0.50, 0.40)
        res = assess_road_damage_severity(
            [],
            subthreshold_candidates=[candidate],
            confidence_threshold=0.25,
        )
        self.assertEqual(res.risk_score, 0.0)
        self.assertEqual(res.severity_level, "LOW")
        self.assertEqual(res.assessment_status, "low_confidence_candidates")
        self.assertEqual(res.subthreshold_candidate_count, 1)
        self.assertIn("low-confidence candidate", res.damage_summary.lower())
        self.assertIn("pothole", res.recommendation.lower())

    def test_invalid_or_missing_detection_data_handling(self) -> None:
        with self.assertRaises(ValueError):
            assess_road_damage_severity(None)  # type: ignore[arg-type]

        with self.assertRaises(ValueError):
            assess_road_damage_severity(["not-a-detection"])  # type: ignore[list-item]

        bad_nan = DetectionItem.model_construct(
            class_id=3,
            class_name="pothole",
            confidence=math.nan,
            bbox_xyxy=[0.0, 0.0, 10.0, 10.0],
            bbox_normalized=[0.5, 0.5, 0.2, 0.2],
        )
        with self.assertRaises(ValueError):
            assess_road_damage_severity([bad_nan])

        bad_dim = DetectionItem.model_construct(
            class_id=3,
            class_name="pothole",
            confidence=0.5,
            bbox_xyxy=[0.0, 0.0, 10.0, 10.0],
            bbox_normalized=[0.5, 0.5, -0.1, 0.2],
        )
        with self.assertRaises(ValueError):
            assess_road_damage_severity([bad_dim])


class RealInferenceIntegrationTests(unittest.TestCase):
    def test_real_uploaded_pothole_analysis_with_singleton_model(self) -> None:
        settings = get_settings()
        upload_id = "UPL-560BA8341036"
        orig_path = settings.upload_dir / f"{upload_id}.jpg"
        self.assertTrue(orig_path.is_file(), f"Missing existing test upload: {orig_path}")
        orig_sha_before = hashlib.sha256(orig_path.read_bytes()).hexdigest()

        m1 = _get_or_load_yolo_model(settings.model_weights_path)
        res = analyze_uploaded_inspection(
            upload_id=upload_id,
            settings=settings,
            confidence_threshold=0.25,
        )
        m2 = _get_or_load_yolo_model(settings.model_weights_path)
        self.assertIs(m1, m2)

        self.assertTrue(res.success)
        self.assertEqual(res.upload_id, upload_id)
        self.assertEqual(res.model_weights, "roadguard_yolo.pt")
        self.assertEqual(res.total_detections, 1)
        self.assertEqual(res.severity_status, "computed")
        self.assertIsNotNone(res.severity)
        assert res.severity is not None
        self.assertEqual(res.severity.risk_score, 56.9)
        self.assertEqual(res.severity.severity_level, "HIGH")
        self.assertTrue(res.severity.is_heuristic)

        orig_sha_after = hashlib.sha256(orig_path.read_bytes()).hexdigest()
        self.assertEqual(orig_sha_before, orig_sha_after)

    def test_real_highres_pothole_adaptive_inference_detects_damage_and_scores_risk(self) -> None:
        settings = get_settings()
        upload_id = "UPL-F77A2D771D72"
        orig_path = settings.upload_dir / f"{upload_id}.jpg"
        self.assertTrue(orig_path.is_file(), f"Missing high-res test upload: {orig_path}")

        res = analyze_uploaded_inspection(
            upload_id=upload_id,
            settings=settings,
            confidence_threshold=0.25,
        )
        self.assertTrue(res.success)
        self.assertEqual(res.inference_imgsz, 1280)
        self.assertGreaterEqual(res.total_detections, 1)
        self.assertGreater(res.class_counts["pothole"], 0)
        self.assertIsNotNone(res.severity)
        assert res.severity is not None
        self.assertEqual(res.severity.assessment_status, "confirmed_damage")
        self.assertGreater(res.severity.risk_score, 25.0)
        self.assertIn(res.severity.severity_level, ("MEDIUM", "HIGH", "CRITICAL"))

    def test_real_lowres_damaged_pothole_surfaces_subthreshold_candidates_at_default_conf(self) -> None:
        settings = get_settings()
        upload_id = "UPL-4A801D7BDA58"
        orig_path = settings.upload_dir / f"{upload_id}.webp"
        self.assertTrue(orig_path.is_file(), f"Missing low-res test upload: {orig_path}")

        res = analyze_uploaded_inspection(
            upload_id=upload_id,
            settings=settings,
            confidence_threshold=0.25,
        )
        self.assertTrue(res.success)
        self.assertEqual(res.inference_imgsz, 640)
        self.assertEqual(res.total_detections, 0)
        self.assertGreater(len(res.subthreshold_candidates), 0)
        self.assertIsNotNone(res.severity)
        assert res.severity is not None
        self.assertEqual(res.severity.assessment_status, "low_confidence_candidates")
        self.assertEqual(res.severity.subthreshold_candidate_count, len(res.subthreshold_candidates))

    def test_real_clean_non_road_image_remains_zero_damage(self) -> None:
        settings = get_settings()
        upload_id = "UPL-67BAF88C979A"
        orig_path = settings.upload_dir / f"{upload_id}.jpg"
        self.assertTrue(orig_path.is_file(), f"Missing clean non-road test upload: {orig_path}")

        res = analyze_uploaded_inspection(
            upload_id=upload_id,
            settings=settings,
            confidence_threshold=0.25,
        )
        self.assertTrue(res.success)
        self.assertEqual(res.total_detections, 0)
        self.assertEqual(len(res.subthreshold_candidates), 0)
        self.assertIsNotNone(res.severity)
        assert res.severity is not None
        self.assertEqual(res.severity.risk_score, 0.0)
        self.assertEqual(res.severity.assessment_status, "no_damage_detected")


if __name__ == "__main__":
    unittest.main(verbosity=2)
