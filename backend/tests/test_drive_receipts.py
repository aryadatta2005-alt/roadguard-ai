"""Security and integrity tests for Signed Drive Detection Receipts (Security Step 3)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.config import Settings
from app.core.firebase_auth import AuthenticatedUser, get_current_user
from app.core.rate_limit import rate_limiter
from app.db.session import configure_sqlite_engine, get_db, init_db
from app.main import create_app
from app.models.drive import DriveHazardEvent
from app.services.drive_receipt_service import (
    DriveReceiptConfigurationError,
    resolve_receipt_signing_key,
    verify_drive_hazard_receipt,
)


class DriveReceiptConfigSecurityTests(unittest.TestCase):
    def test_production_fails_safely_when_signing_secret_missing_or_weak(self) -> None:
        for bad_secret in (None, "", "   ", "too-short-secret", "changeme", "your-signing-secret"):
            with self.subTest(signing_secret=bad_secret):
                with self.assertRaises(ValidationError):
                    Settings(
                        _env_file=None,
                        environment="production",
                        firebase_project_id="roadguard-prod-test",
                        cors_origins="https://app.roadguard.ai",
                        drive_receipt_signing_secret=bad_secret,
                        redis_url="redis://localhost:6379/0",
                    )

        # Defense-in-depth runtime check if a Settings object bypasses validation
        bypassed_prod = Settings.model_construct(
            environment="production",
            drive_receipt_signing_secret=None,
            drive_receipt_key_id="v1",
        )
        with self.assertRaises(DriveReceiptConfigurationError):
            resolve_receipt_signing_key(bypassed_prod)

    def test_development_remains_compatible_with_ephemeral_random_secret(self) -> None:
        dev_a = Settings(_env_file=None, environment="development")
        dev_b = Settings(_env_file=None, environment="development")
        key_a, secret_a = resolve_receipt_signing_key(dev_a)
        key_b, secret_b = resolve_receipt_signing_key(dev_b)
        self.assertEqual(key_a, "v1")
        self.assertEqual(key_b, "v1")
        self.assertEqual(len(secret_a), 32)
        self.assertEqual(secret_a, secret_b)


class DriveReceiptIntegrityTests(unittest.TestCase):
    TEST_SECRET = "test-signing-secret-with-strong-entropy-32-bytes"

    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / "test_drive_receipts.db"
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

        self.settings = Settings(
            _env_file=None,
            environment="production",
            database_url=self.db_url,
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret=self.TEST_SECRET,
            drive_receipt_key_id="v1",
            redis_url="redis://localhost:6379/0",
        )
        fake_redis = type("_FakeRedis", (), {"ping": lambda _s: True, "eval": lambda _s, *_a: [1, 0]})()
        redis_patcher = patch.object(rate_limiter._redis, "get_client", return_value=fake_redis)
        redis_patcher.start()
        self.addCleanup(redis_patcher.stop)
        self.user_alpha = AuthenticatedUser(
            uid="receipt-user-alpha",
            email="alpha@roadguard.ai",
            email_verified=True,
        )
        self.user_beta = AuthenticatedUser(
            uid="receipt-user-beta",
            email="beta@roadguard.ai",
            email_verified=True,
        )
        self.active_user = self.user_alpha

        self.app = self._build_app(self.settings)
        self.client = TestClient(self.app)

    def tearDown(self) -> None:
        rate_limiter.reset()
        self.test_engine.dispose()
        self._tmpdir.cleanup()

    def _build_app(self, settings_obj: Settings):
        application = create_app(settings_obj)

        def override_get_db():
            db = self.TestSessionLocal()
            try:
                yield db
            finally:
                db.close()

        application.dependency_overrides[get_db] = override_get_db
        application.dependency_overrides[get_current_user] = lambda: self.active_user
        return application

    def _create_sample_event(self) -> dict:
        resp = self.client.post(
            "/api/drive/events",
            json={
                "session_id": "DRV-RECEIPT01",
                "primary_class": "pothole",
                "hazard_classes": ["pothole", "alligator_crack"],
                "detection_count": 2,
                "peak_confidence": 0.89,
                "severity_level": "HIGH",
                "risk_score": 78.5,
                "bbox_normalized": [0.45, 0.60, 0.30, 0.35],
                "confirmed": True,
                "consecutive_frames": 3,
                "latitude": 12.9716,
                "longitude": 77.5946,
                "location_accuracy_m": 8.5,
                "location_captured_at": "2026-12-01T10:15:30Z",
                "location_source": "browser_geolocation",
                "detected_at": "2026-12-01T10:15:31Z",
            },
        )
        self.assertEqual(resp.status_code, 201)
        return resp.json()

    def test_new_event_receives_signature_verifies_successfully_and_never_exposes_secret(self) -> None:
        created = self._create_sample_event()
        event_id = created["event_id"]

        self.assertEqual(created["receipt_status"], "verified")
        self.assertTrue(created["receipt_verified"])
        self.assertEqual(created["receipt_version"], 1)
        self.assertEqual(created["receipt_key_id"], "v1")
        self.assertNotIn(self.TEST_SECRET, str(created))
        self.assertNotIn("receipt_signature", created)

        with self.TestSessionLocal() as db:
            row = db.query(DriveHazardEvent).filter(DriveHazardEvent.event_id == event_id).one()
            self.assertEqual(row.receipt_version, 1)
            self.assertEqual(row.receipt_key_id, "v1")
            self.assertIsNotNone(row.receipt_signature)
            self.assertRegex(row.receipt_signature or "", r"^[0-9a-f]{64}$")

        verify_resp = self.client.get(f"/api/drive/events/{event_id}/verify")
        self.assertEqual(verify_resp.status_code, 200)
        verify_body = verify_resp.json()
        self.assertEqual(verify_body["event_id"], event_id)
        self.assertEqual(verify_body["receipt_status"], "verified")
        self.assertTrue(verify_body["verified"])
        self.assertFalse(verify_body["is_legacy_unsigned"])
        self.assertEqual(verify_body["receipt_version"], 1)
        self.assertEqual(verify_body["receipt_key_id"], "v1")
        self.assertNotIn(self.TEST_SECRET, verify_resp.text)
        self.assertNotIn("receipt_signature", verify_resp.text)

        # Listing events preserves verified status and deletion still works cleanly
        list_resp = self.client.get("/api/drive/events")
        self.assertEqual(list_resp.status_code, 200)
        self.assertEqual(list_resp.json()["items"][0]["receipt_status"], "verified")

        del_resp = self.client.delete(f"/api/drive/events/{event_id}")
        self.assertEqual(del_resp.status_code, 200)
        self.assertTrue(del_resp.json()["deleted"])
        self.assertEqual(self.client.get(f"/api/drive/events/{event_id}/verify").status_code, 404)

    def test_tampering_signed_event_data_fails_verification_without_repairing(self) -> None:
        created = self._create_sample_event()
        event_id = created["event_id"]

        with self.TestSessionLocal() as db:
            row = db.query(DriveHazardEvent).filter(DriveHazardEvent.event_id == event_id).one()
            original_sig = row.receipt_signature
            # Mutate risk_score and latitude in storage without updating signature
            row.risk_score = 12.0
            row.latitude = 13.0000
            db.commit()

        verify_resp = self.client.get(f"/api/drive/events/{event_id}/verify")
        self.assertEqual(verify_resp.status_code, 200)
        body = verify_resp.json()
        self.assertEqual(body["receipt_status"], "invalid")
        self.assertFalse(body["verified"])
        self.assertFalse(body["is_legacy_unsigned"])

        # Verification must never overwrite or repair the stored record
        with self.TestSessionLocal() as db:
            row_after = db.query(DriveHazardEvent).filter(DriveHazardEvent.event_id == event_id).one()
            self.assertEqual(row_after.receipt_signature, original_sig)
            self.assertEqual(row_after.risk_score, 12.0)

    def test_malformed_signature_and_partial_receipt_fail_safely(self) -> None:
        created_bad_hex = self._create_sample_event()
        id_bad_hex = created_bad_hex["event_id"]

        created_partial = self._create_sample_event()
        id_partial = created_partial["event_id"]

        with self.TestSessionLocal() as db:
            r1 = db.query(DriveHazardEvent).filter(DriveHazardEvent.event_id == id_bad_hex).one()
            r1.receipt_signature = "not-a-valid-64-char-hex-digest!"

            r2 = db.query(DriveHazardEvent).filter(DriveHazardEvent.event_id == id_partial).one()
            r2.receipt_signature = None  # version & key_id still present -> malformed, NOT legacy!
            db.commit()

        v1 = self.client.get(f"/api/drive/events/{id_bad_hex}/verify")
        self.assertEqual(v1.status_code, 200)
        self.assertEqual(v1.json()["receipt_status"], "invalid")
        self.assertFalse(v1.json()["verified"])
        self.assertFalse(v1.json()["is_legacy_unsigned"])

        v2 = self.client.get(f"/api/drive/events/{id_partial}/verify")
        self.assertEqual(v2.status_code, 200)
        self.assertEqual(v2.json()["receipt_status"], "invalid")
        self.assertFalse(v2.json()["verified"])
        self.assertFalse(v2.json()["is_legacy_unsigned"])

    def test_missing_signature_is_reported_as_legacy_unsigned_and_stays_readable(self) -> None:
        legacy_db = Path(self._tmpdir.name) / "legacy_unsigned_drive.db"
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
                    "HAZ-LEGACY999001",
                    self.user_alpha.uid,
                    "DRV-LEGACY01",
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
            self.assertIn("receipt_version", cols)
            self.assertIn("receipt_key_id", cols)
            self.assertIn("receipt_signature", cols)

            LegacySession = sessionmaker(bind=legacy_engine, future=True)

            def override_legacy_db():
                db = LegacySession()
                try:
                    yield db
                finally:
                    db.close()

            self.app.dependency_overrides[get_db] = override_legacy_db

            list_resp = self.client.get("/api/drive/events")
            self.assertEqual(list_resp.status_code, 200)
            items = list_resp.json()["items"]
            self.assertEqual(len(items), 1)
            self.assertEqual(items[0]["event_id"], "HAZ-LEGACY999001")
            self.assertEqual(items[0]["receipt_status"], "unsigned_legacy")
            self.assertFalse(items[0]["receipt_verified"])

            verify_resp = self.client.get("/api/drive/events/HAZ-LEGACY999001/verify")
            self.assertEqual(verify_resp.status_code, 200)
            verify_body = verify_resp.json()
            self.assertEqual(verify_body["receipt_status"], "unsigned_legacy")
            self.assertFalse(verify_body["verified"])
            self.assertTrue(verify_body["is_legacy_unsigned"])
            self.assertIsNone(verify_body["receipt_version"])
            self.assertIsNone(verify_body["receipt_key_id"])

            # Verify did NOT auto-sign the legacy DB row
            with LegacySession() as db:
                row = db.query(DriveHazardEvent).filter(
                    DriveHazardEvent.event_id == "HAZ-LEGACY999001"
                ).one()
                self.assertIsNone(row.receipt_signature)
        finally:
            legacy_engine.dispose()

    def test_wrong_signing_secret_and_key_rotation_fail_verification(self) -> None:
        created = self._create_sample_event()
        event_id = created["event_id"]

        wrong_secret_settings = Settings(
            _env_file=None,
            environment="production",
            database_url=self.db_url,
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="different-wrong-signing-secret-32-bytes",
            drive_receipt_key_id="v1",
            redis_url="redis://localhost:6379/0",
        )
        rotated_key_settings = Settings(
            _env_file=None,
            environment="production",
            database_url=self.db_url,
            firebase_project_id="roadguard-prod-test",
            cors_origins="https://app.roadguard.ai",
            drive_receipt_signing_secret="rotated-v2-signing-secret-strong-32-bytes",
            drive_receipt_key_id="v2",
            redis_url="redis://localhost:6379/0",
        )

        with self.TestSessionLocal() as db:
            row = db.query(DriveHazardEvent).filter(DriveHazardEvent.event_id == event_id).one()
            wrong_secret_res = verify_drive_hazard_receipt(row, wrong_secret_settings)
            self.assertEqual(wrong_secret_res.receipt_status, "invalid")
            self.assertFalse(wrong_secret_res.verified)

            rotated_res = verify_drive_hazard_receipt(row, rotated_key_settings)
            self.assertEqual(rotated_res.receipt_status, "invalid")
            self.assertFalse(rotated_res.verified)

    def test_cross_user_verification_and_authentication_enforcement(self) -> None:
        created = self._create_sample_event()
        event_id = created["event_id"]

        # Another authenticated user cannot verify User Alpha's event
        self.active_user = self.user_beta
        cross_resp = self.client.get(f"/api/drive/events/{event_id}/verify")
        self.assertEqual(cross_resp.status_code, 404)

        # Invalid event_id format rejected cleanly with 400
        self.active_user = self.user_alpha
        bad_id_resp = self.client.get("/api/drive/events/bad!id/verify")
        self.assertEqual(bad_id_resp.status_code, 400)

        # Unauthenticated requests rejected with 401
        self.app.dependency_overrides.pop(get_current_user, None)
        unauth_resp = self.client.get(f"/api/drive/events/{event_id}/verify")
        self.assertEqual(unauth_resp.status_code, 401)


if __name__ == "__main__":
    unittest.main(verbosity=2)
