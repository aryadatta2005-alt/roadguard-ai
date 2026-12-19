"""Isolated tests for optional privacy-conscious GPS capture & persistence."""

from __future__ import annotations

from datetime import datetime, timezone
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
from app.models import InspectionRecord
from app.schemas.inspection import DetectionItem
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


def _fake_run_inference(
    _self: DetectionService,
    *,
    image_path: Path,
    annotated_output_path: Path,
    confidence_threshold: float | None = None,
) -> InferenceResult:
    annotated_output_path.parent.mkdir(parents=True, exist_ok=True)
    annotated_output_path.write_bytes(b"\xff\xd8\xff\xe0MOCK_JPEG\xff\xd9")
    detections = [
        DetectionItem(
            class_id=3,
            class_name="pothole",
            confidence=0.82,
            bbox_xyxy=[100.0, 120.0, 260.0, 240.0],
            bbox_normalized=[0.15625, 0.25, 0.40625, 0.5],
        )
    ]
    return InferenceResult(
        model_weights="roadguard_yolo.pt",
        confidence_threshold=confidence_threshold if confidence_threshold is not None else 0.25,
        image_width=640,
        image_height=480,
        detections=detections,
        class_counts={
            "longitudinal_crack": 0,
            "transverse_crack": 0,
            "alligator_crack": 0,
            "pothole": 1,
        },
        inference_time_ms=28.4,
    )


class LocationCapturePersistenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = BACKEND_ROOT / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_location.db"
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
            uid="test-user-location",
            email="location@roadguard.test",
            email_verified=True,
        )
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _upload_sample(self, filename: str = "camera_capture.png") -> str:
        raw = _build_valid_png(640, 480)
        resp = self.client.post(
            "/api/inspections/upload",
            files={"file": (filename, raw, "image/png")},
        )
        self.assertEqual(resp.status_code, 201)
        return resp.json()["upload_id"]

    def test_analyze_persists_valid_gps_location_across_list_and_detail(self) -> None:
        upload_id = self._upload_sample("camera_gps.png")
        captured_at = "2026-11-29T18:10:00Z"

        with patch.object(DetectionService, "run_inference", _fake_run_inference):
            analyze_resp = self.client.post(
                "/api/inspections/analyze",
                json={
                    "upload_id": upload_id,
                    "confidence_threshold": 0.25,
                    "latitude": 12.9715987,
                    "longitude": 77.5945627,
                    "location_accuracy_m": 14.5,
                    "location_captured_at": captured_at,
                    "location_source": "browser_geolocation",
                },
            )

        self.assertEqual(analyze_resp.status_code, 200)
        body = analyze_resp.json()
        self.assertTrue(body["persisted"])
        inspection_id = body["inspection_id"]
        self.assertAlmostEqual(body["latitude"], 12.9715987, places=6)
        self.assertAlmostEqual(body["longitude"], 77.5945627, places=6)
        self.assertAlmostEqual(body["location_accuracy_m"], 14.5, places=3)
        self.assertEqual(body["location_source"], "browser_geolocation")
        self.assertIsNotNone(body["location_captured_at"])

        list_resp = self.client.get("/api/inspections")
        self.assertEqual(list_resp.status_code, 200)
        items = list_resp.json()["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["inspection_id"], inspection_id)
        self.assertAlmostEqual(items[0]["latitude"], 12.9715987, places=6)
        self.assertAlmostEqual(items[0]["longitude"], 77.5945627, places=6)
        self.assertAlmostEqual(items[0]["location_accuracy_m"], 14.5, places=3)
        self.assertEqual(items[0]["location_source"], "browser_geolocation")

        detail_resp = self.client.get(f"/api/inspections/{inspection_id}")
        self.assertEqual(detail_resp.status_code, 200)
        detail = detail_resp.json()
        self.assertAlmostEqual(detail["latitude"], 12.9715987, places=6)
        self.assertAlmostEqual(detail["longitude"], 77.5945627, places=6)
        self.assertAlmostEqual(detail["location_accuracy_m"], 14.5, places=3)
        self.assertEqual(detail["location_source"], "browser_geolocation")

    def test_analyze_without_location_succeeds_backward_compatibly(self) -> None:
        upload_id = self._upload_sample("no_gps.png")

        with patch.object(DetectionService, "run_inference", _fake_run_inference):
            analyze_resp = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id, "confidence_threshold": 0.25},
            )

        self.assertEqual(analyze_resp.status_code, 200)
        body = analyze_resp.json()
        self.assertTrue(body["persisted"])
        self.assertIsNone(body["latitude"])
        self.assertIsNone(body["longitude"])
        self.assertIsNone(body["location_accuracy_m"])
        self.assertIsNone(body["location_captured_at"])
        self.assertIsNone(body["location_source"])

    def test_reanalysis_without_gps_preserves_existing_coordinates(self) -> None:
        upload_id = self._upload_sample("reanalyze_gps.png")

        with patch.object(DetectionService, "run_inference", _fake_run_inference):
            first = self.client.post(
                "/api/inspections/analyze",
                json={
                    "upload_id": upload_id,
                    "latitude": 37.7749,
                    "longitude": -122.4194,
                    "location_accuracy_m": 22.0,
                    "location_source": "upload_geolocation",
                },
            )
            self.assertEqual(first.status_code, 200)

            second = self.client.post(
                "/api/inspections/analyze",
                json={"upload_id": upload_id, "confidence_threshold": 0.35},
            )
            self.assertEqual(second.status_code, 200)

        second_body = second.json()
        self.assertAlmostEqual(second_body["latitude"], 37.7749, places=6)
        self.assertAlmostEqual(second_body["longitude"], -122.4194, places=6)
        self.assertAlmostEqual(second_body["location_accuracy_m"], 22.0, places=3)
        self.assertEqual(second_body["location_source"], "upload_geolocation")

    def test_invalid_coordinates_and_partial_payloads_are_rejected(self) -> None:
        upload_id = self._upload_sample("invalid_gps.png")
        invalid_payloads = [
            {"upload_id": upload_id, "latitude": 91.0, "longitude": 10.0},
            {"upload_id": upload_id, "latitude": -91.0, "longitude": 10.0},
            {"upload_id": upload_id, "latitude": 10.0, "longitude": 181.0},
            {"upload_id": upload_id, "latitude": 10.0, "longitude": -181.0},
            {"upload_id": upload_id, "latitude": 10.0},
            {"upload_id": upload_id, "longitude": 10.0},
            {
                "upload_id": upload_id,
                "latitude": 10.0,
                "longitude": 20.0,
                "location_accuracy_m": -1.0,
            },
            {"upload_id": upload_id, "location_accuracy_m": 15.0},
            {
                "upload_id": upload_id,
                "latitude": 10.0,
                "longitude": 20.0,
                "location_source": "fabricated_gps",
            },
        ]

        with patch.object(DetectionService, "run_inference", _fake_run_inference):
            for payload in invalid_payloads:
                resp = self.client.post("/api/inspections/analyze", json=payload)
                self.assertEqual(resp.status_code, 422, msg=f"Expected 422 for {payload}")

    def test_legacy_table_migration_adds_gps_columns_and_preserves_rows(self) -> None:
        legacy_db_path = self.tmp_root / "legacy_pre_gps.db"
        now_iso = datetime.now(timezone.utc).isoformat()

        raw_conn = sqlite3.connect(legacy_db_path)
        try:
            raw_conn.execute(
                """
                CREATE TABLE uploads (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    upload_id VARCHAR(24) NOT NULL UNIQUE,
                    original_filename VARCHAR(255) NOT NULL,
                    stored_filename VARCHAR(255) NOT NULL,
                    stored_path TEXT NOT NULL,
                    content_type VARCHAR(64) NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    image_width INTEGER,
                    image_height INTEGER,
                    sha256_hash VARCHAR(64),
                    uploaded_at DATETIME NOT NULL
                )
                """
            )
            raw_conn.execute(
                """
                CREATE TABLE inspections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    inspection_id VARCHAR(28) NOT NULL UNIQUE,
                    upload_id VARCHAR(24) NOT NULL UNIQUE REFERENCES uploads(upload_id) ON DELETE RESTRICT,
                    original_filename VARCHAR(255) NOT NULL,
                    stored_image_path TEXT NOT NULL,
                    annotated_image_path TEXT NOT NULL,
                    analyzed_at DATETIME NOT NULL,
                    model_name VARCHAR(255) NOT NULL,
                    confidence_threshold FLOAT NOT NULL,
                    inference_time_ms FLOAT NOT NULL,
                    image_width INTEGER NOT NULL,
                    image_height INTEGER NOT NULL,
                    total_detections INTEGER NOT NULL,
                    risk_score FLOAT NOT NULL,
                    severity_level VARCHAR(16) NOT NULL,
                    damage_summary TEXT NOT NULL,
                    recommendation TEXT NOT NULL,
                    is_heuristic BOOLEAN NOT NULL,
                    class_counts JSON NOT NULL,
                    class_breakdown JSON NOT NULL,
                    reasoning JSON NOT NULL,
                    detections JSON NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL
                )
                """
            )
            raw_conn.execute(
                """
                INSERT INTO uploads (
                    upload_id, original_filename, stored_filename, stored_path,
                    content_type, size_bytes, image_width, image_height, sha256_hash, uploaded_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "UPL-LEGACY000001",
                    "legacy.png",
                    "UPL-LEGACY000001.png",
                    "backend/uploads/UPL-LEGACY000001.png",
                    "image/png",
                    1234,
                    640,
                    480,
                    "a" * 64,
                    now_iso,
                ),
            )
            raw_conn.execute(
                """
                INSERT INTO inspections (
                    inspection_id, upload_id, original_filename, stored_image_path,
                    annotated_image_path, analyzed_at, model_name, confidence_threshold,
                    inference_time_ms, image_width, image_height, total_detections,
                    risk_score, severity_level, damage_summary, recommendation,
                    is_heuristic, class_counts, class_breakdown, reasoning, detections,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "INSP-LEGACY00000001",
                    "UPL-LEGACY000001",
                    "legacy.png",
                    "backend/uploads/UPL-LEGACY000001.png",
                    "backend/uploads/annotated/UPL-LEGACY000001_annotated.jpg",
                    now_iso,
                    "roadguard_yolo.pt",
                    0.25,
                    25.0,
                    640,
                    480,
                    0,
                    0.0,
                    "LOW",
                    "No damage detected.",
                    "Routine monitoring.",
                    1,
                    "{}",
                    "{}",
                    "[]",
                    "[]",
                    now_iso,
                    now_iso,
                ),
            )
            raw_conn.commit()
        finally:
            raw_conn.close()

        legacy_engine = configure_sqlite_engine(
            create_engine(
                f"sqlite:///{legacy_db_path.as_posix()}",
                connect_args={"check_same_thread": False},
                future=True,
            )
        )
        try:
            init_db(target_engine=legacy_engine)
            # Re-running init_db must stay cleanly idempotent.
            init_db(target_engine=legacy_engine)

            cols = {col["name"] for col in inspect(legacy_engine).get_columns("inspections")}
            for expected in (
                "latitude",
                "longitude",
                "location_accuracy_m",
                "location_captured_at",
                "location_source",
            ):
                self.assertIn(expected, cols)

            SessionMaker = sessionmaker(bind=legacy_engine, future=True)
            with SessionMaker() as db:
                row = db.query(InspectionRecord).filter(
                    InspectionRecord.inspection_id == "INSP-LEGACY00000001"
                ).one()
                self.assertEqual(row.original_filename, "legacy.png")
                self.assertIsNone(row.latitude)
                self.assertIsNone(row.longitude)
                self.assertIsNone(row.location_accuracy_m)
                self.assertIsNone(row.location_captured_at)
                self.assertIsNone(row.location_source)
        finally:
            legacy_engine.dispose()
