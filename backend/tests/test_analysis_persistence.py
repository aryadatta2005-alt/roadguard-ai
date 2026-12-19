"""Isolated tests for Phase 5 Step 3 inspection analysis persistence."""

from __future__ import annotations

import hashlib
from pathlib import Path
import struct
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import zlib

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import app
from app.models import InspectionRecord, UploadRecord
from app.schemas.inspection import DetectionItem, SeverityAssessment
from app.services import inspection_service
from app.services.detection_service import DetectionService, InferenceResult


def _build_valid_png(width: int = 640, height: int = 480) -> bytes:
    """Construct a minimal structurally valid PNG matching image_validation._parse_png."""
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + iend_chunk


def _fake_inference_factory(
    *,
    detections: list[DetectionItem],
    confidence_threshold: float = 0.25,
    inference_time_ms: float = 37.5,
):
    """Build a fake DetectionService.run_inference writing a real JPEG stub and returning InferenceResult."""

    def _fake_run_inference(
        _self: DetectionService,
        *,
        image_path: Path,
        annotated_output_path: Path,
        confidence_threshold: float | None = None,
    ) -> InferenceResult:
        annotated_output_path.parent.mkdir(parents=True, exist_ok=True)
        annotated_output_path.write_bytes(b"\xff\xd8\xff\xe0MOCK_JPEG\xff\xd9")

        counts = {
            "longitudinal_crack": 0,
            "transverse_crack": 0,
            "alligator_crack": 0,
            "pothole": 0,
        }
        for det in detections:
            counts[det.class_name] += 1

        return InferenceResult(
            model_weights="roadguard_yolo.pt",
            confidence_threshold=confidence_threshold if confidence_threshold is not None else 0.25,
            image_width=640,
            image_height=480,
            detections=detections,
            class_counts=counts,
            inference_time_ms=inference_time_ms,
        )

    return _fake_run_inference


class AnalysisPersistenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = BACKEND_ROOT / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_analysis.db"
        self.db_url = f"sqlite:///{self.db_path.as_posix()}"
        self.test_engine = configure_sqlite_engine(
            create_engine(
                self.db_url,
                connect_args={"check_same_thread": False},
                future=True,
            )
        )
        self.TestSessionLocal = sessionmaker(
            autocommit=False,
            autoflush=False,
            bind=self.test_engine,
            future=True,
        )
        init_db(target_engine=self.test_engine)

        self.test_settings = Settings(
            database_url=self.db_url,
            upload_dir=self.upload_dir,
            annotated_dir=self.annotated_dir,
            models_dir=self.models_dir,
            model_weights_path=self.models_dir / "roadguard_yolo.pt",
        )

        def override_get_settings() -> Settings:
            return self.test_settings

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_settings] = override_get_settings
        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
            uid="test-user-analysis",
            email="analysis@roadguard.test",
            email_verified=True,
        )
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _upload_sample(self, filename: str = "road_sample.png") -> tuple[str, Path, bytes]:
        raw = _build_valid_png(640, 480)
        resp = self.client.post(
            "/api/inspections/upload",
            files={"file": (filename, raw, "image/png")},
        )
        self.assertEqual(resp.status_code, 201)
        data = resp.json()
        stored_path = self.upload_dir / data["filename"]
        return data["upload_id"], stored_path, raw

    def test_successful_analysis_persists_all_fields_and_recoverable_json(self) -> None:
        upload_id, orig_path, _ = self._upload_sample("arterial_lane2.png")
        orig_sha_before = hashlib.sha256(orig_path.read_bytes()).hexdigest()

        sample_dets = [
            DetectionItem(
                class_id=3,
                class_name="pothole",
                confidence=0.8421,
                bbox_xyxy=[100.0, 120.0, 290.0, 300.0],
                bbox_normalized=[0.304688, 0.4375, 0.296875, 0.375],
            ),
            DetectionItem(
                class_id=0,
                class_name="longitudinal_crack",
                confidence=0.615,
                bbox_xyxy=[20.0, 40.0, 80.0, 280.0],
                bbox_normalized=[0.078125, 0.333333, 0.09375, 0.5],
            ),
        ]

        with patch.object(
            DetectionService,
            "run_inference",
            _fake_inference_factory(detections=sample_dets, inference_time_ms=41.2),
        ):
            resp = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id, "confidence_threshold": 0.30},
            )

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["success"])
        self.assertEqual(body["upload_id"], upload_id)
        self.assertTrue(body["persisted"])
        self.assertIsNotNone(body["inspection_id"])
        self.assertRegex(body["inspection_id"], r"^INSP-[0-9A-F]{12}$")

        # Original image untouched, annotated image valid on disk and served by API
        self.assertEqual(hashlib.sha256(orig_path.read_bytes()).hexdigest(), orig_sha_before)
        annotated_file = self.annotated_dir / f"{upload_id}_annotated.jpg"
        self.assertTrue(annotated_file.is_file())
        ann_resp = self.client.get(f"/api/inspections/images/annotated/{upload_id}")
        self.assertEqual(ann_resp.status_code, 200)

        with self.TestSessionLocal() as session:
            rows = session.query(InspectionRecord).all()
            self.assertEqual(len(rows), 1)
            row = rows[0]

            self.assertEqual(row.inspection_id, body["inspection_id"])
            self.assertEqual(row.upload_id, upload_id)
            self.assertEqual(row.original_filename, "arterial_lane2.png")
            self.assertEqual(row.stored_image_path, orig_path.resolve().as_posix())
            self.assertEqual(row.annotated_image_path, annotated_file.resolve().as_posix())
            self.assertEqual(row.model_name, body["model_weights"])
            self.assertEqual(row.confidence_threshold, 0.30)
            self.assertEqual(row.inference_time_ms, 41.2)
            self.assertEqual(row.image_width, 640)
            self.assertEqual(row.image_height, 480)
            self.assertEqual(row.total_detections, 2)
            self.assertEqual(row.risk_score, body["severity"]["risk_score"])
            self.assertEqual(row.severity_level, body["severity"]["severity_level"])
            self.assertEqual(row.damage_summary, body["severity"]["damage_summary"])
            self.assertEqual(row.recommendation, body["severity"]["recommendation"])
            self.assertEqual(row.is_heuristic, True)
            self.assertEqual(row.class_counts, body["class_counts"])
            self.assertIsNotNone(row.created_at)
            self.assertIsNotNone(row.updated_at)

            # Verify DetectionItem JSON round-trip recovery
            recovered_dets = [DetectionItem.model_validate(d) for d in row.detections]
            self.assertEqual(len(recovered_dets), 2)
            self.assertEqual(recovered_dets[0].class_name, "pothole")
            self.assertAlmostEqual(recovered_dets[0].confidence, 0.8421)

            # Verify SeverityAssessment JSON round-trip recovery
            recovered_severity = SeverityAssessment.model_validate(
                {
                    "risk_score": row.risk_score,
                    "severity_level": row.severity_level,
                    "damage_summary": row.damage_summary,
                    "class_breakdown": row.class_breakdown,
                    "reasoning": row.reasoning,
                    "recommendation": row.recommendation,
                    "is_heuristic": row.is_heuristic,
                }
            )
            self.assertEqual(recovered_severity.model_dump(), body["severity"])

    def test_repeat_analysis_updates_in_place_and_preserves_inspection_id(self) -> None:
        upload_id, _, _ = self._upload_sample("reanalyze.png")

        det_first = [
            DetectionItem(
                class_id=0,
                class_name="longitudinal_crack",
                confidence=0.75,
                bbox_xyxy=[10.0, 10.0, 100.0, 100.0],
                bbox_normalized=[0.1, 0.1, 0.25, 0.20],
            )
        ]
        det_second = [
            DetectionItem(
                class_id=3,
                class_name="pothole",
                confidence=0.90,
                bbox_xyxy=[10.0, 10.0, 260.0, 210.0],
                bbox_normalized=[0.3, 0.3, 0.50, 0.50],
            )
        ]

        with patch.object(
            DetectionService,
            "run_inference",
            _fake_inference_factory(detections=det_first, inference_time_ms=25.0),
        ):
            r1 = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id, "confidence_threshold": 0.25},
            )
        self.assertEqual(r1.status_code, 200)
        first_body = r1.json()
        first_insp_id = first_body["inspection_id"]

        with self.TestSessionLocal() as session:
            initial_row = session.query(InspectionRecord).one()
            initial_created_at = initial_row.created_at
            initial_analyzed_at = initial_row.analyzed_at

        time.sleep(0.02)

        with patch.object(
            DetectionService,
            "run_inference",
            _fake_inference_factory(detections=det_second, inference_time_ms=33.0),
        ):
            r2 = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id, "confidence_threshold": 0.50},
            )
        self.assertEqual(r2.status_code, 200)
        second_body = r2.json()

        self.assertTrue(second_body["persisted"])
        self.assertEqual(second_body["inspection_id"], first_insp_id)
        self.assertEqual(second_body["confidence_threshold"], 0.50)

        with self.TestSessionLocal() as session:
            rows = session.query(InspectionRecord).all()
            self.assertEqual(len(rows), 1)
            updated = rows[0]
            self.assertEqual(updated.inspection_id, first_insp_id)
            self.assertEqual(updated.created_at, initial_created_at)
            self.assertGreater(updated.analyzed_at, initial_analyzed_at)
            self.assertGreaterEqual(updated.updated_at, updated.analyzed_at)
            self.assertEqual(updated.confidence_threshold, 0.50)
            self.assertEqual(updated.severity_level, second_body["severity"]["severity_level"])
            self.assertEqual(updated.risk_score, second_body["severity"]["risk_score"])
            self.assertEqual(updated.detections[0]["class_name"], "pothole")

    def test_persistence_failure_rolls_back_and_preserves_original_file(self) -> None:
        upload_id, orig_path, raw_bytes = self._upload_sample("rollback_case.png")

        det = [
            DetectionItem(
                class_id=1,
                class_name="transverse_crack",
                confidence=0.60,
                bbox_xyxy=[0.0, 0.0, 50.0, 50.0],
                bbox_normalized=[0.1, 0.1, 0.1, 0.1],
            )
        ]

        with (
            patch.object(
                DetectionService,
                "run_inference",
                _fake_inference_factory(detections=det),
            ),
            patch.object(
                Session,
                "commit",
                side_effect=SQLAlchemyError("simulated analysis commit failure"),
            ),
        ):
            resp = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id},
            )

        self.assertEqual(resp.status_code, 500)
        self.assertEqual(orig_path.read_bytes(), raw_bytes)

        with self.TestSessionLocal() as session:
            self.assertEqual(session.query(UploadRecord).count(), 1)
            self.assertEqual(session.query(InspectionRecord).count(), 0)

    def test_concurrent_insert_integrity_error_updates_winner_without_duplicates(self) -> None:
        upload_id, _, _ = self._upload_sample("race_case.png")
        det_winner = [
            DetectionItem(
                class_id=0,
                class_name="longitudinal_crack",
                confidence=0.55,
                bbox_xyxy=[0.0, 0.0, 40.0, 40.0],
                bbox_normalized=[0.1, 0.1, 0.1, 0.1],
            )
        ]
        det_loser = [
            DetectionItem(
                class_id=3,
                class_name="pothole",
                confidence=0.88,
                bbox_xyxy=[0.0, 0.0, 200.0, 200.0],
                bbox_normalized=[0.4, 0.4, 0.4, 0.4],
            )
        ]

        # Seed a winning row via first analyze
        with patch.object(
            DetectionService,
            "run_inference",
            _fake_inference_factory(detections=det_winner),
        ):
            r1 = self.client.post("/api/inspections/analyze", json={"upload_id": upload_id})
        self.assertEqual(r1.status_code, 200)
        winner_id = r1.json()["inspection_id"]

        # Simulate concurrent request that saw existing=None initially and hit IntegrityError on insert
        real_lookup = inspection_service._get_inspection_by_upload_id
        lookup_calls = {"count": 0}

        def _racy_lookup(db: Session, uid: str):
            lookup_calls["count"] += 1
            if lookup_calls["count"] == 1:
                return None
            return real_lookup(db, uid)

        with (
            patch.object(
                DetectionService,
                "run_inference",
                _fake_inference_factory(detections=det_loser),
            ),
            patch.object(
                inspection_service,
                "_get_inspection_by_upload_id",
                side_effect=_racy_lookup,
            ),
        ):
            r2 = self.client.post("/api/inspections/analyze", json={"upload_id": upload_id})

        self.assertEqual(r2.status_code, 200)
        body2 = r2.json()
        self.assertTrue(body2["persisted"])
        self.assertEqual(body2["inspection_id"], winner_id)

        with self.TestSessionLocal() as session:
            rows = session.query(InspectionRecord).all()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0].inspection_id, winner_id)
            self.assertEqual(rows[0].detections[0]["class_name"], "pothole")

    def test_legacy_disk_only_upload_analyzes_without_crashing_or_fake_upload_record(self) -> None:
        legacy_id = "UPL-ABCDEF123456"
        legacy_bytes = _build_valid_png(512, 512)
        legacy_file = self.upload_dir / f"{legacy_id}.png"
        legacy_file.write_bytes(legacy_bytes)
        legacy_sha_before = hashlib.sha256(legacy_bytes).hexdigest()

        det = [
            DetectionItem(
                class_id=2,
                class_name="alligator_crack",
                confidence=0.77,
                bbox_xyxy=[20.0, 30.0, 220.0, 230.0],
                bbox_normalized=[0.25, 0.25, 0.39, 0.39],
            )
        ]

        # Authenticated HTTP callers must not access unowned legacy disk-only files.
        with patch.object(
            DetectionService,
            "run_inference",
            _fake_inference_factory(detections=det, inference_time_ms=19.4),
        ):
            resp = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": legacy_id},
            )
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(hashlib.sha256(legacy_file.read_bytes()).hexdigest(), legacy_sha_before)
        self.assertFalse((self.annotated_dir / f"{legacy_id}_annotated.jpg").is_file())

        # Direct un-scoped internal service call skips DB persistence without creating fake records.
        with patch.object(
            DetectionService,
            "run_inference",
            _fake_inference_factory(detections=det, inference_time_ms=19.4),
        ):
            with self.TestSessionLocal() as session:
                direct = inspection_service.analyze_uploaded_inspection(
                    upload_id=legacy_id,
                    settings=self.test_settings,
                    db=session,
                    owner_uid=None,
                )
        self.assertTrue(direct.success)
        self.assertFalse(direct.persisted)
        self.assertIsNone(direct.inspection_id)

        # No fabricated UploadRecord and no FK-violating InspectionRecord
        with self.TestSessionLocal() as session:
            self.assertEqual(session.query(UploadRecord).count(), 0)
            self.assertEqual(session.query(InspectionRecord).count(), 0)

    def test_real_yolo_end_to_end_upload_and_analyze_persistence_isolated(self) -> None:
        sample_src = BACKEND_ROOT / "uploads" / "UPL-560BA8341036.jpg"
        self.assertTrue(sample_src.is_file(), f"Missing sample image: {sample_src}")
        sample_bytes = sample_src.read_bytes()

        up_resp = self.client.post(
            "/api/inspections/upload",
            files={"file": ("real_pothole_sample.jpg", sample_bytes, "image/jpeg")},
        )
        self.assertEqual(up_resp.status_code, 201)
        upload_id = up_resp.json()["upload_id"]

        an_resp = self.client.post(
            "/api/inspections/analyze",
            json={"upload_id": upload_id, "confidence_threshold": 0.25},
        )
        self.assertEqual(an_resp.status_code, 200)
        body = an_resp.json()

        self.assertTrue(body["persisted"])
        self.assertIsNotNone(body["inspection_id"])
        self.assertEqual(body["total_detections"], 1)
        self.assertEqual(body["severity"]["risk_score"], 56.9)
        self.assertEqual(body["severity"]["severity_level"], "HIGH")
        self.assertTrue((self.annotated_dir / f"{upload_id}_annotated.jpg").is_file())

        with self.TestSessionLocal() as session:
            row = session.query(InspectionRecord).one()
            self.assertEqual(row.upload_id, upload_id)
            self.assertEqual(row.inspection_id, body["inspection_id"])
            self.assertEqual(row.original_filename, "real_pothole_sample.jpg")
            self.assertEqual(row.risk_score, 56.9)
            self.assertEqual(row.severity_level, "HIGH")
            self.assertEqual(row.total_detections, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
