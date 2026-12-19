"""Tests for Phase 2.1 Dynamic Hazard Risk Engine, migration, and Drive API integration."""

from __future__ import annotations

from datetime import datetime, timezone
import math
from pathlib import Path
import sqlite3
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zlib

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings, get_settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import app
from app.models import DriveHazardEvent
from app.schemas.inspection import DetectionItem
from app.services.detection_service import DetectionService, InferenceResult
from app.services.drive_risk_engine import (
    classify_dynamic_risk_level,
    evaluate_frame_hazards,
    evaluate_hazard_risk,
)


def _build_valid_png(width: int = 640, height: int = 360) -> bytes:
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + iend_chunk


class DynamicRiskEngineUnitTests(unittest.TestCase):
    def test_low_confidence_detection_never_triggers_high_risk(self) -> None:
        very_low = evaluate_hazard_risk(
            hazard_type="pothole",
            confidence=0.22,
            bbox_normalized=[0.5, 0.65, 0.4, 0.35],
            confirmed=True,
            consecutive_frames=3,
            severity_level="HIGH",
        )
        self.assertLessEqual(very_low.risk_score, 34.0)
        self.assertEqual(very_low.risk_level, "LOW")

        moderate_low = evaluate_hazard_risk(
            hazard_type="pothole",
            confidence=0.35,
            bbox_normalized=[0.5, 0.65, 0.4, 0.35],
            confirmed=True,
            consecutive_frames=3,
            severity_level="HIGH",
        )
        self.assertLessEqual(moderate_low.risk_score, 55.0)
        self.assertNotEqual(moderate_low.risk_level, "HIGH")

    def test_small_edge_position_hazard_scores_low(self) -> None:
        edge_crack = evaluate_hazard_risk(
            hazard_type="longitudinal_crack",
            confidence=0.68,
            bbox_normalized=[0.08, 0.45, 0.05, 0.08],
            confirmed=True,
            consecutive_frames=2,
        )
        self.assertLess(edge_crack.risk_score, 35.0)
        self.assertEqual(edge_crack.risk_level, "LOW")
        self.assertIn("outer frame edge", edge_crack.explanation)

    def test_large_central_hazard_scores_high(self) -> None:
        central_pothole = evaluate_hazard_risk(
            hazard_type="pothole",
            confidence=0.86,
            bbox_normalized=[0.5, 0.65, 0.4, 0.35],
            confirmed=True,
            consecutive_frames=2,
            total_frame_detections=2,
            severity_level="HIGH",
        )
        self.assertGreaterEqual(central_pothole.risk_score, 70.0)
        self.assertLessEqual(central_pothole.risk_score, 100.0)
        self.assertEqual(central_pothole.risk_level, "HIGH")
        self.assertIn("central driving zone", central_pothole.explanation)

    def test_repeated_frames_do_not_escalate_risk_score(self) -> None:
        unconfirmed = evaluate_hazard_risk(
            hazard_type="transverse_crack",
            confidence=0.72,
            bbox_normalized=[0.5, 0.6, 0.2, 0.2],
            confirmed=False,
            consecutive_frames=1,
        )
        confirmed_2 = evaluate_hazard_risk(
            hazard_type="transverse_crack",
            confidence=0.72,
            bbox_normalized=[0.5, 0.6, 0.2, 0.2],
            confirmed=True,
            consecutive_frames=2,
        )
        confirmed_50 = evaluate_hazard_risk(
            hazard_type="transverse_crack",
            confidence=0.72,
            bbox_normalized=[0.5, 0.6, 0.2, 0.2],
            confirmed=True,
            consecutive_frames=50,
        )
        self.assertGreater(confirmed_2.risk_score, unconfirmed.risk_score)
        self.assertEqual(confirmed_2.risk_score, confirmed_50.risk_score)

    def test_missing_optional_inputs_handled_safely_and_bounds_enforced(self) -> None:
        minimal = evaluate_hazard_risk(
            hazard_type="alligator_crack",
            confidence=math.nan,
            bbox_normalized=None,
            bbox_xyxy=None,
            image_width=None,
            image_height=None,
            severity_level=None,
        )
        self.assertGreaterEqual(minimal.risk_score, 0.0)
        self.assertLessEqual(minimal.risk_score, 100.0)
        self.assertEqual(minimal.risk_level, "LOW")
        self.assertTrue(any(f.key == "geometry_unavailable" for f in minimal.risk_factors))

        highest, per_det = evaluate_frame_hazards(
            detections=[],
            image_width=640,
            image_height=360,
        )
        self.assertIsNone(highest)
        self.assertEqual(per_det, [])

    def test_risk_level_threshold_boundaries(self) -> None:
        self.assertEqual(classify_dynamic_risk_level(0.0), "LOW")
        self.assertEqual(classify_dynamic_risk_level(34.9), "LOW")
        self.assertEqual(classify_dynamic_risk_level(35.0), "MODERATE")
        self.assertEqual(classify_dynamic_risk_level(69.9), "MODERATE")
        self.assertEqual(classify_dynamic_risk_level(70.0), "HIGH")
        self.assertEqual(classify_dynamic_risk_level(100.0), "HIGH")


class DynamicRiskApiAndMigrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = BACKEND_ROOT / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_drive_risk.db"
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
        self.active_user = AuthenticatedUser(
            uid="risk-user-a",
            email="risk-a@roadguard.ai",
            email_verified=True,
        )

        app.dependency_overrides[get_settings] = lambda: self.test_settings

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_current_user] = lambda: self.active_user
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def test_detect_returns_risk_assessment_and_events_persist_with_isolation(self) -> None:
        def fake_infer(
            _self: DetectionService,
            *,
            image_bytes: bytes,
            confidence_threshold: float | None = None,
        ) -> InferenceResult:
            return InferenceResult(
                model_weights="roadguard_yolo.pt",
                confidence_threshold=confidence_threshold or 0.25,
                image_width=640,
                image_height=360,
                detections=[
                    DetectionItem(
                        class_id=3,
                        class_name="pothole",
                        confidence=0.88,
                        bbox_xyxy=[200.0, 140.0, 440.0, 310.0],
                        bbox_normalized=[0.5, 0.625, 0.375, 0.4722],
                    )
                ],
                class_counts={
                    "longitudinal_crack": 0,
                    "transverse_crack": 0,
                    "alligator_crack": 0,
                    "pothole": 1,
                },
                inference_time_ms=16.0,
            )

        with patch.object(DetectionService, "run_inference_on_bytes", fake_infer):
            detect_resp = self.client.post(
                "/api/drive/detect",
                files={"file": ("frame.png", _build_valid_png(), "image/png")},
            )
        self.assertEqual(detect_resp.status_code, 200)
        detect_body = detect_resp.json()
        self.assertIsNotNone(detect_body["risk_assessment"])
        self.assertEqual(len(detect_body["detection_risks"]), 1)
        self.assertEqual(detect_body["risk_assessment"]["risk_level"], "HIGH")
        self.assertGreaterEqual(detect_body["risk_assessment"]["risk_score"], 70.0)

        # Persist confirmed event -> backend computes risk_level, risk_factors, explanation
        ev_resp = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-RISK0001",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.88,
                "severity_level": "HIGH",
                "risk_score": 1.0,  # Client value should not override server engine
                "bbox_normalized": [0.5, 0.625, 0.375, 0.4722],
                "confirmed": True,
                "consecutive_frames": 3,
            },
        )
        self.assertEqual(ev_resp.status_code, 201)
        ev_body = ev_resp.json()
        self.assertEqual(ev_body["risk_level"], "HIGH")
        self.assertGreaterEqual(ev_body["risk_score"], 70.0)
        self.assertTrue(len(ev_body["risk_factors"]) >= 4)
        self.assertIsNotNone(ev_body["risk_explanation"])

        # Other user cannot read User A's risk event
        self.active_user = AuthenticatedUser(
            uid="risk-user-b",
            email="risk-b@roadguard.ai",
            email_verified=True,
        )
        list_b = self.client.get("/api/drive/events")
        self.assertEqual(list_b.status_code, 200)
        self.assertEqual(list_b.json()["total"], 0)

    def test_legacy_drive_hazard_events_migration_preserves_existing_rows(self) -> None:
        legacy_db = self.tmp_root / "legacy_drive.db"
        now_iso = datetime.now(timezone.utc).isoformat()

        raw = sqlite3.connect(legacy_db)
        try:
            raw.execute(
                """
                CREATE TABLE drive_hazard_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id VARCHAR(32) NOT NULL UNIQUE,
                    user_uid VARCHAR(128) NOT NULL,
                    session_id VARCHAR(64) NOT NULL,
                    primary_class VARCHAR(32) NOT NULL,
                    hazard_classes JSON NOT NULL,
                    detection_count INTEGER NOT NULL,
                    peak_confidence FLOAT NOT NULL,
                    severity_level VARCHAR(16) NOT NULL,
                    risk_score FLOAT NOT NULL,
                    latitude FLOAT,
                    longitude FLOAT,
                    location_accuracy_m FLOAT,
                    location_captured_at DATETIME,
                    detected_at DATETIME NOT NULL,
                    created_at DATETIME NOT NULL
                )
                """
            )
            raw.execute(
                """
                INSERT INTO drive_hazard_events (
                    event_id, user_uid, session_id, primary_class, hazard_classes,
                    detection_count, peak_confidence, severity_level, risk_score,
                    detected_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "HAZ-LEGACY000001",
                    "risk-user-a",
                    "DRV-OLD001",
                    "pothole",
                    '["pothole"]',
                    1,
                    0.82,
                    "HIGH",
                    56.9,
                    now_iso,
                    now_iso,
                ),
            )
            raw.commit()
        finally:
            raw.close()

        legacy_engine = configure_sqlite_engine(
            create_engine(
                f"sqlite:///{legacy_db.as_posix()}",
                connect_args={"check_same_thread": False},
                future=True,
            )
        )
        try:
            init_db(target_engine=legacy_engine)
            cols = {c["name"] for c in inspect(legacy_engine).get_columns("drive_hazard_events")}
            for expected in ("risk_level", "risk_factors", "risk_explanation", "consecutive_frames"):
                self.assertIn(expected, cols)

            SessionMaker = sessionmaker(bind=legacy_engine, future=True)
            with SessionMaker() as db:
                row = db.query(DriveHazardEvent).filter(
                    DriveHazardEvent.event_id == "HAZ-LEGACY000001"
                ).one()
                self.assertEqual(row.risk_score, 56.9)
                self.assertIsNone(row.risk_level)
        finally:
            legacy_engine.dispose()
