"""Security, Firebase token verification, and multi-user isolation tests."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import struct
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
import zlib

from fastapi.testclient import TestClient
from firebase_admin import auth as firebase_auth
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
from app.models import InspectionRecord, UploadRecord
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
            confidence=0.84,
            bbox_xyxy=[90.0, 110.0, 250.0, 230.0],
            bbox_normalized=[0.2, 0.2, 0.3, 0.3],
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
        inference_time_ms=21.5,
    )


class FirebaseAuthAndIsolationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.tmp_root = Path(self._tmpdir.name)
        self.upload_dir = self.tmp_root / "uploads"
        self.annotated_dir = self.upload_dir / "annotated"
        self.models_dir = BACKEND_ROOT / "models"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.annotated_dir.mkdir(parents=True, exist_ok=True)

        self.db_path = self.tmp_root / "test_auth_isolation.db"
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
            firebase_project_id="roadguard-test-project",
            rate_limit_analyze_per_minute=20,
            rate_limit_upload_per_minute=30,
            rate_limit_read_per_minute=120,
        )

        app.dependency_overrides[get_settings] = lambda: self.test_settings

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        self.client = TestClient(app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        app.dependency_overrides.clear()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def test_unauthenticated_requests_are_rejected_and_health_stays_public(self) -> None:
        health_resp = self.client.get("/api/health")
        self.assertEqual(health_resp.status_code, 200)

        protected_calls = [
            ("GET", "/api/inspections", {}),
            ("GET", "/api/inspections/INSP-AAAAAAAAAAAA", {}),
            ("GET", "/api/inspections/images/original/UPL-AAAAAAAAAAAA", {}),
            ("GET", "/api/inspections/images/annotated/UPL-AAAAAAAAAAAA", {}),
            ("POST", "/api/inspections/analyze", {"json": {"upload_id": "UPL-AAAAAAAAAAAA"}}),
            (
                "POST",
                "/api/inspections/upload",
                {"files": {"file": ("road.png", _build_valid_png(), "image/png")}},
            ),
            ("GET", "/api/analytics/summary", {}),
            ("GET", "/api/reports", {}),
        ]
        for method, path, kwargs in protected_calls:
            resp = self.client.request(method, path, **kwargs)
            self.assertEqual(resp.status_code, 401, msg=f"Expected 401 for {method} {path}")

    def test_token_verification_rejects_invalid_and_expired_tokens_and_accepts_valid(self) -> None:
        fake_app = MagicMock()

        def fake_verify_id_token(token: str, app=None, check_revoked=False):
            if token == "expired-token":
                raise firebase_auth.ExpiredIdTokenError("token expired", cause=None)
            if token == "revoked-token":
                raise firebase_auth.RevokedIdTokenError("token revoked")
            if token == "unverified-token":
                return {
                    "uid": "firebase-uid-unverified",
                    "email": "unverified@roadguard.ai",
                    "email_verified": False,
                    "name": "Unverified User",
                }
            if token == "valid-token-a":
                return {
                    "uid": "firebase-uid-alpha",
                    "email": "alpha@roadguard.ai",
                    "email_verified": True,
                    "name": "Alpha Engineer",
                }
            raise firebase_auth.InvalidIdTokenError("bad signature")

        with (
            patch("app.core.firebase_auth._has_admin_credentials", return_value=True),
            patch("app.core.firebase_auth._get_firebase_app", return_value=fake_app),
            patch("app.core.firebase_auth.firebase_auth.verify_id_token", side_effect=fake_verify_id_token),
        ):
            r_invalid = self.client.get(
                "/api/inspections",
                headers={"Authorization": "Bearer garbage-jwt"},
            )
            self.assertEqual(r_invalid.status_code, 401)

            r_expired = self.client.get(
                "/api/inspections",
                headers={"Authorization": "Bearer expired-token"},
            )
            self.assertEqual(r_expired.status_code, 401)

            r_revoked = self.client.get(
                "/api/inspections",
                headers={"Authorization": "Bearer revoked-token"},
            )
            self.assertEqual(r_revoked.status_code, 401)

            r_unverified = self.client.get(
                "/api/inspections",
                headers={"Authorization": "Bearer unverified-token"},
            )
            self.assertEqual(r_unverified.status_code, 403)

            r_valid = self.client.get(
                "/api/inspections",
                headers={"Authorization": "Bearer valid-token-a"},
            )
            self.assertEqual(r_valid.status_code, 200)
            self.assertEqual(r_valid.json()["total"], 0)
            self.assertEqual(r_valid.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(r_valid.headers.get("x-frame-options"), "DENY")
            self.assertEqual(
                r_valid.headers.get("referrer-policy"),
                "strict-origin-when-cross-origin",
            )
            self.assertIn(
                "frame-ancestors 'none'",
                r_valid.headers.get("content-security-policy", ""),
            )
            self.assertEqual(r_valid.headers.get("cache-control"), "no-store")

    def test_cross_user_isolation_and_spoofed_uid_prevention(self) -> None:
        user_a = AuthenticatedUser(uid="uid-user-a", email="a@roadguard.ai", email_verified=True)
        user_b = AuthenticatedUser(uid="uid-user-b", email="b@roadguard.ai", email_verified=True)
        token_map = {"token-a": user_a, "token-b": user_b}

        def fake_verify_token(token: str, _settings: Settings) -> AuthenticatedUser:
            if token not in token_map:
                raise firebase_auth.InvalidIdTokenError("invalid")
            return token_map[token]

        # Test explicit token-header routing via verify_firebase_id_token patch
        with (
            patch("app.core.firebase_auth.verify_firebase_id_token", side_effect=fake_verify_token),
            patch.object(DetectionService, "run_inference", _fake_run_inference),
        ):
            # User A uploads and analyzes with GPS (plus attempted client user_uid spoof in JSON)
            up_a = self.client.post(
                "/api/inspections/upload",
                headers={"Authorization": "Bearer token-a"},
                files={"file": ("lane_a.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(up_a.status_code, 201)
            upload_id_a = up_a.json()["upload_id"]

            an_a = self.client.post(
                "/api/inspections/analyze",
                headers={"Authorization": "Bearer token-a"},
                json={
                    "upload_id": upload_id_a,
                    "user_uid": "uid-user-b",
                    "latitude": 12.9716,
                    "longitude": 77.5946,
                    "location_accuracy_m": 15.0,
                    "location_source": "browser_geolocation",
                },
            )
            self.assertEqual(an_a.status_code, 200)
            insp_id_a = an_a.json()["inspection_id"]

            # User B uploads and analyzes their own inspection
            up_b = self.client.post(
                "/api/inspections/upload",
                headers={"Authorization": "Bearer token-b"},
                files={"file": ("lane_b.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(up_b.status_code, 201)
            upload_id_b = up_b.json()["upload_id"]

            an_b = self.client.post(
                "/api/inspections/analyze",
                headers={"Authorization": "Bearer token-b"},
                json={
                    "upload_id": upload_id_b,
                    "latitude": 37.7749,
                    "longitude": -122.4194,
                    "location_accuracy_m": 11.0,
                    "location_source": "browser_geolocation",
                },
            )
            self.assertEqual(an_b.status_code, 200)
            insp_id_b = an_b.json()["inspection_id"]

            # Ownership verified in SQLite (spoofed user_uid ignored)
            with self.TestSessionLocal() as db:
                rec_a = db.query(InspectionRecord).filter(
                    InspectionRecord.inspection_id == insp_id_a
                ).one()
                rec_b = db.query(InspectionRecord).filter(
                    InspectionRecord.inspection_id == insp_id_b
                ).one()
                self.assertEqual(rec_a.user_uid, "uid-user-a")
                self.assertEqual(rec_b.user_uid, "uid-user-b")

            # List API (powers History, Damage Map, and Reports) returns ONLY each user's data
            list_a = self.client.get(
                "/api/inspections", headers={"Authorization": "Bearer token-a"}
            )
            list_b = self.client.get(
                "/api/inspections", headers={"Authorization": "Bearer token-b"}
            )
            self.assertEqual(list_a.status_code, 200)
            self.assertEqual(list_b.status_code, 200)
            self.assertEqual(
                [item["inspection_id"] for item in list_a.json()["items"]],
                [insp_id_a],
            )
            self.assertEqual(
                [item["inspection_id"] for item in list_b.json()["items"]],
                [insp_id_b],
            )
            # Damage Map GPS coordinates remain strictly separated
            self.assertAlmostEqual(list_a.json()["items"][0]["latitude"], 12.9716, places=4)
            self.assertAlmostEqual(list_b.json()["items"][0]["latitude"], 37.7749, places=4)

            # User A cannot read User B's detail, original image, annotated image, or re-analyze upload
            self.assertEqual(
                self.client.get(
                    f"/api/inspections/{insp_id_b}",
                    headers={"Authorization": "Bearer token-a"},
                ).status_code,
                404,
            )
            self.assertEqual(
                self.client.get(
                    f"/api/inspections/images/original/{upload_id_b}",
                    headers={"Authorization": "Bearer token-a"},
                ).status_code,
                404,
            )
            self.assertEqual(
                self.client.get(
                    f"/api/inspections/images/annotated/{upload_id_b}",
                    headers={"Authorization": "Bearer token-a"},
                ).status_code,
                404,
            )
            self.assertEqual(
                self.client.post(
                    "/api/inspections/analyze",
                    headers={"Authorization": "Bearer token-a"},
                    json={"upload_id": upload_id_b},
                ).status_code,
                404,
            )

            # User A CAN access their own detail and images
            self.assertEqual(
                self.client.get(
                    f"/api/inspections/{insp_id_a}",
                    headers={"Authorization": "Bearer token-a"},
                ).status_code,
                200,
            )
            self.assertEqual(
                self.client.get(
                    f"/api/inspections/images/original/{upload_id_a}",
                    headers={"Authorization": "Bearer token-a"},
                ).status_code,
                200,
            )
            self.assertEqual(
                self.client.get(
                    f"/api/inspections/images/annotated/{upload_id_a}",
                    headers={"Authorization": "Bearer token-a"},
                ).status_code,
                200,
            )

    def test_legacy_migration_preserves_unowned_records_without_exposing_to_users(self) -> None:
        legacy_db = self.tmp_root / "legacy_unowned.db"
        now_iso = datetime.now(timezone.utc).isoformat()
        raw = sqlite3.connect(legacy_db)
        try:
            raw.execute(
                """
                CREATE TABLE uploads (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    upload_id VARCHAR(32) NOT NULL UNIQUE,
                    original_filename VARCHAR(255) NOT NULL,
                    stored_filename VARCHAR(128) NOT NULL,
                    stored_path VARCHAR(512) NOT NULL,
                    content_type VARCHAR(64) NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    image_width INTEGER,
                    image_height INTEGER,
                    uploaded_at DATETIME NOT NULL,
                    created_at DATETIME NOT NULL
                )
                """
            )
            raw.execute(
                """
                CREATE TABLE inspections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    inspection_id VARCHAR(32) NOT NULL UNIQUE,
                    upload_id VARCHAR(32) NOT NULL UNIQUE REFERENCES uploads(upload_id) ON DELETE CASCADE,
                    original_filename VARCHAR(255) NOT NULL,
                    stored_image_path VARCHAR(512) NOT NULL,
                    annotated_image_path VARCHAR(512) NOT NULL,
                    analyzed_at DATETIME NOT NULL,
                    model_name VARCHAR(128) NOT NULL,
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
            raw.execute(
                """
                INSERT INTO uploads (
                    upload_id, original_filename, stored_filename, stored_path,
                    content_type, size_bytes, image_width, image_height, uploaded_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "UPL-LEGACY000099",
                    "legacy_road.jpg",
                    "UPL-LEGACY000099.jpg",
                    "backend/uploads/UPL-LEGACY000099.jpg",
                    "image/jpeg",
                    2048,
                    640,
                    480,
                    now_iso,
                    now_iso,
                ),
            )
            raw.execute(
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
                    "INSP-LEGACY000099",
                    "UPL-LEGACY000099",
                    "legacy_road.jpg",
                    "backend/uploads/UPL-LEGACY000099.jpg",
                    "backend/uploads/annotated/UPL-LEGACY000099_annotated.jpg",
                    now_iso,
                    "roadguard_yolo.pt",
                    0.25,
                    30.0,
                    640,
                    480,
                    0,
                    0.0,
                    "LOW",
                    "Legacy inspection",
                    "None",
                    1,
                    "{}",
                    "{}",
                    "[]",
                    "[]",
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
        LegacySession = sessionmaker(bind=legacy_engine, future=True)
        try:
            init_db(target_engine=legacy_engine)
            self.assertIn("user_uid", {c["name"] for c in inspect(legacy_engine).get_columns("uploads")})
            self.assertIn("user_uid", {c["name"] for c in inspect(legacy_engine).get_columns("inspections")})

            def override_legacy_db():
                db = LegacySession()
                try:
                    yield db
                finally:
                    db.close()

            app.dependency_overrides[get_db] = override_legacy_db
            app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
                uid="normal-user-1",
                email="normal@roadguard.ai",
                email_verified=True,
            )

            # Preserved in DB with NULL user_uid, never returned to normal user queries
            with LegacySession() as db:
                row = db.query(InspectionRecord).filter(
                    InspectionRecord.inspection_id == "INSP-LEGACY000099"
                ).one()
                self.assertIsNone(row.user_uid)

            list_resp = self.client.get("/api/inspections")
            self.assertEqual(list_resp.status_code, 200)
            self.assertEqual(list_resp.json()["total"], 0)

            detail_resp = self.client.get("/api/inspections/INSP-LEGACY000099")
            self.assertEqual(detail_resp.status_code, 404)
        finally:
            legacy_engine.dispose()

    def test_rate_limiting_enforced_per_user_on_upload(self) -> None:
        self.test_settings.rate_limit_upload_per_minute = 2
        app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
            uid="rate-limited-user",
            email="rate@roadguard.ai",
            email_verified=True,
        )

        for idx in range(2):
            resp = self.client.post(
                "/api/inspections/upload",
                files={"file": (f"r{idx}.png", _build_valid_png(), "image/png")},
            )
            self.assertEqual(resp.status_code, 201)

        third = self.client.post(
            "/api/inspections/upload",
            files={"file": ("r3.png", _build_valid_png(), "image/png")},
        )
        self.assertEqual(third.status_code, 429)
        self.assertIn("Retry-After", third.headers)
