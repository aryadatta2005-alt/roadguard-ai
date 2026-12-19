"""Isolated tests for Drive Mode stateless live detection and confirmed hazard events."""

from __future__ import annotations

from pathlib import Path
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
from app.models import DriveHazardEvent, InspectionRecord, UploadRecord
from app.schemas.inspection import DetectionItem
from app.services.detection_service import DetectionService, InferenceResult


def _build_valid_png(width: int = 640, height: int = 360) -> bytes:
    """Construct a minimal structurally valid PNG matching image_validation._parse_png."""
    signature = b"\x89PNG\r\n\x1a\n"
    ihdr_body = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_body) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_body + struct.pack(">I", ihdr_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return signature + ihdr_chunk + iend_chunk


def _fake_bytes_inference(
    _self: DetectionService,
    *,
    image_bytes: bytes,
    confidence_threshold: float | None = None,
) -> InferenceResult:
    detections = [
        DetectionItem(
            class_id=3,
            class_name="pothole",
            confidence=0.81,
            bbox_xyxy=[120.0, 140.0, 310.0, 290.0],
            bbox_normalized=[0.3359, 0.5972, 0.2969, 0.4167],
        )
    ]
    return InferenceResult(
        model_weights="roadguard_yolo.pt",
        confidence_threshold=confidence_threshold if confidence_threshold is not None else 0.25,
        image_width=640,
        image_height=360,
        detections=detections,
        class_counts={
            "longitudinal_crack": 0,
            "transverse_crack": 0,
            "alligator_crack": 0,
            "pothole": 1,
        },
        inference_time_ms=18.2,
    )


class DriveModeApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = BACKEND_ROOT / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_drive.db"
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
            max_drive_frame_size_bytes=512 * 1024,
        )

        self.active_user = AuthenticatedUser(
            uid="drive-uid-alpha",
            email="driver-a@roadguard.ai",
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

    def test_drive_endpoints_require_authentication(self) -> None:
        app.dependency_overrides.pop(get_current_user, None)
        r_detect = self.client.post(
            "/api/drive/detect",
            files={"file": ("frame.png", _build_valid_png(), "image/png")},
        )
        self.assertEqual(r_detect.status_code, 401)

        r_events = self.client.get("/api/drive/events")
        self.assertEqual(r_events.status_code, 401)

    def test_detect_live_frame_is_stateless_and_creates_no_inspections_or_files(self) -> None:
        png_bytes = _build_valid_png(640, 360)

        with patch.object(DetectionService, "run_inference_on_bytes", _fake_bytes_inference):
            resp = self.client.post(
                "/api/drive/detect",
                files={"file": ("drive_frame.png", png_bytes, "image/png")},
                data={"confidence_threshold": "0.30"},
            )

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["success"])
        self.assertFalse(body["persisted"])
        self.assertEqual(body["model_weights"], "roadguard_yolo.pt")
        self.assertEqual(body["confidence_threshold"], 0.30)
        self.assertEqual(body["total_detections"], 1)
        self.assertEqual(body["detections"][0]["class_name"], "pothole")
        self.assertEqual(body["severity_status"], "computed")
        self.assertGreater(body["inference_time_ms"], 0.0)

        # Must NOT persist uploads, inspections, drive events, or files on disk
        with self.TestSessionLocal() as db:
            self.assertEqual(db.query(UploadRecord).count(), 0)
            self.assertEqual(db.query(InspectionRecord).count(), 0)
            self.assertEqual(db.query(DriveHazardEvent).count(), 0)

        upload_files = [p for p in self.upload_dir.iterdir() if p.is_file()]
        annotated_files = [p for p in self.annotated_dir.iterdir() if p.is_file()]
        self.assertEqual(upload_files, [])
        self.assertEqual(annotated_files, [])

    def test_detect_rejects_invalid_or_oversized_frames(self) -> None:
        bad_text = self.client.post(
            "/api/drive/detect",
            files={"file": ("frame.jpg", b"not-an-image", "image/jpeg")},
        )
        self.assertEqual(bad_text.status_code, 400)

        oversized = self.client.post(
            "/api/drive/detect",
            files={"file": ("big.png", b"\x89PNG" + b"0" * (600 * 1024), "image/png")},
        )
        self.assertEqual(oversized.status_code, 413)

    def test_real_yolo_in_memory_inference_on_sample_image(self) -> None:
        sample_path = BACKEND_ROOT / "uploads" / "UPL-560BA8341036.jpg"
        self.assertTrue(sample_path.is_file(), f"Missing test sample: {sample_path}")
        sample_bytes = sample_path.read_bytes()

        resp = self.client.post(
            "/api/drive/detect",
            files={"file": ("drive_frame.jpg", sample_bytes, "image/jpeg")},
            data={"confidence_threshold": "0.25"},
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertFalse(body["persisted"])
        self.assertEqual(body["total_detections"], 1)
        self.assertEqual(body["detections"][0]["class_name"], "pothole")
        self.assertEqual(body["severity"]["severity_level"], "HIGH")
        self.assertEqual([p for p in self.annotated_dir.iterdir() if p.is_file()], [])

    def test_confirmed_hazard_events_persist_with_gps_and_user_isolation(self) -> None:
        self.assertIn(
            "drive_hazard_events",
            inspect(self.test_engine).get_table_names(),
        )

        # Invalid partial coordinates must fail cleanly
        bad_gps = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-SESSION001",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.85,
                "severity_level": "HIGH",
                "risk_score": 56.9,
                "latitude": 12.9716,
            },
        )
        self.assertEqual(bad_gps.status_code, 422)

        # Orphan location_source without coordinates must fail cleanly
        orphan_source = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-SESSION001",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.85,
                "severity_level": "HIGH",
                "risk_score": 56.9,
                "location_source": "browser_geolocation",
            },
        )
        self.assertEqual(orphan_source.status_code, 422)

        # User A logs confirmed hazard event with GPS and location_source
        created_a = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-SESSION001",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.85,
                "severity_level": "HIGH",
                "risk_score": 56.9,
                "latitude": 12.9716,
                "longitude": 77.5946,
                "location_accuracy_m": 12.0,
                "location_captured_at": "2026-11-30T15:00:00Z",
                "location_source": "browser_geolocation",
            },
        )
        self.assertEqual(created_a.status_code, 201)
        ev_a = created_a.json()
        self.assertRegex(ev_a["event_id"], r"^HAZ-[0-9A-F]{12}$")
        self.assertEqual(ev_a["location_source"], "browser_geolocation")

        # User A logs confirmed hazard event without GPS (unavailable fallback)
        created_no_gps = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-SESSION001",
                "primary_class": "longitudinal_crack",
                "hazard_classes": ["longitudinal_crack"],
                "detection_count": 1,
                "peak_confidence": 0.68,
                "severity_level": "LOW",
                "risk_score": 32.0,
                "latitude": None,
                "longitude": None,
                "location_accuracy_m": None,
                "location_captured_at": None,
                "location_source": None,
            },
        )
        self.assertEqual(created_no_gps.status_code, 201)
        ev_no_gps = created_no_gps.json()
        self.assertIsNone(ev_no_gps["latitude"])
        self.assertIsNone(ev_no_gps["longitude"])
        self.assertIsNone(ev_no_gps["location_accuracy_m"])
        self.assertIsNone(ev_no_gps["location_source"])

        # User B must NOT see User A's hazard events
        self.active_user = AuthenticatedUser(
            uid="drive-uid-beta",
            email="driver-b@roadguard.ai",
            email_verified=True,
        )
        list_b = self.client.get("/api/drive/events")
        self.assertEqual(list_b.status_code, 200)
        self.assertEqual(list_b.json()["total"], 0)

        # User A sees both of their own events
        self.active_user = AuthenticatedUser(
            uid="drive-uid-alpha",
            email="driver-a@roadguard.ai",
            email_verified=True,
        )
        list_a = self.client.get("/api/drive/events?session_id=DRV-SESSION001")
        self.assertEqual(list_a.status_code, 200)
        self.assertEqual(list_a.json()["total"], 2)
        returned_ids = {item["event_id"] for item in list_a.json()["items"]}
        self.assertIn(ev_a["event_id"], returned_ids)
        self.assertIn(ev_no_gps["event_id"], returned_ids)

    def test_drive_events_date_range_filtering_and_validation(self) -> None:
        r1 = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-DATEFLT1",
                "primary_class": "pothole",
                "hazard_classes": ["pothole"],
                "detection_count": 1,
                "peak_confidence": 0.88,
                "severity_level": "HIGH",
                "risk_score": 78.0,
                "latitude": 12.9716,
                "longitude": 77.5946,
                "detected_at": "2026-11-10T10:00:00Z",
            },
        )
        r2 = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-DATEFLT1",
                "primary_class": "alligator_crack",
                "hazard_classes": ["alligator_crack"],
                "detection_count": 2,
                "peak_confidence": 0.72,
                "severity_level": "MEDIUM",
                "risk_score": 48.0,
                "detected_at": "2026-11-25T15:30:00Z",
            },
        )
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r2.status_code, 201)
        ev1_id = r1.json()["event_id"]
        ev2_id = r2.json()["event_id"]

        # Valid date filter
        filtered = self.client.get(
            "/api/drive/events?start_date=2026-11-20&end_date=2026-11-30&limit=500"
        )
        self.assertEqual(filtered.status_code, 200)
        self.assertEqual(filtered.json()["total"], 1)
        self.assertEqual(filtered.json()["items"][0]["event_id"], ev2_id)
        self.assertNotEqual(filtered.json()["items"][0]["event_id"], ev1_id)

        # Invalid date format -> 422
        bad_fmt = self.client.get("/api/drive/events?start_date=11-20-2026")
        self.assertEqual(bad_fmt.status_code, 422)

        # Inverted range -> 422
        bad_range = self.client.get(
            "/api/drive/events?start_date=2026-11-30&end_date=2026-11-01"
        )
        self.assertEqual(bad_range.status_code, 422)

        # Cross-user check on date-filtered events
        self.active_user = AuthenticatedUser(
            uid="drive-uid-beta",
            email="driver-b@roadguard.ai",
            email_verified=True,
        )
        isolated = self.client.get(
            "/api/drive/events?start_date=2026-11-01&end_date=2026-11-30&limit=500"
        )
        self.assertEqual(isolated.status_code, 200)
        self.assertEqual(isolated.json()["total"], 0)
